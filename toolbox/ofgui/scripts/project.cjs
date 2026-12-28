"use strict";
const fs = require("node:fs"),
  p = require("node:path"),
  os = require("node:os");
const { home } = require("./ensure.cjs");
const norm = (s) => p.resolve(s).normalize("NFC").toLowerCase();
const within = (parent, file) => norm(file) === norm(parent) || norm(file).startsWith(norm(parent) + p.sep);
function safeFile(name) {
  if (
    !name ||
    /[/\\:,\0\r\n]/.test(name) ||
    name === "." ||
    name === ".." ||
    name.trim() !== name ||
    /^\.git$/i.test(name)
  )
    throw Error("无效包名 " + name);
  return name;
}
function checkPath(path) {
  let d = p.resolve(path);
  while (d !== p.dirname(d)) {
    if (
      !(process.platform === "darwin" && ["/tmp", "/var"].includes(d)) &&
      fs.lstatSync(d, { throwIfNoEntry: false })?.isSymbolicLink()
    )
      throw Error("拒绝经过符号链接的路径 " + d);
    d = p.dirname(d);
  }
}
// 同一工程优先使用 settings，兼容已有的根目录配置。两处配置不合并。
function configAt(dir) {
  const settings = p.join(dir, "settings", "ofgui.json");
  return fs.existsSync(settings) ? settings : p.join(dir, "ofgui.json");
}

function find(input) {
  const given = fs.realpathSync(input || process.cwd());
  const isFile = fs.statSync(given).isFile();
  const file = isFile && p.basename(given) !== "ofgui.json";
  let dir = isFile ? p.dirname(given) : given;
  // 从 settings/ofgui.json 进入时，未指定 project 也应从工程目录查找 .fairy。
  if (!file && p.basename(dir) === "settings" && fs.existsSync(p.join(dir, "ofgui.json"))) dir = p.dirname(dir);
  let at = dir,
    config = {},
    configPath;
  while (true) {
    const candidate = configAt(at);
    if (fs.existsSync(candidate)) {
      configPath = candidate;
      config = JSON.parse(fs.readFileSync(candidate, "utf8").replace(/^\uFEFF/, ""));
      break;
    }
    if (fs.existsSync(p.join(at, ".git")) || p.dirname(at) === at) break;
    at = p.dirname(at);
  }
  let project = file ? given : config.project ? p.resolve(p.dirname(configPath), config.project) : null;
  if (!project) {
    const hits = [];
    function look(d, depth) {
      const entries = fs.readdirSync(d, { withFileTypes: true });
      for (const f of entries) if (f.isFile() && f.name.endsWith(".fairy")) hits.push(p.join(d, f.name));
      if (depth > 0)
        for (const f of entries)
          if (
            f.isDirectory() &&
            !/^(?:\.|node_modules$|Library$|Temp$|Logs$|obj$|Packages$|ProjectSettings$|UserSettings$)/.test(
              f.name,
            ) &&
            !(f.name === "assets" && entries.some((o) => o.name.endsWith(".fairy")))
          )
            look(p.join(d, f.name), depth - 1);
    }
    look(dir, 3);
    if (hits.length !== 1)
      throw Error("请显式传入 .fairy 路径，找到 " + hits.length + " 个工程 " + hits.join(", "));
    project = hits[0];
  }
  project = fs.realpathSync(project);
  if (!project.endsWith(".fairy") || !fs.statSync(project).isFile()) throw Error("需要 .fairy 文件");
  const base = p.dirname(project);
  const local = configAt(base);
  if (configPath !== local && fs.existsSync(local)) return find(project);
  // UI 工程可以是独立 Git 仓库。仅允许上一级明确指向此工程的配置跨过边界。
  if (!configPath && fs.existsSync(p.join(base, ".git"))) {
    const candidate = configAt(p.dirname(base));
    if (fs.lstatSync(candidate, { throwIfNoEntry: false })?.isFile()) {
      const outer = JSON.parse(fs.readFileSync(candidate, "utf8").replace(/^\uFEFF/, ""));
      if (typeof outer.project === "string" && p.resolve(p.dirname(candidate), outer.project) === project) {
        configPath = candidate;
        config = outer;
      }
    }
  }
  if (config.project && file && fs.realpathSync(p.resolve(p.dirname(configPath), config.project)) !== project)
    throw Error("指定工程与 ofgui.json 不一致");
  if (config.publish?.generateCode !== undefined && typeof config.publish.generateCode !== "boolean")
    throw Error("generateCode 需要布尔值");
  const blockedBy = config.plugins?.blockedBy;
  if (blockedBy !== undefined) validateRelativePath(blockedBy, "plugins.blockedBy");
  const protectedDirs = config.publish?.protectedDirectories;
  if (protectedDirs !== undefined) {
    if (!Array.isArray(protectedDirs)) throw Error("publish.protectedDirectories requires an array");
    for (const dir of protectedDirs) validateRelativePath(dir, "publish.protectedDirectories");
  }
  return { project, base, config, configPath };
}
// 工程扩展只能引用 .fairy 目录内的相对路径，不能放宽内置的目录保护。
function validateRelativePath(value, key) {
  if (typeof value !== "string" || /[:\\\0\r\n]/.test(value) ||
      value.split("/").some((part) => !part.trim() || part === "." || part === ".."))
    throw Error(key + " requires a relative project path");
}
function layout(proj, ctx, output) {
  const { base } = proj,
    names = new Set(),
    destinations = new Map();
  const protectedDirs = ["assets", "plugins", "settings", ...(proj.config?.publish?.protectedDirectories ?? [])]
    .map((name) => p.join(base, name));
  const list = ctx.packages.map((item) => {
    safeFile(item.name);
    const pub = safeFile(item.publishName);
    const key = pub.normalize("NFC").toLowerCase();
    if (names.has(key)) throw Error("重复发布名 " + pub);
    names.add(key);
    const raw = (item.path || ctx.output || "").trim();
    const expanded = raw.replace(/\{([^{}]+)\}/g, (t, k) =>
      k === "publish_file_name"
        ? pub
        : k === "branch_name"
          ? ""
          : Object.hasOwn(ctx.variables, k)
            ? String(ctx.variables[k])
            : t,
    );
    if (!output && (!expanded || /[{}]/.test(expanded)))
      throw Error("无法确定输出路径，请指定 -o 或配置 Publish.json");
    const dir = output ? p.resolve(output, pub) : p.resolve(base, expanded.replaceAll("\\", "/"));
    const tokens = dir.split(p.sep);
    if (
      process.platform === "win32" &&
      (/^\\\\/.test(dir) || tokens.slice(1).some((n) => /[<>:"|?*]|[. ]$/.test(n)))
    )
      throw Error("不支持网络共享或不安全的 Windows 路径 " + dir);
    const dedicated = !!output || /[/\\]\{publish_file_name\}[/\\]?$/.test(raw) || p.basename(dir) === pub;
    if (
      (process.platform !== "win32" && /^[A-Za-z]:/.test(expanded) && !output) ||
      p.dirname(dir) === p.parse(dir).root ||
      within(dir, base) ||
      within(dir, os.homedir()) ||
      within(home, dir) ||
      protectedDirs.some((x) => within(x, dir) || within(dir, x)) ||
      tokens.some((x) => /^(\.git|\.svn|node_modules|\.ssh|\.codex)$/i.test(x)) ||
      [
        "assets",
        "library",
        "projectsettings",
        "packages",
        "scripts",
        "plugins",
        "resources",
        "streamingassets",
      ].includes(p.basename(dir).toLowerCase())
    )
      throw Error("拒绝危险的输出目录 " + dir);
    if (!output && !within(p.dirname(base), dir))
      throw Error("工程输出位于工程父目录之外，请用 -o 明确指定专用输出根目录");
    checkPath(dir);
    destinations.set(norm(dir), (destinations.get(norm(dir)) || 0) + 1);
    return { ...item, dir, dedicated };
  });
  for (const item of list) {
    if (destinations.get(norm(item.dir)) > 1) item.dedicated = false;
    if (list.some((x) => norm(x.dir) !== norm(item.dir) && within(item.dir, x.dir)))
      throw Error("不允许嵌套包输出目录");
  }
  return list;
}
module.exports = { find, layout, norm, within, checkPath };
