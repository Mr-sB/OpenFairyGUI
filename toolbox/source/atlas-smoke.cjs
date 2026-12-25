"use strict";
const fs = require("node:fs");
const p = require("node:path");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const sha = (data) => createHash("sha256").update(data).digest("hex");

// 只在子进程中加载 Sharp，避免 Windows 锁住临时安装目录中的 DLL。
const [, , entry, mode, dir] = process.argv;
const sharp = require(p.join(p.dirname(entry), "node_modules/sharp"));
async function prepare(base) {
  const images = [
    ["red", 9, 7, "#ff0000"],
    ["blue", 6, 4, "#0000ff"],
  ];
  const folder = p.join(base, "assets", "Common");
  const xml = p.join(folder, "package.xml");
  const entries = [];
  for (const [name, width, height, background] of images) {
    const file = name + ".png";
    await sharp({ create: { width, height, channels: 4, background } })
      .png()
      .toFile(p.join(folder, file));
    entries.push('<image id="img' + name + '" name="' + file + '" path="/" exported="true"/>');
  }
  fs.writeFileSync(xml, fs.readFileSync(xml, "utf8").replace("</resources>", entries.join("") + "</resources>"));
}
async function verify(out) {
  const files = {};
  for (const name of ["Common", "Login"]) {
    const file = name + "_fui.bytes";
    const bytes = fs.readFileSync(p.join(out, name, file));
    assert.equal(bytes.subarray(0, 4).toString(), "FGUI");
    assert(bytes.length > 32);
    files[file] = sha(bytes);
  }
  const file = "Common_atlas0.png",
    atlas = p.join(out, "Common", file);
  const { data, info } = await sharp(atlas).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const count = [0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (data.readUInt32BE(i) === 0xff0000ff) count[0]++;
    if (data.readUInt32BE(i) === 0x0000ffff) count[1]++;
  }
  assert(count[0] >= 63 && count[1] >= 24, "图集中缺少源图像素");
  files[file] = { width: info.width, height: info.height, rgba: sha(data) };
  process.stdout.write(JSON.stringify(files));
}
if (mode === "prepare") prepare(dir);
else if (mode === "verify") verify(dir);
else throw Error("未知图集测试命令");
