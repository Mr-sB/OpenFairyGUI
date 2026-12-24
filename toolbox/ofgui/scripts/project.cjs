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
function find(input) {
  const given = fs.realpathSync(input || process.cwd());
  const file = fs.statSync(given).isFile();
  const dir = file ? p.dirname(given) : given;
  let at = dir,
    config = {},
    configPath;
  while (true) {
    const candidate = p.join(at, "ofgui.json");
    if (fs.existsSync(candidate)) {
      configPath = candidate;
      config = JSON.parse(fs.readFileSync(candidate, "utf8").replace(/^\uFEFF/, ""));
      break;
    }
    if (fs.existsSync(p.join(at, ".git")) || p.dirname(at) === at) break;
    at = p.dirname(at);
  }
  let project = file ? given : config.project ? p.resolve(at, config.project) : null;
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
  const local = p.join(base, "ofgui.json");
  if (configPath !== local && fs.existsSync(local)) return find(project);
  // UI 工程可以是独立 Git 仓库。仅允许上一级明确指向此工程的配置跨过边界。
  if (!configPath && fs.existsSync(p.join(base, ".git"))) {
    const parent = p.dirname(base),
      candidate = p.join(parent, "ofgui.json");
    if (fs.lstatSync(candidate, { throwIfNoEntry: false })?.isFile()) {
      const outer = JSON.parse(fs.readFileSync(candidate, "utf8").replace(/^\uFEFF/, ""));
      if (typeof outer.project === "string" && p.resolve(parent, outer.project) === project) {
        at = parent;
        configPath = candidate;
        config = outer;
      }
    }
  }
  if (config.project && file && fs.realpathSync(p.resolve(at, config.project)) !== project)
    throw Error("指定工程与 ofgui.json 不一致");
  if (config.publish?.generateCode !== undefined && typeof config.publish.generateCode !== "boolean")
    throw Error("generateCode 需要布尔值");
  return { project, base, config, configPath };
}
function layout(proj, ctx, output) {
  const { base } = proj,
    names = new Set(),
    destinations = new Map();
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
      [home, ...["assets", "plugins", "settings", "autoGenCache"].map((n) => p.join(base, n))].some((x) =>
        within(x, dir),
      ) ||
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
