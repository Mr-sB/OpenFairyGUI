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
// 在单独包中验证共享图集上限之外的独立纹理，不把项目素材带入发行包。
async function largeImage(mode) {
  const folder = p.join(dir, "assets", "Large");
  const source = p.join(folder, "map.jpg");
  if (mode === "large") {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(p.join(folder, "package.xml"),
      '<packageDescription id="qrstuvwx"><resources>' +
      '<image id="map01" name="map.jpg" path="/" atlas="alone_npot" exported="true"/></resources><publish name=""/></packageDescription>');
    await sharp({ create: { width: 3368, height: 5770, channels: 3, background: "#897bdb" } }).jpeg().toFile(source);
  } else if (mode === "check-large") {
    const out = p.join(dir, "..", "Build", "Large", "Large_atlas_map01.png");
    const { width, height, format } = await sharp(out).metadata();
    assert.deepEqual([width, height, format], [3368, 5770, "png"]);
    const pixels = async (file) => sha(await sharp(file).ensureAlpha().raw().toBuffer());
    assert.equal(await pixels(out), await pixels(source));
  } else if (mode === "boundary") {
    // RGBA 解码恰好 256 MiB，覆盖旧的 PNG 解压长度限制。
    const xml = p.join(folder, "package.xml");
    fs.writeFileSync(xml, fs.readFileSync(xml, "utf8").replace("map.jpg", "map.png"));
    await sharp({ create: { width: 8192, height: 8192, channels: 4, background: "#123456" } })
      .png().toFile(p.join(folder, "map.png"));
  } else if (mode === "oversize") {
    const xml = p.join(folder, "package.xml");
    fs.writeFileSync(xml, fs.readFileSync(xml, "utf8").replace("map.png", "map.jpg"));
    await sharp({ create: { width: 8193, height: 8192, channels: 3, background: "#333333" } }).jpeg().toFile(source);
  } else if (mode === "corrupt") {
    fs.truncateSync(source, 512);
  } else throw Error("未知图集测试命令");
}
if (mode === "prepare") prepare(dir);
else if (mode === "verify") verify(dir);
else largeImage(mode);
