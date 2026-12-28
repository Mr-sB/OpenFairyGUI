"use strict";
const fs = require("node:fs"),
  p = require("node:path");
const { sha, home } = require("./ensure.cjs"),
  { fingerprint } = require("./plugin-id.cjs");
function plugins(project, config, opts) {
  const parent = p.join(p.dirname(project), "plugins");
  const { enabled = "all", included = [], excluded = [] } = config.plugins ?? {};
  const names = (value) => Array.isArray(value) && value.every((n) => typeof n === "string");
  if (enabled !== "all" && enabled !== "none" && !names(enabled))
    throw Error('plugins.enabled 应为 "all"、"none" 或名称数组');
  if (!names(included)) throw Error("plugins.included 应为名称数组");
  if (!names(excluded)) throw Error("plugins.excluded 应为名称数组");
  // 显式指定的动态入口无需静态匹配。排除项也不参与缺失检查，避免误报已停用的插件。
  const selected = new Set(Array.isArray(enabled) ? [...enabled, ...included] : included);
  for (const name of excluded) selected.delete(name);
  if (fs.existsSync(parent) && fs.lstatSync(parent).isSymbolicLink()) throw Error("拒绝链接的插件目录");
  const found = [];
  for (const name of fs.existsSync(parent) ? fs.readdirSync(parent).sort() : []) {
    if (excluded.includes(name) || (enabled !== "all" && !selected.has(name))) continue;
    const dir = p.join(parent, name);
    if (!fs.existsSync(p.join(dir, "main.lua"))) continue;
    if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(p.join(dir, "main.lua")).isFile())
      throw Error("Lua 插件入口无效 " + name);
    if (!selected.has(name)) {
      // 只静态筛选候选，不为探测回调而执行未授权的 Lua。
      const lua = fs
        .readFileSync(p.join(dir, "main.lua"), "utf8")
        .replace(
          /--\[(=*)\[[\s\S]*?\]\1\]|--[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\[(=*)\[[\s\S]*?\]\2\]/g,
          " ",
        );
      if (!/\bfunction\s+(?:[\w.]+[.:])?onPublish\s*\(|\bonPublish\s*=(?!=)/.test(lua)) continue;
    }
    found.push({ name, digest: fingerprint(dir), dir });
  }
  if ([...selected].some((n) => !found.some((f) => f.name === n))) throw Error("配置的 Lua 插件不存在或没有 main.lua");
  const ci = !!(
    process.env.JENKINS_URL ||
    process.env.JENKINS_HOME ||
    process.env.BUILD_TAG?.startsWith("jenkins-") ||
    /^(true|1)$/i.test(process.env.CI || "")
  );
  const explicit = opts.allowlist || process.env.OFGUI_ALLOWLIST;
  const file = explicit ? p.resolve(explicit) : p.join(home, "trust", sha(project) + ".json");
  if (explicit && (!p.isAbsolute(explicit) || !fs.existsSync(file))) throw Error("请提供受控白名单的绝对路径");
  const approved = ci && !explicit ? {} : fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  for (const f of found) f.trusted = Object.hasOwn(approved, f.name) && approved[f.name] === f.digest;
  if (opts.action === "trust" && opts.approve) {
    if (ci || explicit) throw Error("CI 或外部白名单模式不能记录本机授权");
    const f = found.find((f) => f.digest === opts.approve && f.name === opts.plugin);
    if (!f) throw Error("请先核对插件名称与当前 SHA-256");
    const current = { ...approved, [f.name]: f.digest };
    fs.mkdirSync(p.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(current, null, 2), { mode: 0o600 });
    f.trusted = true;
  }
  return found;
}
function requireTrust(list, runner, opts) {
  if (!list.length) return;
  const missing = list.filter((f) => !f.trusted);
  if (missing.length)
    throw Error(
      "尚未授权或内容已变更，先执行 trust 审核这些插件 " + missing.map((f) => f.name + " " + f.digest).join(", "),
    );
  if (!runner.isolated && !opts.allowUnsandboxed)
    throw Error("断网沙箱不可用。可用 --no-plugins 仅发资源。经明确授权才可使用 --allow-unsandboxed");
  if (!runner.isolated) console.error("警告：已显式授权在无断网沙箱时运行受信插件。");
}
module.exports = { plugins, requireTrust };
