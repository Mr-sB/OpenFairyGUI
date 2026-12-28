"use strict";
const fs = require("node:fs"),
  p = require("node:path"),
  { createHash } = require("node:crypto");
const { sha } = require("./ensure.cjs");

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
// 仅在本次发布或编辑器预览期间检查并发修改。跨包引用可能指向未选中的包。
function sourceDigest({ base, project, configPath }) {
  const hash = createHash("sha256");
  function add(file) {
    hash.update(JSON.stringify([p.relative(base, file), sha(fs.readFileSync(file))]));
  }
  add(project);
  if (configPath && p.dirname(configPath) !== p.join(base, "settings")) add(configPath);
  for (const name of fs.readdirSync(base).sort())
    if (name === "settings" || name === "assets" || /^assets_.+/.test(name)) walk(p.join(base, name), add);
  return hash.digest("hex");
}
module.exports = { walk, sourceDigest };
