"use strict";
// 在独立目录测试。需要先配置 OFGUI_ARCHIVE，或允许自动下载。
const fs = require("node:fs"),
  p = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
const { spawnSync, execFileSync } = require("node:child_process");
const root = fs.mkdtempSync(p.join(os.tmpdir(), "ofgui-test-"));
const dir = fs.realpathSync(root),
  base = p.join(dir, "UI Project"),
  out = p.join(dir, "Build");
const entry = p.resolve(__dirname, "../ofgui/scripts/ofgui.cjs");
const env = {
  ...process.env,
  HOME: dir,
  USERPROFILE: dir,
  CI: "",
  JENKINS_URL: "",
  JENKINS_HOME: "",
  BUILD_TAG: "",
  OFGUI_ALLOWLIST: "",
};
const write = (file, body) => {
  fs.mkdirSync(p.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
};
const project = p.join(base, "Demo.fairy"),
  plugin = p.join(base, "plugins", "Example", "main.lua"),
  record = p.join(base, "record.txt");
const json = (f, obj) => write(f, JSON.stringify(obj));
const xml = (name) => p.join(base, "assets", name, "View.xml");
const matrix = process.argv.includes("--matrix");
const win = process.platform === "win32";
let node = process.execPath;
function cli(action, args = [], expected = 0, extra = {}) {
  const launch = matrix && (action === "init" || action === "inspect");
  // Windows 的 init 和严格模式检查都经过 CMD，inspect 用兼容入口验证缓存复用。
  const useCmd = win && launch && action === "init";
  const cmd = launch
    ? win
      ? ["pwsh", "-NoProfile", "-NonInteractive", "-File", p.join(p.dirname(entry), "bootstrap.ps1")]
      : ["sh", p.join(p.dirname(entry), "bootstrap.sh")]
    : [node, entry];
  const proc = spawnSync(useCmd ? p.join(process.env.SystemRoot, "System32", "cmd.exe") : cmd[0], useCmd
    ? ["/d", "/v:off", "/s", "/c", '""' + p.join(p.dirname(entry), "bootstrap.cmd") + '" ' + [action, ".", ...args, "--json"].join(" ") + '"']
    : [...cmd.slice(1), action, dir, ...args, "--json"], {
    windowsVerbatimArguments: useCmd,
    cwd: dir,
    env: { ...env, ...extra },
    encoding: "utf8",
  });
  if (proc.error) throw proc.error;
  let result;
  try {
    result = JSON.parse(proc.stdout);
  } catch {
    throw Error(proc.stderr + " " + proc.stdout);
  }
  assert.equal(
    proc.status,
    expected,
    action + " " + JSON.stringify(result).slice(-1200) + " " + proc.stderr.slice(-900),
  );
  return result;
}
// 将失败原因显示在 Actions 的任务摘要中，原始异常仍使进程失败。
if (process.env.GITHUB_ACTIONS)
  process.on("uncaughtExceptionMonitor", (err) => {
    console.error(
      "::error::" +
        String(err.stack).slice(0, 1900).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A"),
    );
  });

console.log(dir);
if (matrix) {
  assert.equal(process.env.OFGUI_EXPECTED_PLATFORM, process.platform + "-" + process.arch);
  // 让启动脚本走无系统 Node 的真实下载安装分支，再验证第二次启动命中缓存。
  env.FGUI_NODE = p.join(dir, "absent-node");
  delete env.OFGUI_NODE_ARCHIVE;
  delete env.OFGUI_ARCHIVE;
}
write(project, '<projectDescription id="0123456789abcdef0123456789abcdef" type="Unity" version="5.0"/>');
json(p.join(dir, "ofgui.json"), { project: "UI Project/Demo.fairy", publish: { generateCode: false } });
const settings = p.join(base, "settings", "Publish.json");
function layout(path) {
  json(settings, {
    path,
    fileExtension: "bytes",
    binaryFormat: true,
    compressDesc: true,
    atlasSetting: { maxSize: 2048, paging: true },
  });
}
layout("../Build/{publish_file_name}");
for (const [n, id] of [
  ["Common", "abcdefgh"],
  ["Login", "ijklmnop"],
]) {
  write(
    p.join(base, "assets", n, "package.xml"),
    '<packageDescription id="' +
      id +
      '"><resources><component id="abc01" name="View.xml" path="/" exported="true"/></resources><publish name=""/></packageDescription>',
  );
  write(
    xml(n),
    '<component size="10,10"><displayList>' +
      (n === "Login" ? '<component id="n0" name="view" xy="0,0" pkg="abcdefgh" src="abc01"/>' : "") +
      "</displayList></component>",
  );
}
const code =
  'function onPublish(h) local f=assert(io.open(App.project.basePath.."/record.txt","a")); f:write(h.pkg.name.."\\\\n"); f:close() end'.replace(
    "\\\\n",
    "\\n",
  );
write(plugin, code);
write(p.join(base, "plugins", "Menu", "main.lua"), '-- function onPublish() end\nprint("onPublish = test")');
const { find } = require("../ofgui/scripts/project.cjs");
write(p.join(base, ".git"), "gitdir: fixture");
assert.equal(find(project).config.publish.generateCode, false);
json(p.join(base, "ofgui.json"), { plugins: { enabled: ["Menu"] } });
assert.deepEqual(find(dir).config.plugins.enabled, ["Menu"]);
fs.unlinkSync(p.join(base, "ofgui.json"));
fs.unlinkSync(p.join(base, ".git"));
const init = cli("init");
const pin = require("../ofgui/version.json");
assert.equal(init.platform, process.platform + "-" + process.arch);
assert.equal(init.version, pin.version);
if (matrix) {
  assert.equal(init.platform, process.env.OFGUI_EXPECTED_PLATFORM);
  assert(init.node.includes("node-v24.") && init.node !== process.execPath, init.node);
  node = init.node;
  env.OFGUI_ARCHIVE = p.join(dir, "missing-cli.tgz");
  env.OFGUI_NODE_ARCHIVE = p.join(dir, "missing-node.zip");
}
console.log("PASS 初始化", init.version, init.platform, init.node, "networkIsolated", init.networkIsolated);
if (process.platform === "darwin" && matrix) assert.equal(init.networkIsolated, true, "macOS 应启用断网沙箱");
if (!init.networkIsolated) assert.match(cli("init", ["--strict"], 1).error, /沙箱/);
assert.equal(cli("inspect").result.packages.length, 2);
assert.equal(cli("publish", ["--dry-run"]).changes.added.length, 2);
assert(!fs.existsSync(out));
const kept = [
  "Common_atlasManual.PNG",
  "Common_atlasFx_2.png",
  "Spine.asset",
  "2_Material.mat",
  "Crit.png",
  "common_atlas8.png",
  "Common_Atlas8.jpg",
  "Common_atlas9.jpeg",
  "Common_x.json",
  "nested/Common_atlas9.png",
  "Common_atlas7.png.meta",
];
const stale = ["Common_atlas_abc123.PNG", "Common_atlas20.jpg", "Common_snd.MP3", "Common_x.ogg", "Common_8.wav"];
const target = (n) => p.join(out, "Common", n);
for (const name of [...kept, ...stale]) {
  write(target(name), "before");
  if (!name.endsWith(".meta")) write(target(name) + ".meta", "guid: test");
}
const first = cli("publish");
assert.equal(first.changes.deleted.length, 2 * stale.length);
for (const n of stale) assert(!fs.existsSync(target(n)) && !fs.existsSync(target(n) + ".meta"));
for (const n of kept) {
  assert.equal(fs.readFileSync(target(n), "utf8"), "before");
  if (!n.endsWith(".meta")) assert.equal(fs.readFileSync(target(n) + ".meta", "utf8"), "guid: test");
}
assert.deepEqual(
  cli("trust").plugins.map((p) => p.name),
  ["Example"],
);
const valid = cli("validate", ["-p", "Login"]).validation;
assert.deepEqual(valid.packages, ["Login"]);
assert.equal(valid.scope, "packages");
assert.equal(valid.projectPackageCount, 2);
const oldLogin = fs.readFileSync(xml("Login"));
write(xml("Login"), "<bad>");
assert.equal(cli("validate", ["-p", "Common"]).validation.errors, 0);
const invalid = cli("validate", ["-p", "Login"], 1).validation;
assert(invalid.byPackage.Login.errors > 0);
assert(
  invalid.diagnostics.some(
    (d) => d.packageId === "ijklmnop" && d.resourceId === "abc01" && d.sourcePath.endsWith("View.xml"),
  ),
);
write(xml("Login"), oldLogin);
console.log("PASS 混合目录、同名规则、孤立元数据、插件筛选、嵌套配置与分包诊断");
assert.equal(first.packages.length, 2);
assert(!fs.existsSync(record));
const repeatFull = cli("publish");
assert.equal(repeatFull.validation.complete, true);
assert.equal(repeatFull.changes.unchanged, 2);
assert.deepEqual(repeatFull.packages.sort(), ["Common", "Login"]);
write(xml("Common"), '<component size="12,12"><displayList/></component>');
assert.deepEqual(cli("publish").packages.sort(), ["Common", "Login"]);
const common = fs.readdirSync(p.join(out, "Common")).find((f) => f.endsWith(".bytes"));
const bin = p.join(out, "Common", common);
const meta = bin + ".meta",
  other = p.join(out, "Common", "unused.png");
write(meta, "guid: orig");
write(other, "old");
write(other + ".meta", "guid: stale");
write(p.join(out, "Common.meta"), "guid: folder");
write(bin, "corrupt");
assert.deepEqual(cli("publish", ["-p", "Common"]).packages, ["Common"]);
assert(fs.existsSync(other) && fs.existsSync(other + ".meta"));
assert.equal(fs.readFileSync(meta, "utf8"), "guid: orig");
assert.equal(fs.readFileSync(p.join(out, "Common.meta"), "utf8"), "guid: folder");
fs.unlinkSync(bin);
assert.deepEqual(cli("publish", ["-p", "Common"]).packages, ["Common"]);
console.log("PASS 首次全量、预览、重复校验与按包重发、缺失与损坏、清理与 GUID");
assert.match(cli("codegen", [], 1).error, /授权/);
const authorize = () => cli("trust", ["--plugin", "Example", "--approve", cli("trust").plugins[0].digest]);
const approve = authorize();
// 仅对上面写入的自有 Lua 夹具测试无隔离时的授权和拒绝路径。
const flags = init.networkIsolated ? [] : ["--allow-unsandboxed"];
if (flags.length) assert.match(cli("codegen", [], 1).error, /沙箱/);
assert.match(cli("codegen", flags, 1, { CI: "true" }).error, /授权/);
// 使用合成工程的标记验证预览、纯资源发布、阻止及恢复，真实插件不参与测试。
const policy = p.join(base, "settings", "ofgui.json");
const marker = p.join(base, "cache", "pending.flag");
json(policy, { plugins: { blockedBy: "cache/pending.flag" }, publish: { protectedDirectories: ["cache"] } });
write(marker, "wait");
assert.match(cli("codegen", flags, 1).error, /Plugin blocked by/);
assert.match(cli("publish", ["--codegen", ...flags], 1).error, /Plugin blocked by/);
assert.match(cli("publish", ["--dry-run", "-o", p.dirname(marker)], 1).error, /危险/);
assert(cli("codegen", ["--dry-run"]).success);
assert(cli("publish", ["--no-plugins"]).success);
assert(!fs.existsSync(record));
fs.unlinkSync(marker);
const white = p.join(dir, "allowlist.json");
json(white, { Example: approve.plugins[0].digest });
cli("codegen", ["-p", "Login", ...flags], 0, { CI: "true", OFGUI_ALLOWLIST: white });
assert.equal(fs.readFileSync(record, "utf8").replaceAll("\r\n", "\n"), "Login\n");
cli("publish", ["-p", "Common", "--codegen", ...flags]);
assert.equal(fs.readFileSync(record, "utf8").replaceAll("\r\n", "\n"), "Login\nCommon\n");
fs.unlinkSync(policy);
write(plugin, 'function onPublish(h) error("test failure") end');
assert.match(cli("codegen", flags, 1).error, /已变更/);
authorize();
const prior = fs.readFileSync(bin);
write(xml("Common"), '<component size="77,77"><displayList/></component>');
assert.match(cli("publish", ["-p", "Common", "--codegen", ...flags], 1).error, /插件执行失败/);
assert(prior.equals(fs.readFileSync(bin)));
console.log("PASS 信任、CI 白名单、回调、显式参数优先、哈希变化与回滚");
const atlas = (mode, dir) =>
  execFileSync(init.node, [p.join(__dirname, "atlas-smoke.cjs"), init.entry, mode, dir], {
    env,
    encoding: "utf8",
  });
atlas("prepare", base);
const check = cli("validate").validation;
assert.equal(check.scope, "project");
assert.equal(check.complete, true);
const result = cli("publish", ["--all", "--no-plugins"]);
assert.equal(result.validation.errors, 0);
assert.equal(result.packages.length, 2);
const files = JSON.parse(atlas("verify", out));
const repeat = cli("publish", ["--all", "--no-plugins"]);
for (const field of ["added", "updated", "deleted"]) assert.deepEqual(repeat.changes[field], []);
assert.equal(repeat.changes.unchanged, 3);
console.log("PASS 原生 Sharp、图集颜色、重复发布与二进制", files);
layout("../Shared");
const shared = p.join(dir, "Shared");
cli("publish", ["--all"]);
write(p.join(shared, "external.txt"), "mine");
write(p.join(shared, "Common_atlas9.png"), "stale");
write(p.join(shared, "Login_atlas8.png"), "keep");
const retained = fs.readdirSync(shared).find((f) => f.startsWith("Login"));
cli("publish", ["-p", "Common"]);
assert(fs.existsSync(p.join(shared, "external.txt")) && fs.existsSync(p.join(shared, retained)));
fs.renameSync(p.join(base, "assets", "Login"), p.join(dir, "retired"));
assert.deepEqual(cli("publish").packages, ["Common"]);
assert(
  fs.existsSync(p.join(shared, retained)) &&
    fs.existsSync(p.join(shared, "Login_atlas8.png")) &&
    !fs.existsSync(p.join(shared, "Common_atlas9.png")),
);
layout("../Build/{publish_file_name}");
atlas("large", base);
const large = ["-p", "Large", "--no-plugins"];
assert.equal(cli("publish", large).validation.errors, 0);
atlas("check-large", base);
const map = p.join(out, "Large", "Large_atlas_map01.png");
write(map + ".meta", "keep");
const preview = cli("publish", [...large, "--dry-run"]);
assert.deepEqual(preview.changes.deleted, []);
assert.equal(preview.changes.unchanged, 2);
atlas("boundary", base);
assert.equal(cli("validate", ["-p", "Large"]).validation.status, "valid");
atlas("oversize", base);
const failed = cli("publish", large, 1);
for (const message of [failed.error, failed.validation.diagnostics[0].message]) {
  assert.match(message, /8193x8192.*67108864/);
}
assert.match(failed.error, /map\.jpg/);
assert.equal(fs.readFileSync(map + ".meta", "utf8"), "keep");
atlas("corrupt", base);
assert.equal(cli("validate", ["-p", "Large"], 1).validation.status, "invalid");
console.log("PASS 独立大图、像素比对、上限诊断及损坏图片");
layout("../");
assert.match(cli("publish", [], 1).error, /危险/);
console.log("PASS 共享输出、删除包、受保护目录");
if (matrix) {
  const report = {
    platform: init.platform,
    version: init.version,
    networkIsolated: init.networkIsolated,
    files,
  };
  fs.mkdirSync("reports", { recursive: true });
  json(p.join("reports", init.platform + ".json"), report);
}
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
