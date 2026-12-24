"use strict";
const fs = require("node:fs"),
  p = require("node:path"),
  os = require("node:os"),
  crypto = require("node:crypto");
const { execFileSync, spawnSync } = require("node:child_process");
const pin = require("../version.json"),
  platform = process.platform + "-" + process.arch;
const home = p.join(os.homedir(), ".local", "share", "ofgui");
const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
function check(dir, info) {
  const list = fs.readFileSync(p.join(dir, "SHA256SUMS"));
  if (sha(list) !== info.manifest) throw Error("运行组件清单不匹配 " + dir);
  const expected = new Set(["SHA256SUMS"]);
  for (const line of list.toString().trimEnd().split("\n")) {
    const file = line.slice(66);
    if (p.isAbsolute(file) || file.split(/[\\/]/).includes("..")) throw Error("清单路径无效");
    expected.add(file);
  }
  function visit(d, rel = "") {
    for (const item of fs.readdirSync(d, { withFileTypes: true })) {
      const f = p.join(d, item.name),
        key = rel + item.name;
      if (item.isDirectory()) visit(f, key + "/");
      else if (!item.isFile() || !expected.has(key)) throw Error("组件目录含未知文件 " + f);
    }
  }
  visit(dir);
  for (const line of list.toString().trimEnd().split("\n")) {
    const file = p.join(dir, line.slice(66));
    if (sha(fs.readFileSync(file)) !== line.slice(0, 64)) throw Error("校验失败 " + file);
  }
}
function ensure(version = pin.version) {
  if (!process.versions.node.startsWith("24.")) throw Error("请使用 bootstrap 脚本准备 Node.js 24");
  const info = pin.platforms[platform];
  if (!info || (platform === "linux-x64" && !process.report.getReport().header.glibcVersionRuntime))
    throw Error("仅支持 macOS arm64、Windows x64 和 Linux glibc x64");
  if (version !== pin.version || !/^[0-9]+\.[0-9]+\.[0-9]+-[\w.-]+$/.test(version))
    throw Error("版本与技能锁定清单不一致，请使用配套版本的 ofgui 技能");
  const base = p.join(home, "cli", platform),
    target = p.join(base, version);
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(target)) {
    const tmp = fs.mkdtempSync(p.join(base, ".install-"));
    try {
      const bundle = p.join(tmp, "cli.tgz"),
        stage = p.join(tmp, "tool");
      const from =
        process.env.OFGUI_ARCHIVE ||
        [p.join(home, "packages", info.file), p.resolve(__dirname, "../..", info.file)].find((f) =>
          fs.existsSync(f),
        );
      if (from) fs.copyFileSync(p.resolve(from), bundle);
      else {
        const url = "https://github.com/" + pin.repository + "/releases/download/" + pin.tag + "/" + info.file;
        console.error("下载 " + url);
        execFileSync(
          process.platform === "win32" ? p.join(process.env.SystemRoot, "System32", "curl.exe") : "/usr/bin/curl",
          [
            "-q",
            "-fsSL",
            "--proto",
            "=https",
            "--proto-redir",
            "=https",
            "--max-time",
            "240",
            "--retry",
            "2",
            "-o",
            bundle,
            url,
          ],
          { stdio: ["ignore", 2, 2] },
        );
      }
      if (sha(fs.readFileSync(bundle)) !== info.sha256) throw Error("运行包 SHA-256 不一致");
      fs.mkdirSync(stage);
      execFileSync(
        process.platform === "win32" ? p.join(process.env.SystemRoot, "System32", "tar.exe") : "/usr/bin/tar",
        ["-xzf", bundle, "-C", stage],
        { cwd: tmp },
      );
      check(stage, info);
      try {
        fs.renameSync(stage, target);
      } catch (e) {
        if (!fs.existsSync(target)) throw e;
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  check(target, info);
  return p.join(target, "cli.mjs");
}
function runner(entry, options) {
  const win = process.platform === "win32";
  const env = win
    ? {
        SystemRoot: process.env.SystemRoot,
        ComSpec: p.join(process.env.SystemRoot, "System32", "cmd.exe"),
        PATH: p.join(process.env.SystemRoot, "System32"),
        TEMP: os.tmpdir(),
        TMP: os.tmpdir(),
      }
    : {
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        LC_ALL: process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8",
        TMPDIR: os.tmpdir(),
      };
  const policy =
    process.platform === "darwin"
      ? ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)(deny network*)"]
      : process.platform === "linux"
        ? ["/usr/bin/unshare", "--user", "--map-current-user", "--net", "--"]
        : [];
  const isolated =
    !!policy.length &&
    spawnSync(policy[0], [...policy.slice(1), process.execPath, "-e", "process.exit(0)"], { env, timeout: 8000 })
      .status === 0;
  if (!isolated) {
    if (options.strict || process.env.OFGUI_STRICT === "1") throw Error("强制断网沙箱不可用");
    console.error("警告：当前系统未启用断网沙箱。插件默认禁用，内置命令仍可用。");
  }
  function run(args, raw = false, input) {
    const cmd = [...(isolated ? policy : []), process.execPath, "--no-global-search-paths", entry, ...args];
    const r = spawnSync(cmd[0], cmd.slice(1), {
      env,
      input,
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
      windowsHide: true,
    });
    if (r.error) throw r.error;
    if (raw) {
      if (r.stdout) process.stderr.write(r.stdout);
      if (r.stderr) process.stderr.write(r.stderr);
      if (r.status !== 0) throw Error("插件执行失败，检查上方日志及插件写入的文件");
      return;
    }
    let obj;
    try {
      obj = JSON.parse(r.stdout);
    } catch {
      throw Error("CLI 未返回有效 JSON " + String(r.stderr || r.signal).slice(-1600));
    }
    if ((!obj.success || r.status !== 0) && !(args[0] === "validate" && obj.result?.diagnostics))
      throw Error(obj.error?.message || "CLI 执行失败");
    return obj;
  }
  return { run, isolated };
}
module.exports = { home, pin, ensure, runner, sha, platform };
if (require.main === module) console.log(ensure());
