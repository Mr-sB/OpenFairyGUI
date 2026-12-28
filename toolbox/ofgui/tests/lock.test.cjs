"use strict";
// 仅测试锁协议。测试进程和子进程都把状态目录隔离到临时目录，不接触正式工程。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const p = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");

const tmp = fs.realpathSync(fs.mkdtempSync(p.join(os.tmpdir(), "ofgui-test-")));
delete process.env.OFGUI_EDITOR_JOB;
// 只替换测试模块中的缓存根目录，子进程不更改系统用户目录。
const setup = "require('./ensure.cjs').home = " + JSON.stringify(tmp) + ";";
const { sha } = require("../scripts/ensure.cjs");
require("../scripts/ensure.cjs").home = tmp;
const { acquire } = require("../scripts/lock.cjs");
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const opts = { action: "publish", dryRun: true, packages: ["A"], lockTimeout: 0 };
function fixture() {
  const base = fs.mkdtempSync(p.join(tmp, "project-"));
  const proj = { base, project: p.join(base, "Game.fairy") };
  const lock = p.join(tmp, "state", sha(proj.project) + ".lock");
  const file = p.join(lock, "owner.json");
  const owner = () => JSON.parse(fs.readFileSync(file, "utf8"));
  return { proj, lock, file, owner };
}

test("预览、正式发布和代码生成互斥，迟到的释放不能删除新持有者", () => {
  const { proj, owner, lock } = fixture();
  const unlock = acquire(proj, opts);
  const first = owner();
  assert.equal(first.pid, process.pid);
  assert.equal(first.dryRun, true);
  assert.deepEqual(first.packages, ["A"]);
  for (const action of ["publish", "codegen"])
    assert.throws(() => acquire(proj, { ...opts, action, dryRun: false }), { errorCode: "LOCK_BUSY" });
  unlock();
  const next = acquire(proj, opts);
  assert.notEqual(owner().taskId, first.taskId);
  unlock();
  assert.ok(fs.existsSync(lock));
  next();
  assert.ok(!fs.existsSync(lock));
});

test("旧锁、损坏记录和无法确认身份的活动 PID 都不回收，目录异常单独报错", () => {
  const { proj, file, lock, owner } = fixture();
  const unlock = acquire(proj, opts);
  const record = owner();
  fs.unlinkSync(file);
  assert.throws(() => acquire(proj, opts), { errorCode: "LOCK_BUSY" });
  fs.writeFileSync(file, "{");
  assert.throws(() => acquire(proj, opts), { errorCode: "LOCK_BUSY" });
  fs.writeFileSync(file, JSON.stringify({ ...record, processStart: null }));
  assert.throws(() => acquire(proj, { ...opts, lockTimeout: 1 }), { errorCode: "LOCK_TIMEOUT" });
  assert.equal(record.taskId, owner().taskId);
  unlock();
  fs.writeFileSync(lock, "");
  assert.throws(() => acquire(proj, opts), { errorCode: "LOCK_IO" });
});

test("持有者异常退出后可自动回收，存活的复用 PID 按启动时间区分", (t) => {
  const { proj, owner, file } = fixture();
  const script = setup + "require('./lock.cjs').acquire(" + JSON.stringify(proj) + "," + JSON.stringify(opts) + ");process.exit(9)";
  const r = spawnSync(process.execPath, ["-e", script], { cwd: p.join(__dirname, "../scripts") });
  assert.equal(r.status, 9);
  assert.equal(owner().pid, r.pid);
  const unlock = acquire(proj, opts);
  const first = owner();
  if (first.processStart) {
    fs.writeFileSync(file, JSON.stringify({ ...first, processStart: process.platform === "win32"
      ? "630822816000000000" : "Sat Jan  1 00:00:00 2000" }));
    const next = acquire(proj, opts);
    assert.notEqual(owner().taskId, first.taskId);
    next();
  } else t.diagnostic("本机未开放启动时间查询，仅验证死亡 PID");
  unlock();
});

for (const cancel of [true, false]) {
  test(cancel ? "编辑器取消后即使锁已释放也不执行" : "锁释放后自动继续并读取最新工程文件", async (t) => {
    const { proj, lock } = fixture();
    const unlock = acquire(proj, opts);
    const id = "a".repeat(32) + "/dry-run";
    const dir = p.join(proj.base, ".objs", "ofgui", id);
    fs.mkdirSync(dir, { recursive: true });
    const script = [
      setup,
      "const proj = " + JSON.stringify(proj),
      "try { const unlock = require('./lock.cjs').acquire(proj,{action:'publish',lockTimeout:10})",
      "const data = require('node:fs').readFileSync(proj.project,'utf8')",
      "unlock(); process.stdout.write(data) } catch(e) { process.stdout.write(e.errorCode || e.message) }",
    ].join(";\n");
    const child = spawn(process.execPath, ["-e", script], {
      cwd: p.join(__dirname, "../scripts"), env: { ...process.env, OFGUI_EDITOR_JOB: id },
    });
    t.after(() => { if (child.exitCode === null) child.kill(); });
    let output = "";
    child.stdout.on("data", (s) => output += s);
    const done = once(child, "close");
    const waiting = p.join(dir, "waiting");
    for (let i = 0; i < 200 && !fs.existsSync(waiting); i++) await delay(25);
    assert.ok(fs.existsSync(waiting));
    if (cancel) fs.renameSync(waiting, p.join(dir, "cancelled"));
    fs.writeFileSync(proj.project, proj.base);
    unlock();
    assert.equal((await done)[0], 0);
    assert.equal(output, cancel ? "LOCK_CANCELLED" : proj.base);
    assert.equal(fs.existsSync(p.join(dir, "acquired")), !cancel);
    assert.ok(!fs.existsSync(lock));
  });
}
