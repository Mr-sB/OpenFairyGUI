"use strict";
// 只模拟编辑器与发布锁之间的文件交接，不加载插件或启动正式 CLI。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const { once } = require("node:events");
const { prepareEditor, checkPreview } = require("../scripts/editor.cjs");
const { sha } = require("../scripts/ensure.cjs");

function fixture(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ofgui-editor-")));
  const id = "a".repeat(32);
  const job = path.join(base, ".objs", "ofgui", id);
  fs.mkdirSync(job, { recursive: true });
  const oldId = process.env.OFGUI_EDITOR_JOB;
  process.env.OFGUI_EDITOR_JOB = id;
  t.after(() => {
    if (oldId === undefined) delete process.env.OFGUI_EDITOR_JOB;
    else process.env.OFGUI_EDITOR_JOB = oldId;
    fs.rmSync(base, { recursive: true, force: true });
  });
  const project = path.join(base, "Game.fairy");
  fs.writeFileSync(project, "<project/>");
  const file = (name) => path.join(job, "hooks." + name);
  fs.writeFileSync(file("pending"), "");
  return { base, project, job, file };
}

for (const reject of [false, true]) {
  test(reject ? "前置回调拒绝后不扫描且释放锁" : "持有锁时才请求编辑器，放行后再读工程", async (t) => {
    const { base, project, file } = fixture(t);
    const lock = path.join(base, "state", sha(project) + ".lock");
    // 隔离缓存目录，用假的 context 入口记录第一次读盘时机。
    const worker = new Worker(String.raw`
      const { workerData: data, parentPort } = require("node:worker_threads");
      const fs = require("node:fs");
      require(data.scripts + "/ensure.cjs").home = data.base;
      const { publish } = require(data.scripts + "/publish.cjs");
      const { find } = require(data.scripts + "/project.cjs");
      const report = {};
      const runtime = { run() {
        report.xml = fs.readFileSync(data.project, "utf8");
        throw Error("context reached");
      }};
      try {
        publish(find(data.project), {action:"publish", input:data.project, packages:["A"],
          lockTimeout:0, editorHooks:true, noPlugins:true}, runtime, report);
      } catch (e) {
        parentPort.postMessage({ code:e.errorCode, message:e.message, report });
      }
    `, { eval: true, workerData: { base, project, scripts: path.resolve(__dirname, "../scripts") } });
    t.after(() => worker.terminate());
    const result = once(worker, "message");
    for (let n = 0; !fs.existsSync(file("request")) && n < 200; n++)
      await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(fs.existsSync(lock));
    fs.renameSync(file("request"), file("running"));
    if (reject) fs.writeFileSync(file("error"), "rejected");
    else fs.writeFileSync(project, "<updated/>");
    fs.renameSync(file("running"), file(reject ? "failed" : "ok"));
    const [reply] = await result;
    assert.equal(reply.message, reject ? "rejected" : "context reached");
    assert.equal(reply.report.xml, reject ? undefined : "<updated/>");
    assert.equal(reply.code, reject ? "EDITOR_HOOK_FAILED" : undefined);
    assert.ok(reply.report.timings.editorMs > 0 && !fs.existsSync(lock));
  });
}

test("超时、取消和预览目录不能放行回调", (t) => {
  const proj = fixture(t);
  assert.throws(() => prepareEditor(proj, 1), { errorCode: "EDITOR_HOOK_FAILED" });
  assert.ok(fs.existsSync(proj.file("expired")) && !fs.existsSync(proj.file("request")));
  fs.writeFileSync(proj.file("pending"), "");
  fs.writeFileSync(proj.file("cancelled"), "");
  assert.throws(() => prepareEditor(proj), { errorCode: "EDITOR_HOOK_FAILED" });
  process.env.OFGUI_EDITOR_JOB += "/dry-run";
  assert.throws(() => prepareEditor(proj), { errorCode: "EDITOR_HOOK_FAILED" });
});

test("回调新增的覆盖或删除必须重新预览", (t) => {
  const proj = fixture(t);
  const dir = path.join(proj.job, "dry-run");
  fs.mkdirSync(dir);
  const changes = { updated: ["A"], deleted: ["B"] };
  fs.writeFileSync(path.join(dir, "report.json"), "\uFEFF" + JSON.stringify({
    success: true, project: proj.project, dryRun: true, changes,
  }));
  checkPreview(proj, changes);
  checkPreview(proj, { updated: [], deleted: [] });
  for (const key of ["updated", "deleted"]) {
    assert.throws(() => checkPreview(proj, { ...changes, [key]: ["C"] }), { errorCode: "EDITOR_PREVIEW_CHANGED" });
  }
});
