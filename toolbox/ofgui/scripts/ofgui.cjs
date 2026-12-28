"use strict";
const { parseArgs } = require("node:util");
const { ensure, pin, platform, runner } = require("./ensure.cjs");
const { find } = require("./project.cjs");
const { plugins } = require("./trust.cjs");
const { validate } = require("./validate.cjs");
const { publish } = require("./publish.cjs");
const help =
  "ofgui init | inspect | validate | trust | publish | codegen [工程目录或 .fairy]\n" +
  "  publish [--all | -p Login,Common] [-o 目录] [--dry-run] [--codegen | --no-plugins]\n" +
  "  validate [-p Login,Common]\n" +
  "  codegen [--all | -p Login,Common] [--dry-run]\n" +
  "  publish / codegen [--lock-timeout 秒数] 默认 300，0 表示不等待\n" +
  "  trust [--plugin 名称 --approve SHA256]\n" +
  "  通用选项 --json --strict --allowlist 绝对路径 --allow-unsandboxed";
const report = { version: pin.version, platform, success: false };
const json = process.argv.slice(2).includes("--json");
function main() {
  const boolean = { type: "boolean" },
    str = { type: "string" };
  const {
    positionals: [action, input, ...extra],
    values: v,
  } = parseArgs({
    allowPositionals: true,
    options: {
      packages: { ...str, short: "p" },
      output: { ...str, short: "o" },
      help: { ...boolean, short: "h" },
      json: boolean,
      all: boolean,
      "dry-run": boolean,
      "editor-hooks": boolean,
      "lock-timeout": str,
      strict: boolean,
      codegen: boolean,
      "no-codegen": boolean,
      "no-plugins": boolean,
      allowlist: str,
      approve: str,
      plugin: str,
      "allow-unsandboxed": boolean,
    },
  });
  if (!action || action === "help" || v.help) {
    console.log(help);
    return false;
  }
  const opts = {
    ...v,
    action,
    input,
    dryRun: v["dry-run"],
    editorHooks: v["editor-hooks"],
    lockTimeout: Number(v["lock-timeout"] ?? 300),
    noPlugins: v["no-plugins"] || v["no-codegen"],
    allowUnsandboxed: v["allow-unsandboxed"],
  };
  if (!["init", "inspect", "validate", "trust", "publish", "codegen"].includes(action) || extra.length)
    throw Error(help);
  if (
    (v.all && v.packages != null) ||
    (opts.noPlugins && (v.codegen || action === "codegen")) ||
    v.output === "" ||
    v.packages === "" ||
    (opts.editorHooks && (action !== "publish" || opts.dryRun || !v["no-plugins"] || !v.packages ||
      !/^[a-f0-9]{32}$/i.test(process.env.OFGUI_EDITOR_JOB || ""))) ||
    ((v.output || opts.noPlugins || opts.codegen) && action !== "publish") ||
    (v.packages && !["publish", "codegen", "validate"].includes(action)) ||
    ((opts.dryRun || v.all || v["lock-timeout"] != null) && !["publish", "codegen"].includes(action)) ||
    !/^\d+$/.test(v["lock-timeout"] ?? "300") || !Number.isSafeInteger(opts.lockTimeout * 1000) ||
    ((v.approve || v.plugin) && (action !== "trust" || !v.approve || !v.plugin))
  )
    throw Error("参数冲突或命令不支持该选项\n" + help);
  if (v.packages) {
    opts.packages = [...new Set(v.packages.split(",").map((x) => x.trim()))];
    if (opts.packages.includes("")) throw Error("包名不能为空");
  }
  report.command = action;
  const proj = action === "init" && !input ? null : find(input);
  if (proj) report.project = proj.project;
  if (action === "trust") {
    report.plugins = plugins(proj.project, proj.config, opts);
    return;
  }
  const entry = ensure(proj?.config.cliVersion);
  const runtime = runner(entry, opts);
  report.networkIsolated = runtime.isolated;
  if (action === "init") {
    report.entry = entry;
    report.node = process.execPath;
    return;
  }
  if (action === "inspect") {
    report.result = runtime.run(["inspect", proj.project, "--json"]).result;
    return;
  }
  if (action === "validate") {
    const start = performance.now();
    try {
      report.validation = validate(runtime, proj.project, opts.packages);
    } finally {
      report.timings = { validateMs: Math.round(performance.now() - start) };
    }
    if (report.validation.status !== "valid") process.exitCode = report.validation.status === "invalid" ? 1 : 3;
    return;
  }
  report.dryRun = !!opts.dryRun;
  publish(proj, opts, runtime, report);
}
try {
  if (main() === false) process.exit(0);
  report.success = !process.exitCode;
} catch (e) {
  report.error = e.message;
  if (e.errorCode) report.errorCode = e.errorCode;
  process.exitCode = 1;
}
if (json) console.log(JSON.stringify(report));
else {
  if (report.validation) {
    const v = report.validation;
    if (v.status === "skipped") console.log("无待发布包，跳过校验");
    else
      console.log(
        "校验",
        v.scope === "project" ? "全工程" : v.packages.join(","),
        v.status,
        "错误",
        v.errors,
        "警告",
        v.warnings,
      );
    for (const x of v.diagnostics.slice(0, 10))
      console.log(x.severity, x.packageName || "工程", x.code, x.sourcePath || x.path, x.message);
    if (v.diagnostics.length > 10) console.log("完整诊断请加 --json");
  }
  if (report.command === "trust" || report.command === "inspect")
    console.log(JSON.stringify(report.plugins || report.result, null, 2));
  if (report.entry) console.log("CLI", report.entry, "Node", report.node);
  if (report.packages) console.log(report.dryRun ? "预览" : "目标包", report.packages.join(", ") || "无");
  if (report.success && report.packages && !report.dryRun) console.log("已处理包数", report.packages.length);
  if (report.changes) {
    const c = report.changes;
    console.log(
      "新增",
      c.added.length,
      "修改",
      c.updated.length,
      "删除",
      c.deleted.length,
      "不变",
      c.unchanged,
      "保留待核对",
      c.kept.length,
    );
    if (report.dryRun) console.log(JSON.stringify(c, null, 2));
  }
  if (report.timings) console.log("用时（毫秒）", report.timings);
  if (report.error) console.error(report.error);
  else console.log(report.command, report.success ? "完成" : "未通过", pin.version);
}
