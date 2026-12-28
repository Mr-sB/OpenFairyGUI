"use strict";
// 模拟已审核插件和运行器，不改动用户授权，也不执行 Lua。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const p = require("node:path");
const root = fs.realpathSync(fs.mkdtempSync(p.join(os.tmpdir(), "ofgui-policy-")));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
require("../scripts/ensure.cjs").home = p.join(root, "home");
const { find, layout } = require("../scripts/project.cjs");
const trust = require("../scripts/trust.cjs");
trust.plugins = () => [{ name: "Bindings", digest: "fixture", trusted: true }];
const { publish } = require("../scripts/publish.cjs");

function fixture() {
  const base = fs.mkdtempSync(p.join(root, "ui-"));
  const input = p.join(base, "Game.fairy");
  const marker = p.join(base, "cache", "pending.flag");
  const context = { packages: [{ name: "A", publishName: "A", path: "out/A" }] };
  const calls = [];
  fs.writeFileSync(input, "<project/>");
  fs.mkdirSync(p.dirname(marker));
  function configure(config) {
    fs.writeFileSync(p.join(base, "ofgui.json"), JSON.stringify(config));
    return find(input);
  }
  function run(options = {}) {
    calls.length = 0;
    const runtime = { isolated: true, run(args) {
      calls.push(args);
      if (args[0] === "context") return { result: context };
      if (args[0] === "validate") return { result: { packages: ["A"], complete: true, status: "valid" } };
      if (args[0] === "publish") {
        const dest = p.join(args[args.indexOf("-o") + 1], "A");
        fs.mkdirSync(dest);
        fs.writeFileSync(p.join(dest, "A_fui.bytes"), "new");
      } else assert.equal(args[0], "callbacks");
    } };
    publish(find(input), { input, action: "codegen", lockTimeout: 0, ...options }, runtime, {});
    return calls;
  }
  return { base, marker, context, configure, run, calls };
}

test("标记仅在工程配置后生效，不阻止预览或纯资源发布，清除后恢复插件", () => {
  const { marker, configure, run, calls } = fixture();
  fs.writeFileSync(marker, "");
  assert.equal(run().at(-1)[0], "callbacks");
  configure({ plugins: { blockedBy: "cache/pending.flag" } });
  for (const action of ["codegen", "publish"]) {
    assert.throws(() => run({ action }), /cache\/pending.flag/);
    assert.deepEqual(calls.map((args) => args[0]), ["context"]);
    assert.ok(!run({ action, dryRun: true }).some((args) => args[0] === "callbacks"));
  }
  assert.equal(run({ action: "publish", noPlugins: true }).at(-1)[0], "publish");
  fs.unlinkSync(marker);
  assert.ok(run().at(-1).includes("--blocked-by=cache/pending.flag"));
});

test("目录保护覆盖包路径和显式输出，不能覆盖内置保护或误伤同名前缀", () => {
  const { base, context, configure } = fixture();
  const path = p.join(base, "cache");
  assert.doesNotThrow(() => layout(configure({}), context, path));
  const proj = configure({ publish: { protectedDirectories: ["cache"] } });
  for (const dir of [path, p.join(path, "sub"), p.join(base, "assets")])
    assert.throws(() => layout(proj, context, dir), /拒绝危险/);
  assert.doesNotThrow(() => layout(proj, context, path + "-other"));
  context.packages[0].path = "cache/A";
  assert.throws(() => layout(proj, context), /拒绝危险/);
});

test("工程扩展路径不能越界，无效配置直接报错", () => {
  const { configure } = fixture();
  for (const value of ["", "/root", "..", "a/../b", "C:/temp", "a\\b", 1, null]) {
    assert.throws(() => configure({ plugins: { blockedBy: value } }), /plugins.blockedBy/);
    assert.throws(() => configure({ publish: { protectedDirectories: [value] } }), /publish.protectedDirectories/);
  }
  assert.throws(() => configure({ publish: { protectedDirectories: "cache" } }), /protectedDirectories/);
});
