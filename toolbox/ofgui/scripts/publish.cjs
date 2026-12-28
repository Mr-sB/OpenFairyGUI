"use strict";
const fs = require("node:fs"),
  p = require("node:path"),
  os = require("node:os");
const { sourceDigest } = require("./changes.cjs");
const { layout, find } = require("./project.cjs");
const { acquire } = require("./lock.cjs");
const { prepareEditor, checkPreview } = require("./editor.cjs");
const { plugins, requireTrust } = require("./trust.cjs");
const { plan, transaction } = require("./cleanup.cjs");
const { validate } = require("./validate.cjs");
function publish(proj, opts, runtime, report) {
  const start = performance.now();
  const stats = (report.timings = {
    lockMs: 0,
    editorMs: 0,
    scanMs: 0,
    validateMs: 0,
    publishMs: 0,
    pluginMs: 0,
    cleanupMs: 0,
    totalMs: 0,
  });
  let phase = "lockMs",
    last = start;
  function step(next) {
    const now = performance.now();
    stats[phase] += Math.round(now - last);
    phase = next;
    last = now;
  }
  try {
    const unlock = acquire(proj, opts);
    try {
      if (opts.editorHooks) {
        step("editorMs");
        prepareEditor(proj);
      }
      step("scanMs");
      let current;
      try {
        current = find(opts.input);
        if (current.project !== proj.project || JSON.stringify(current.config) !== JSON.stringify(proj.config))
          throw Error("等待期间工程配置已变更，请重试");
      } catch (e) {
        throw Object.assign(e, { errorCode: "LOCK_PROJECT_CHANGED" });
      }
      return execute(current, opts, runtime, report, step);
    } finally {
      unlock();
    }
  } finally {
    step("totalMs");
    stats.totalMs = Math.round(performance.now() - start);
  }
}
// Windows 编辑器可能在预览或正式发布失败后安装原生文件。无法核实源内容时也要禁止回退。
function checkSource(proj, before) {
  try {
    const current = sourceDigest(proj);
    if (before !== undefined && current !== before)
      throw Error("发布期间工程内容或分支变化，未替换目标文件，请重试");
    return current;
  } catch (error) {
    throw Object.assign(error, { errorCode: "EDITOR_OUTPUT_CONFLICT" });
  }
}

function execute(proj, opts, runtime, report, step) {
  const { base, project, config } = proj;
  const code = opts.action === "codegen";
  const withPlugins = code || opts.codegen || (!opts.noPlugins && config.publish?.generateCode !== false);
  const list = withPlugins ? plugins(project, config, opts) : [];
  report.plugins = list;
  const blockedBy = config.plugins?.blockedBy;
  if ((code || opts.codegen) && !list.length) throw Error("没有可调用的 Lua 发布插件");
  const before = !code && (!opts.dryRun || process.env.OFGUI_EDITOR_JOB) ? checkSource(proj) : undefined;
  let stage;
  try {
    const context = runtime.run(["context", project, "--json"]).result;
    const items = code ? context.packages : layout(proj, context, opts.output);
    // 发布范围只由当前工程和显式包名决定。未知包必须在打包和插件执行前报错。
    if (opts.packages)
      for (const name of opts.packages) if (!items.some((x) => x.name === name)) throw Error("没有包 " + name);
    const selected = opts.packages ? items.filter((item) => opts.packages.includes(item.name)) : items;
    const names = selected.map((x) => x.name);
    report.packages = names;
    if (!opts.dryRun && names.length) {
      requireTrust(list, runtime, opts);
      // 写入前先拦截，CLI 在每次加载插件前复查，覆盖打包期间新出现的标记。
      if (list.length && blockedBy && fs.existsSync(p.join(base, blockedBy)))
        throw Error("Plugin blocked by " + blockedBy);
    }
    function callbacks() {
      if (!names.length || !list.length) return;
      step("pluginMs");
      for (const f of list)
        runtime.run(
          ["callbacks", project, "--plugin", f.name, "--digest", f.digest, "--packages", names.join(","),
            ...(blockedBy ? ["--blocked-by=" + blockedBy] : [])],
          true,
        );
      step("cleanupMs");
    }
    if (code) {
      if (!opts.dryRun) callbacks();
      return;
    }
    if (!names.length) {
      report.skipped = true;
      report.validation = { status: "skipped", scope: "none", complete: false, packages: [], diagnostics: [] };
      return;
    }
    step("validateMs");
    report.validation = validate(runtime, project, opts.packages ? names : undefined);
    step("publishMs");
    stage = fs.mkdtempSync(p.join(os.tmpdir(), "ofgui-stage-"));
    runtime.run(["publish", project, "--no-plugins", "-p", names.join(","), "-o", stage, "--json"]);
    step("cleanupMs");
    const actions = plan(items, selected, stage, runtime);
    report.changes = {
      added: actions.writes.filter((w) => !w.replace).map((w) => w.dest),
      updated: actions.writes.filter((w) => w.replace).map((w) => w.dest),
      deleted: actions.deletes,
      unchanged: actions.unchanged.length,
      kept: actions.kept,
    };
    if (opts.dryRun) return;
    // 预览和正式发布分别持锁，即使没有回调，两次执行之间也可能出现未确认的覆盖或删除。
    if (process.env.OFGUI_EDITOR_JOB) checkPreview(proj, report.changes);
    checkSource(proj, before);
    transaction(actions, callbacks);
  } catch (error) {
    // 校验、打包或计划生成可能先于写入前检查失败。保留原始报错，仅在源变动时阻止原生回退。
    if (before !== undefined && !/^(LOCK|EDITOR)_/.test(error.errorCode)) {
      try {
        checkSource(proj, before);
      } catch {
        error.errorCode = "EDITOR_OUTPUT_CONFLICT";
      }
    }
    throw error;
  } finally {
    if (stage) fs.rmSync(stage, { recursive: true, force: true });
  }
}
module.exports = { publish };
