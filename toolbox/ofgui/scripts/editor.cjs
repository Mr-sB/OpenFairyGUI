"use strict";
const fs = require("node:fs");
const p = require("node:path");
const { checkPath } = require("./project.cjs");

function jobDir(proj) {
  const id = process.env.OFGUI_EDITOR_JOB;
  if (!/^[a-f0-9]{32}$/i.test(id || "")) throw Error("无效的编辑器任务编号");
  const dir = p.join(proj.base, ".objs", "ofgui", id);
  checkPath(dir);
  return dir;
}

// 仅编辑器正式发布调用。锁内先交给 Lua，同步完成后才允许读取工程。
function prepareEditor(proj, timeoutMs = 300000) {
  try {
    const dir = jobDir(proj);
    const file = (name) => p.join(dir, "hooks." + name);
    fs.renameSync(file("pending"), file("request"));
    const deadline = performance.now() + timeoutMs;
    const sleep = new Int32Array(new SharedArrayBuffer(4));
    for (;;) {
      if (fs.existsSync(file("cancelled"))) throw Error("编辑器已取消发布回调");
      if (fs.existsSync(file("failed"))) throw Error(fs.readFileSync(file("error"), "utf8"));
      if (fs.existsSync(file("ok"))) return;
      if (performance.now() >= deadline) {
        // 迟到的编辑器不能领取已过期的请求，也不能放行下一次发布。
        for (const state of ["request", "running"]) {
          try {
            fs.renameSync(file(state), file("expired"));
            break;
          } catch (e) {
            if (e.code !== "ENOENT") throw e;
          }
        }
        throw Error("等待编辑器发布回调超时，请检查插件");
      }
      Atomics.wait(sleep, 0, 0, 50);
    }
  } catch (e) {
    throw Object.assign(e, { errorCode: "EDITOR_HOOK_FAILED" });
  }
}

// 只核对本次任务的预览，日常发布没有预览目录时直接放行。
function checkPreview(proj, changes) {
  try {
    const preview = p.join(jobDir(proj), "dry-run");
    if (!fs.existsSync(preview)) return;
    const report = JSON.parse(fs.readFileSync(p.join(preview, "report.json"), "utf8").replace(/^\uFEFF/, ""));
    if (!report.success || !report.dryRun || report.project !== proj.project) throw Error("预览报告不匹配");
    for (const key of ["updated", "deleted"]) {
      const confirmed = new Set(report.changes[key]);
      const extra = changes[key].find((path) => !confirmed.has(path));
      if (extra) throw Error("覆盖或删除清单已变化，请重新预览发布。\n" + extra);
    }
  } catch (e) {
    throw Object.assign(e, { errorCode: "EDITOR_PREVIEW_CHANGED" });
  }
}

module.exports = { prepareEditor, checkPreview };
