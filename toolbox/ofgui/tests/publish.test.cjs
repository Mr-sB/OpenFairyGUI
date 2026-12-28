"use strict";
// 在临时工程中模拟打包器，覆盖发布入口的选包、校验和真实文件事务。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const p = require("node:path");
const root = fs.realpathSync(fs.mkdtempSync(p.join(os.tmpdir(), "ofgui-publish-")));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

function fixture(dir) {
  const ensure = require(p.join(dir, "ensure.cjs"));
  ensure.home = p.join(root, "cache");
  const { publish } = require(p.join(dir, "publish.cjs"));
  const { find } = require(p.join(dir, "project.cjs"));
  const repo = fs.mkdtempSync(p.join(root, "repo-"));
  const base = p.join(repo, "UI Project");
  const input = p.join(base, "Game.fairy");
  const target = p.join(repo, "out", "A", "A_atlas0.png");
  const packages = ["A", "B"];
  for (const name of packages) {
    const folder = p.join(base, "assets", name);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(p.join(folder, "package.xml"), "<package/>");
  }
  fs.writeFileSync(input, "<project/>");
  const calls = [];
  function run(content, { dryRun = false, compare = () => false, names, all, onStep } = {}) {
    const runtime = {
      run(args) {
        calls.push(args[0]);
        onStep?.(args[0]);
        if (args[0] === "context")
          return { result: { packages: packages.map((name) => ({ name, publishName: name, path: "../out/" + name })) } };
        if (args[0] === "validate") {
          assert.equal(args.includes("-p"), !!names);
          if (names) assert.equal(args[args.indexOf("-p") + 1], names.join(","));
          return { result: { packages: names || packages, status: "valid", complete: true } };
        }
        if (args[0] === "compare-png") return { result: [compare()] };
        assert.equal(args[0], "publish");
        assert.equal(args[args.indexOf("-p") + 1], (names || packages).join(","));
        for (const name of names || packages) {
          const stage = p.join(args[args.indexOf("-o") + 1], name);
          fs.mkdirSync(stage);
          fs.writeFileSync(p.join(stage, name + "_atlas0.png"), name === "A" ? content : "fixed");
        }
      },
    };
    const report = { project: input, dryRun };
    const options = { action: "publish", input, packages: names, all, noPlugins: true, dryRun, lockTimeout: 0 };
    publish(find(input), options, runtime, report);
    return report;
  }
  return { base, input, run, target, calls, ensure };
}

function testPublish(dir, label) {
  test(label + " 默认与 --all 每次校验并打包所有包，不读取损坏的旧缓存", () => {
    const { run, target, input, calls, ensure } = fixture(dir);
    const key = ensure.sha(JSON.stringify([input, "no-git", ensure.platform, ensure.pin.version, null]));
    const state = p.join(ensure.home, "state");
    fs.mkdirSync(state, { recursive: true });
    const old = p.join(state, key + ".json");
    fs.writeFileSync(old, "{");
    const files = fs.readdirSync(state);
    for (const options of [{}, {}, { all: true }]) {
      calls.length = 0;
      const report = run("one", options);
      assert.deepEqual(report.packages, ["A", "B"]);
      assert.deepEqual(calls, ["context", "validate", "publish"]);
      for (const field of ["snapshot", "git", "reasons", "removed"]) assert.ok(!(field in report));
    }
    assert.deepEqual(fs.readdirSync(state), files);
    assert.equal(fs.readFileSync(old, "utf8"), "{");
    // 目录里多出的分页即使从未发布过，也要出现在下次的清理清单中。
    const stale = p.join(p.dirname(target), "A_atlas9.png");
    fs.writeFileSync(stale, "stale");
    fs.writeFileSync(stale + ".meta", "guid");
    assert.deepEqual(run("one", { dryRun: true }).changes.deleted, [stale, stale + ".meta"]);
    assert.ok(fs.existsSync(stale));
    run("one");
    assert.ok(!fs.existsSync(stale) && !fs.existsSync(stale + ".meta"));
  });

  test(label + " 指定包每次重发，只覆盖目标包，未知包立即失败", () => {
    const { run, target, calls } = fixture(dir);
    const other = p.resolve(target, "../../B/B_atlas0.png");
    const options = { names: ["A"] };
    run("one", options);
    fs.writeFileSync(target, "manual");
    assert.deepEqual(run("two", options).changes.updated, [target]);
    assert.equal(fs.readFileSync(target, "utf8"), "two");
    calls.length = 0;
    assert.equal(run("two", options).changes.unchanged, 1);
    assert.deepEqual(calls, ["context", "validate", "publish"]);
    assert.ok(!fs.existsSync(other));
    assert.throws(() => run("bad", { names: ["unknown"] }), /没有包/);
  });

  for (const changeSource of [false, true]) {
    test(label + " 等价 PNG 保留磁盘字节，写入前拦截" + (changeSource ? "源文件变化" : "目标变化"), () => {
      const { base, run, target } = fixture(dir);
      run("first");
      fs.writeFileSync(target, "edited");
      assert.equal(run("third", { compare: () => true }).changes.unchanged, 2);
      assert.equal(fs.readFileSync(target, "utf8"), "edited");
      function compare() {
        fs.writeFileSync(changeSource ? p.join(base, "assets/B/package.xml") : target, "concurrent");
        return false;
      }
      assert.throws(() => run("third", { compare, names: ["A"] }), { errorCode: "EDITOR_OUTPUT_CONFLICT" });
      assert.equal(fs.readFileSync(target, "utf8"), changeSource ? "edited" : "concurrent");
    });
  }

  test(label + " 共享目录只清理完整匹配的旧产物及配对 meta，保留 Spine 和近似文件名", () => {
    const { plan, transaction } = require(p.join(dir, "cleanup.cjs"));
    const { base, target } = fixture(dir);
    const output = p.dirname(target);
    const items = ["A", "Sample", "Sample_atlas5"].map((name) => ({ name, publishName: name, dir: output }));
    fs.mkdirSync(output, { recursive: true });
    fs.mkdirSync(p.join(base, "Sample"));
    fs.writeFileSync(p.join(base, "Sample", "Sample_fui.bytes"), "new");
    const stale = ["Sample_atlas0.png", "Sample_atlas10_2.JPG", "Sample_atlas_abc123.png", "Sample_def456.wav"];
    const keep = [
      "Sample_atlasFx.png", "Sample_atlasFx_2.png", "Sample_atlas0_old.png", "Sample_atlas1_1_extra.png",
      "Sample_atlas_hero_icon.png", "Sample_Atlas3.png", "Sample_atlas5_atlas0.png", "Sample_click_test.ogg",
      "Sample_atlas0.png.bak", "Sample_atlas.png", "Sample_atlas_.jpg", "Sample_.mp3", "A_atlas0.png",
    ];
    for (const name of [...stale, ...keep]) {
      fs.writeFileSync(p.join(output, name), "old");
      fs.writeFileSync(p.join(output, name + ".meta"), "guid");
    }
    const actions = plan(items, [items[1]], base);
    assert.ok(actions.kept.includes(p.join(output, "Sample_atlasFx.png")));
    const expected = stale.flatMap((n) => [n, n + ".meta"]).map((n) => p.join(output, n));
    assert.deepEqual(actions.deletes.sort(), expected.sort());
    transaction(actions, () => {});
    for (const name of keep) {
      assert.equal(fs.readFileSync(p.join(output, name), "utf8"), "old");
      assert.equal(fs.readFileSync(p.join(output, name + ".meta"), "utf8"), "guid");
    }
  });

  test(label + " 打包前后源文件变化且运行失败，禁止 Windows 回退；普通失败仍可回退", (t) => {
    const job = process.env.OFGUI_EDITOR_JOB;
    t.after(() => {
      if (job === undefined) delete process.env.OFGUI_EDITOR_JOB;
      else process.env.OFGUI_EDITOR_JOB = job;
    });
    for (const dryRun of [false, true]) {
      process.env.OFGUI_EDITOR_JOB = "a".repeat(32) + (dryRun ? "/dry-run" : "");
      for (const step of ["context", "validate", "publish", "compare-png"]) {
        const { base, run, target } = fixture(dir);
        fs.mkdirSync(p.dirname(target), { recursive: true });
        fs.writeFileSync(target, "old");
        const source = p.join(base, "assets/A/package.xml");
        const options = { dryRun, names: ["A"] };
        const onStep = (name) => {
          if (name !== step) return;
          fs.unlinkSync(source);
          throw Error("failed " + step);
        };
        assert.throws(() => run("new", { ...options, onStep }), {
          message: "failed " + step, errorCode: "EDITOR_OUTPUT_CONFLICT",
        });
        assert.equal(fs.readFileSync(target, "utf8"), "old");
      }
    }
    const { input, run } = fixture(dir);
    function fail() { throw Error("normal failure"); }
    assert.throws(() => run("new", { onStep: fail }), (e) => e.message === "normal failure" && !e.errorCode);
    function unreadable() {
      fs.unlinkSync(input);
      fail();
    }
    assert.throws(() => run("new", { onStep: unreadable }), { errorCode: "EDITOR_OUTPUT_CONFLICT" });
    fs.writeFileSync(input, "<project/>");
    assert.throws(() => run("new", { onStep: () => {
      throw Object.assign(Error("preview"), { errorCode: "EDITOR_PREVIEW_CHANGED" });
    } }), { errorCode: "EDITOR_PREVIEW_CHANGED" });
  });

  test(label + " 单包按生成路径覆盖，忽略其他包的前缀或同名源文件，保留在用 meta", () => {
    const { plan, transaction } = require(p.join(dir, "cleanup.cjs"));
    const { base, target } = fixture(dir);
    const output = p.dirname(target);
    const a = { name: "A", publishName: "Art", dir: output };
    const b = { name: "B", publishName: "Sample", dir: output };
    const stage = p.join(base, "stage");
    const files = ["Sample_data.json", "Sample_atlasFx.atlas.txt", "hero.skel.bytes", "Art_atlas0.png"];
    fs.mkdirSync(output, { recursive: true });
    fs.mkdirSync(p.join(stage, "Art"), { recursive: true });
    fs.writeFileSync(p.join(base, "assets/B/hero.skel"), "other");
    for (const file of files) {
      fs.writeFileSync(p.join(stage, "Art", file), "new");
      fs.writeFileSync(p.join(output, file), "old");
      fs.writeFileSync(p.join(output, file + ".meta"), "guid");
    }
    const stale = p.join(output, "Art_atlas1.png");
    fs.writeFileSync(stale, "stale");
    fs.writeFileSync(stale + ".meta", "stale-guid");
    const actions = plan([a, b], [a], stage, { run: () => ({ result: [false] }) });
    assert.deepEqual(actions.deletes, [stale, stale + ".meta"]);
    transaction(actions, () => {});
    assert.ok(!fs.existsSync(stale) && !fs.existsSync(stale + ".meta"));
    for (const file of files) {
      assert.equal(fs.readFileSync(p.join(output, file), "utf8"), "new");
      assert.equal(fs.readFileSync(p.join(output, file + ".meta"), "utf8"), "guid");
    }
  });

  test(label + " 同批包按实际写入路径判冲突，允许 Spine 原名带其他包前缀", () => {
    const { plan } = require(p.join(dir, "cleanup.cjs"));
    const { base, target } = fixture(dir);
    const output = p.dirname(target);
    const [a, sample, b] = ["A", "Sample", "B"].map((name) => ({ name, publishName: name, dir: output }));
    const file = "Sample_atlasFx.atlas.txt";
    const dest = p.join(output, file);
    fs.mkdirSync(output, { recursive: true });
    for (const it of [a, sample]) fs.mkdirSync(p.join(base, it.name));
    fs.writeFileSync(p.join(base, a.name, file), "new");
    fs.writeFileSync(p.join(base, sample.name, "Sample_fui.bytes"), "sample");
    assert.ok(plan([a, sample], [a, sample], base).writes.some((w) => w.dest === dest && !w.replace));
    fs.writeFileSync(dest, "old");
    for (const items of [[a, sample], [a, sample, b]]) {
      for (const selected of [[a, sample], [sample, a]]) {
        const actions = plan(items, selected, base);
        assert.ok(actions.writes.some((w) => w.dest === dest && w.replace));
      }
    }
    // 两包确实生成相同路径时，即使内容相同也要拦截。
    fs.writeFileSync(p.join(base, sample.name, file), "new");
    for (const selected of [[a, sample], [sample, a]]) {
      assert.throws(() => plan([a, sample], selected, base), { errorCode: "EDITOR_OUTPUT_CONFLICT" });
    }
    assert.equal(fs.readFileSync(dest, "utf8"), "old");
  });

  test(label + " 共享目录按发布名清理，事务失败恢复原件", () => {
    const { plan, transaction } = require(p.join(dir, "cleanup.cjs"));
    const { base, target } = fixture(dir);
    const output = p.dirname(target);
    const items = ["A", "A_atlas9"].map((name) => ({ name, publishName: name, dir: output }));
    for (const it of items) fs.mkdirSync(p.join(base, it.name));
    fs.mkdirSync(output, { recursive: true });
    const other = "A_atlas9_atlas0.png";
    fs.writeFileSync(p.join(output, other), "keep");
    fs.writeFileSync(target, "stale");
    fs.writeFileSync(target + ".meta", "guid");
    const bytes = p.join(output, "A_fui.bytes");
    fs.writeFileSync(bytes, "old");
    fs.writeFileSync(p.join(base, "A", "A_fui.bytes"), "new");
    const actions = plan(items, [items[0]], base);
    assert.deepEqual(actions.kept, [p.join(output, other)]);
    assert.throws(() => transaction(actions, () => { throw Error("fail"); }), /fail/);
    assert.equal(fs.readFileSync(bytes, "utf8"), "old");
    assert.equal(fs.readFileSync(target, "utf8"), "stale");
    assert.equal(fs.readFileSync(target + ".meta", "utf8"), "guid");
    fs.writeFileSync(p.join(base, items[1].name, "A_atlas9_fui.bytes"), "new");
    const both = plan(items, items, base);
    assert.ok(both.deletes.includes(p.join(output, other)));
    assert.deepEqual(both.kept, []);
    for (const it of items) fs.writeFileSync(p.join(base, it.name, "shared.json"), "data");
    assert.throws(() => plan(items, items, base), /共享目录同名文件冲突/);
  });
}

// 跨工具一致性由调用方显式指定待测脚本，独立运行只测试本工具。
module.exports = testPublish;
if (require.main === module) testPublish(p.resolve(__dirname, "../scripts"), "命令行");
