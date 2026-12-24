"use strict";
// 在独立目录测试。需要先配置 OFGUI_ARCHIVE，或允许自动下载。
const fs = require("node:fs"),
  p = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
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
function cli(action, args = [], expected = 0, extra = {}) {
  const proc = spawnSync(process.execPath, [entry, action, dir, ...args, "--json"], {
    cwd: dir,
    env: { ...env, ...extra },
    encoding: "utf8",
  });
  let result;
  try {
    result = JSON.parse(proc.stdout);
  } catch {
    throw Error(proc.stderr + " " + proc.stdout);
  }
  assert.equal(proc.status, expected, JSON.stringify(result).slice(-700) + " " + proc.stderr.slice(-230));
  return result;
}
console.log(dir);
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
const git = (...args) =>
  require("node:child_process").execFileSync("git", args, { cwd: dir, env, encoding: "utf8" });
git("init", "-q");
git("symbolic-ref", "HEAD", "refs/heads/smoke");
const init = cli("init");
assert.equal(cli("inspect").result.packages.length, 2);
assert.equal(cli("publish", ["--dry-run"]).changes.added.length, 2);
assert(!fs.existsSync(out));
const kept = [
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
const stale = ["Common_atlasManual.PNG", "Common_atlas20.jpg", "Common_snd.MP3", "Common_x.ogg", "Common_8.wav"];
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
assert.equal(first.git.branch, "refs/heads/smoke");
assert(first.git.changes.some((x) => x.includes("Common")));
git("symbolic-ref", "HEAD", "refs/heads/second");
assert.equal(cli("publish", ["--dry-run"]).packages.length, 2);
git("symbolic-ref", "HEAD", "refs/heads/smoke");
assert(!fs.existsSync(record));
const skipped = cli("publish");
assert(skipped.skipped && skipped.validation.status === "skipped" && skipped.timings.validateMs === 0);
write(xml("Common"), '<component size="12,12"><displayList/></component>');
assert.deepEqual(cli("publish", ["--changed"]).packages.sort(), ["Common", "Login"]);
const common = fs.readdirSync(p.join(out, "Common")).find((f) => f.endsWith(".bytes"));
const bin = p.join(out, "Common", common);
const meta = bin + ".meta",
  other = p.join(out, "Common", "unused.png");
write(meta, "guid: orig");
write(other, "old");
write(other + ".meta", "guid: stale");
write(p.join(out, "Common.meta"), "guid: folder");
write(bin, "corrupt");
assert.deepEqual(cli("publish").packages, ["Common"]);
assert(fs.existsSync(other) && fs.existsSync(other + ".meta"));
assert.equal(fs.readFileSync(meta, "utf8"), "guid: orig");
assert.equal(fs.readFileSync(p.join(out, "Common.meta"), "utf8"), "guid: folder");
fs.unlinkSync(bin);
assert.deepEqual(cli("publish").packages, ["Common"]);
console.log("PASS 首次全量、预览、跨包增量、缺失与损坏、清理与 GUID");
assert.match(cli("codegen", [], 1).error, /授权/);
const authorize = () => cli("trust", ["--plugin", "Example", "--approve", cli("trust").plugins[0].digest]);
const approve = authorize();
const flags = init.networkIsolated ? [] : ["--allow-unsandboxed"];
if (flags.length) assert.match(cli("codegen", [], 1).error, /沙箱/);
assert.match(cli("codegen", flags, 1, { CI: "true" }).error, /授权/);
const white = p.join(dir, "allowlist.json");
json(white, { Example: approve.plugins[0].digest });
cli("codegen", ["-p", "Login", ...flags], 0, { CI: "true", OFGUI_ALLOWLIST: white });
assert.equal(fs.readFileSync(record, "utf8"), "Login\n");
cli("publish", ["-p", "Common", "--codegen", ...flags]);
assert.equal(fs.readFileSync(record, "utf8"), "Login\nCommon\n");
write(plugin, 'function onPublish(h) error("test failure") end');
assert.match(cli("codegen", flags, 1).error, /已变更/);
authorize();
const prior = fs.readFileSync(bin);
write(xml("Common"), '<component size="77,77"><displayList/></component>');
assert.match(cli("publish", ["-p", "Common", "--codegen", ...flags], 1).error, /插件执行失败/);
assert(prior.equals(fs.readFileSync(bin)));
console.log("PASS 信任、CI 白名单、回调、显式参数优先、哈希变化与回滚");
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
assert.deepEqual(cli("publish").removed, ["Login"]);
assert(
  fs.existsSync(p.join(shared, retained)) &&
    fs.existsSync(p.join(shared, "Login_atlas8.png")) &&
    !fs.existsSync(p.join(shared, "Common_atlas9.png")),
);
layout("../");
assert.match(cli("publish", [], 1).error, /危险/);
console.log("PASS 共享输出、删除包、受保护目录");
fs.rmSync(dir, { recursive: true, force: true });
