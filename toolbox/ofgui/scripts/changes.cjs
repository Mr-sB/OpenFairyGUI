"use strict";
const fs = require("node:fs"),
  p = require("node:path"),
  { spawnSync } = require("node:child_process");
const { sha } = require("./ensure.cjs");
function git(base) {
  const run = (...args) => {
    const r = spawnSync("git", ["-C", base, "--no-optional-locks", "-c", "core.fsmonitor=false", ...args], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    return r.status === 0 ? r.stdout.trimEnd() : "";
  };
  const prefix = run("rev-parse", "--show-prefix");
  const branch = run("symbolic-ref", "-q", "HEAD") || run("rev-parse", "HEAD") || "no-git";
  const files = run(
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--",
    "assets",
    "settings",
    "*.fairy",
  )
    .split("\0")
    .filter(Boolean);
  const changes = files
    .map((x) => x.replace(/^.. /, ""))
    .map((x) => (x.startsWith(prefix) ? x.slice(prefix.length) : x));
  return { branch, changes };
}
function walk(dir, consume, rel = "") {
  if (!fs.existsSync(dir)) return;
  if (!fs.lstatSync(dir).isDirectory()) throw Error("目录无效或包含链接 " + dir);
  for (const name of fs.readdirSync(dir).sort()) {
    const file = p.join(dir, name),
      stat = fs.lstatSync(file);
    if (name === ".DS_Store") continue;
    if (name === ".git") throw Error("目标包含 Git 工作区，停止 " + file);
    if (stat.isDirectory()) walk(file, consume, rel + name + "/");
    else if (stat.isFile()) consume(file, rel + name);
    else throw Error("拒绝链接和特殊文件 " + file);
  }
}
function scan(project, packages, plugins, gitInfo) {
  const shared = [sha(fs.readFileSync(project.project)), project.config, plugins.map((x) => [x.name, x.digest])];
  const base = project.base;
  const hash = (file, key) => shared.push([key, sha(fs.readFileSync(file))]);
  walk(p.join(base, "settings"), hash);
  for (const d of fs.readdirSync(base).sort())
    if (/^assets_.+/.test(d)) walk(p.join(base, d), (f, n) => hash(f, d + "/" + n));
  const result = Object.create(null);
  const touched = new Set(
    gitInfo.changes
      .map((f) => f.split("/"))
      .filter((a) => a[0] === "assets")
      .map((a) => a[1]),
  );
  // Git 定位优先检查的包。仍核对其余文件，覆盖已提交、忽略和非 Git 工程的变动。
  for (const item of [...packages].sort((a, b) => Number(touched.has(b.name)) - Number(touched.has(a.name)))) {
    const files = [],
      deps = new Set(),
      folder = p.join(base, "assets", item.name);
    if (!fs.existsSync(p.join(folder, "package.xml"))) throw Error("包目录不匹配 " + folder);
    walk(folder, (file, key) => {
      const bytes = fs.readFileSync(file);
      files.push([key, sha(bytes)]);
      if (/\.(xml|json|fnt|txt|atlas|plist|bytes)$/i.test(key)) {
        const text = bytes.toString("utf8");
        for (const other of packages)
          if (
            other.name !== item.name &&
            (text.includes(other.id) ||
              text.includes("ui://" + other.name + "/") ||
              text.includes('pkg="' + other.name + '"'))
          )
            deps.add(other.name);
      }
    });
    result[item.name] = {
      source: sha(JSON.stringify([item.id, item.publishName, files])),
      deps: [...deps].sort(),
    };
  }
  // 包名、顺序和标识的变化可能改变引用索引，即使 XML 不变也需重发。
  shared.push(packages.map((x) => [x.id, x.name, x.publishName]));
  const global = sha(JSON.stringify(shared));
  // 传递依赖也进入指纹。手动只发底层包后，上层包下次仍会命中变更。
  for (const item of packages) {
    const refs = new Set();
    function visit(name) {
      if (refs.has(name)) return;
      refs.add(name);
      for (const dep of result[name].deps) visit(dep);
    }
    visit(item.name);
    result[item.name].fingerprint = sha(
      JSON.stringify([global, [...refs].sort().map((n) => [n, result[n].source])]),
    );
  }
  return Object.fromEntries(packages.map((it) => [it.name, result[it.name]]));
}
function choose(items, old, current, options, gitInfo) {
  const wanted = options.packages;
  if (wanted)
    for (const name of wanted) if (!items.some((it) => it.name === name)) throw Error("不存在的包 " + name);
  const reasons = Object.create(null);
  for (const it of items) {
    const prev = old[it.name],
      why = [];
    if (options.all || wanted?.includes(it.name)) why.push("指定发布");
    if (!prev || prev.dir !== it.dir) why.push("尚无快照或路径变化");
    else {
      if (prev.fingerprint !== current[it.name].fingerprint) why.push("源文件、依赖、插件或配置变化");
      if (
        Object.entries(prev.files).some(([rel, h]) => {
          const f = p.join(it.dir, rel);
          return !fs.existsSync(f) || !fs.lstatSync(f).isFile() || sha(fs.readFileSync(f)) !== h;
        })
      )
        why.push("产物缺失或已修改");
    }
    if (why.length && (!wanted || wanted.includes(it.name))) {
      if (gitInfo.changes.some((n) => ("/" + n).includes("/assets/" + it.name + "/")))
        why.push("Git 工作区有该包的变更");
      reasons[it.name] = why;
    }
  }
  return reasons;
}
module.exports = { scan, git, walk, choose };
