"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
// 包含非 Lua 辅助文件。拒绝链接，避免信任范围跨出已审阅的插件目录。
function fingerprint(dir) {
  const hash = crypto.createHash("sha256");
  function scan(root, rel) {
    const stat = fs.lstatSync(root);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(root).sort()) scan(path.join(root, name), rel + "/" + name);
    } else if (stat.isFile()) {
      hash.update(JSON.stringify([rel, stat.size])).update(fs.readFileSync(root));
    } else throw Error("插件中不支持符号链接或特殊文件 " + root);
  }
  scan(dir, "");
  return hash.digest("hex");
}
module.exports = { fingerprint };
