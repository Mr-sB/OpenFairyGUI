"use strict";
const fs = require("node:fs"),
  p = require("node:path"),
  os = require("node:os");
const { git, scan, choose } = require("./changes.cjs");
const { layout } = require("./project.cjs");
const { state } = require("./snapshot.cjs");
const { plugins, requireTrust } = require("./trust.cjs");
const { plan, transaction } = require("./cleanup.cjs");
const { validate } = require("./validate.cjs");
function publish(proj, opts, runtime, report) {
  const start = performance.now();
  const stats = (report.timings = {
    scanMs: 0,
    validateMs: 0,
    publishMs: 0,
    pluginMs: 0,
    cleanupMs: 0,
    totalMs: 0,
  });
  let phase = "scanMs",
    last = start;
  function step(next) {
    const now = performance.now();
    stats[phase] += Math.round(now - last);
    phase = next;
    last = now;
  }
  try {
    return execute(proj, opts, runtime, report, step);
  } finally {
    step("totalMs");
    stats.totalMs = Math.round(performance.now() - start);
  }
}
function execute(proj, opts, runtime, report, step) {
  const { base, project, config } = proj;
  const code = opts.action === "codegen";
  const withPlugins = code || opts.codegen || (!opts.noPlugins && config.publish?.generateCode !== false);
  const list = withPlugins ? plugins(project, config, opts) : [];
  report.plugins = list;
  if ((code || opts.codegen) && !list.length) throw Error("没有可调用的 Lua 发布插件");
  const info = git(base);
  const snapshot = state(proj, info.branch, opts);
  const unlock = snapshot.acquire();
  let stage;
  try {
    const context = runtime.run(["context", project, "--json"]).result;
    const items = code ? context.packages : layout(proj, context, opts.output);
    const old = snapshot.previous;
    const before = code ? null : scan(proj, items, list, info);
    const reasons = code ? {} : choose(items, old, before, opts, info);
    if (opts.packages)
      for (const name of opts.packages) if (!items.some((x) => x.name === name)) throw Error("没有包 " + name);
    const selected = items.filter((item) =>
      code ? !opts.packages || opts.packages.includes(item.name) : Object.hasOwn(reasons, item.name),
    );
    const names = selected.map((x) => x.name);
    const removed = code || opts.packages ? [] : Object.keys(old).filter((n) => !items.some((i) => i.name === n));
    Object.assign(report, {
      packages: names,
      reasons,
      removed,
      git: info,
      snapshot: snapshot.file,
    });
    if (!opts.dryRun && names.length) {
      requireTrust(list, runtime, opts);
      if (list.length && fs.existsSync(p.join(base, "autoGenCache", "pendingImports.json")))
        throw Error("请先在编辑器处理 pendingImports.json");
    }
    function callbacks() {
      if (!names.length || !list.length) return;
      step("pluginMs");
      for (const f of list)
        runtime.run(
          ["callbacks", project, "--plugin", f.name, "--digest", f.digest, "--packages", names.join(",")],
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
      if (removed.length && !opts.dryRun) {
        for (const name of removed) delete old[name];
        snapshot.save(old);
      }
      return;
    }
    step("validateMs");
    report.validation = validate(
      runtime,
      project,
      opts.packages || names.length !== items.length ? names : undefined,
    );
    step("publishMs");
    stage = fs.mkdtempSync(p.join(os.tmpdir(), "ofgui-stage-"));
    if (names.length)
      runtime.run(["publish", project, "--no-plugins", "-p", names.join(","), "-o", stage, "--json"]);
    step("cleanupMs");
    const actions = plan(items, selected, old, stage, runtime);
    report.changes = {
      added: actions.writes.filter((w) => !w.replace).map((w) => w.dest),
      updated: actions.writes.filter((w) => w.replace).map((w) => w.dest),
      deleted: actions.deletes,
      unchanged: actions.unchanged.length,
      kept: actions.kept,
    };
    if (opts.dryRun) return;
    if (
      JSON.stringify(before) !== JSON.stringify(scan(proj, items, list, info)) ||
      git(base).branch !== info.branch
    )
      throw Error("发布期间工程内容或分支变化，未替换目标文件，请重试");
    transaction(actions, () => {
      callbacks();
      for (const item of selected)
        old[item.name] = { ...before[item.name], dir: item.dir, files: actions.filesByName[item.name] };
      for (const name of removed) delete old[name];
      snapshot.save(old);
    });
  } finally {
    try {
      if (stage) fs.rmSync(stage, { recursive: true, force: true });
    } finally {
      unlock();
    }
  }
}
module.exports = { publish };
