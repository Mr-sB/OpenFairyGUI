"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const p = require("node:path");
const pin = require("../ofgui/version.json");
const platforms = ["darwin-arm64", "linux-x64", "win32-x64"];
const report = ["## OpenFGUI " + pin.version, "", "| 平台 | 断网沙箱 |", "|---|---|"];
let baseline;
for (const platform of platforms) {
  const json = JSON.parse(fs.readFileSync(p.join("reports", platform + ".json"), "utf8"));
  assert.equal(json.platform, platform);
  assert.equal(json.version, pin.version);
  assert.equal(typeof json.networkIsolated, "boolean");
  const files = json.files;
  for (const key of ["Common_fui.bytes", "Login_fui.bytes"]) assert.match(files[key], /^[0-9a-f]{64}$/);
  const atlas = files["Common_atlas0.png"];
  assert(atlas.width > 0 && atlas.height > 0);
  assert.match(atlas.rgba, /^[0-9a-f]{64}$/);
  baseline ??= files;
  assert.deepEqual(files, baseline, platform + " 与 macOS 的包或图集像素不一致");
  report.push("| " + platform + " | " + (json.networkIsolated ? "启用" : "不可用，已测试拒绝策略") + " |");
}
report.push(
  "",
  "合成工程的两个二进制包、图集尺寸和 RGBA 像素在三个平台完全一致。",
  "",
  "```json",
  JSON.stringify(baseline, null, 2),
  "```",
  "",
);
console.log(report.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.join("\n"));
