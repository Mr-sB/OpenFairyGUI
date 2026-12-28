"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const os = require("node:os");
const scripts = path.resolve(__dirname, "../scripts");
const cmd = fs.readFileSync(path.join(scripts, "bootstrap.cmd"), "utf8");

test("技能文档与 Windows 启动入口一致", () => {
  const doc = fs.readFileSync(path.resolve(__dirname, "../SKILL.md"), "utf8");
  assert.match(doc, /scripts\\bootstrap\.cmd/);
  assert.doesNotMatch(cmd, /powershell|\.ps1/i);
  assert.match(cmd, /"%~dp0ofgui\.cjs" %\*/);
});

test("Windows 独立调用保留中文参数、包名、JSON 和退出码", {skip: process.platform !== "win32"}, t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "技能 & 测试 ! "));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  fs.writeFileSync(path.join(dir, "bootstrap.cmd"), cmd);
  fs.writeFileSync(path.join(dir, "ofgui.cjs"), [
    'console.log(JSON.stringify({args: process.argv.slice(2), extra: process.env.NODE_PATH}));',
    'process.exitCode = 3;',
  ].join("\n"));
  const r = spawnSync(path.join(process.env.SystemRoot, "System32/cmd.exe"),
    ["/d", "/v:off", "/c", 'bootstrap.cmd validate "界面 & 测试 !.fairy" -p "Common,Login" --json'], {
      cwd: dir, windowsVerbatimArguments: true, windowsHide: true, encoding: "utf8",
      env: {...process.env, FGUI_NODE: process.execPath, NODE_PATH: "external", NODE_OPTIONS: "--bad-option",
        USERPROFILE: dir, OFGUI_NODE_ARCHIVE: path.join(dir, "absent.zip")},
    });
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), {args: ["validate", "界面 & 测试 !.fairy", "-p", "Common,Login", "--json"]});
});
