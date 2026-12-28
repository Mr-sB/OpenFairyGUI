"use strict";
// 模拟打包器，走实际的预览、发布计划和写入逻辑。工程和状态均隔离在临时目录。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ofgui-preview-")));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
require("../scripts/ensure.cjs").home = path.join(root, "cache");
const { publish } = require("../scripts/publish.cjs");
const { find } = require("../scripts/project.cjs");

function fixture(t) {
  const base = fs.mkdtempSync(path.join(root, "project-"));
  const input = path.join(base, "Game.fairy");
  const pkg = path.join(base, "assets", "A");
  const output = path.join(base, "out", "A");
  const id = "a".repeat(32);
  const preview = path.join(base, ".objs", "ofgui", id, "dry-run");
  const oldId = process.env.OFGUI_EDITOR_JOB;
  t.after(() => {
    if (oldId === undefined) delete process.env.OFGUI_EDITOR_JOB;
    else process.env.OFGUI_EDITOR_JOB = oldId;
  });
  fs.mkdirSync(pkg, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(input, "<project/>");
  fs.writeFileSync(path.join(pkg, "package.xml"), "<package/>");
  const runtime = {
    run(args) {
      if (args[0] === "context") return { result: { packages: [{ name: "A", id: "a", publishName: "A", path: "out/A" }] } };
      if (args[0] === "validate") return { result: { packages: ["A"], status: "valid", complete: true } };
      assert.equal(args[0], "publish");
      const dir = path.join(args[args.indexOf("-o") + 1], "A");
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, "A_fui.bytes"), "new");
    },
  };
  function run(dryRun = false, standalone = false) {
    if (standalone) delete process.env.OFGUI_EDITOR_JOB;
    else process.env.OFGUI_EDITOR_JOB = id + (dryRun ? "/dry-run" : "");
    const report = { project: input, dryRun };
    publish(find(input), { action: "publish", input, packages: ["A"], noPlugins: true, dryRun, lockTimeout: 0 }, runtime, report);
    if (dryRun) {
      fs.mkdirSync(preview, { recursive: true });
      fs.writeFileSync(path.join(preview, "report.json"), JSON.stringify({ ...report, success: true }));
    }
    return report;
  }
  return { run, target: path.join(output, "A_fui.bytes"), atlas: path.join(output, "A_atlas9.png") };
}

for (const kind of ["updated", "deleted"]) {
  test("无回调时拦截预览后新增的 " + kind + "，保留原件", (t) => {
    const { run, target, atlas } = fixture(t);
    const preview = run(true);
    assert.deepEqual(preview.changes.added, [target]);
    const file = kind === "updated" ? target : atlas;
    fs.writeFileSync(file, "external");
    fs.writeFileSync(file + ".meta", "guid");
    assert.throws(() => run(), { errorCode: "EDITOR_PREVIEW_CHANGED" });
    assert.equal(fs.readFileSync(file, "utf8"), "external");
    assert.equal(fs.readFileSync(file + ".meta", "utf8"), "guid");
    if (kind === "deleted") assert.equal(fs.existsSync(target), false);
    // 重新预览同一批文件后正常放行。
    run(true);
    run();
    assert.equal(fs.readFileSync(target, "utf8"), "new");
    assert.ok(!fs.existsSync(atlas));
  });
}

test("无预览的编辑器日常发布正常写入，独立 CLI 不读取编辑器报告", (t) => {
  const { run, target } = fixture(t);
  assert.deepEqual(run().changes.added, [target]);
  run(true);
  fs.writeFileSync(target, "external");
  assert.deepEqual(run(false, true).changes.updated, [target]);
});
