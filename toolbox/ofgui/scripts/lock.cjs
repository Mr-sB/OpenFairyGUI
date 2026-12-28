"use strict";
const fs = require("node:fs");
const p = require("node:path");
const { randomUUID } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { home, sha } = require("./ensure.cjs");
const { checkPath } = require("./project.cjs");
const windows = process.platform === "win32";
const sleep = new Int32Array(new SharedArrayBuffer(4));

function failure(errorCode, message) {
  return Object.assign(Error(message), { errorCode });
}

// PID 可复用。启动时间只用于比对进程身份，查询被禁用时不能据此判定进程死亡。
function identity(pid) {
  const exe = windows ? p.join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe") : "/bin/ps";
  const args = windows
    ? ["-NoProfile", "-NonInteractive", "-Command", "(Get-Process -Id " + pid + ").StartTime.ToUniversalTime().Ticks"]
    : ["-p", String(pid), "-o", "lstart="];
  const r = spawnSync(exe, args, {
    encoding: "utf8", timeout: 3000, windowsHide: true, env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
  });
  return r.status === 0 ? r.stdout.trim() || null : null;
}

function stale(lock) {
  let owner;
  try {
    owner = JSON.parse(fs.readFileSync(p.join(lock, "owner.json"), "utf8"));
  } catch (e) {
    if (e.code === "ENOENT" || e instanceof SyntaxError) return null;
    throw e;
  }
  if (
    !Number.isSafeInteger(owner?.pid) || owner.pid <= 0 || owner.pid > 2147483647 ||
    typeof owner.taskId !== "string" || !/^[a-f0-9-]{36}$/.test(owner.taskId) ||
    !fs.existsSync(p.join(lock, owner.taskId))
  ) return null;
  try {
    process.kill(owner.pid, 0);
  } catch (e) {
    return e.code === "ESRCH" ? owner : null;
  }
  const format = windows ? /^\d{17,19}$/ : /^\w{3} \w{3} +\d{1,2} \d\d:\d\d:\d\d \d{4}$/;
  if (typeof owner.processStart !== "string" || !format.test(owner.processStart)) return null;
  const start = identity(owner.pid);
  return start && format.test(start) && start !== owner.processStart ? owner : null;
}

// 先原子取走本代唯一标记。只有成功者可删除 owner 和空目录，迟到的回收者不能删除下一代锁。
function release(lock, id) {
  try {
    fs.unlinkSync(p.join(lock, id));
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
  fs.unlinkSync(p.join(lock, "owner.json"));
  fs.rmdirSync(lock);
  return true;
}

function claim(lock, owner, gate) {
  try {
    fs.mkdirSync(lock, { mode: 0o700 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    const dead = stale(lock);
    if (!dead || !release(lock, dead.taskId)) return null;
    return claim(lock, owner, gate);
  }
  let fd;
  try {
    fs.writeFileSync(p.join(lock, "owner.json"), JSON.stringify(owner), { flag: "wx", mode: 0o600 });
    fs.writeFileSync(p.join(lock, owner.taskId), "", { flag: "wx" });
    // Windows 原生回退即使没有 Node 也能用 FileShare.None 互斥。句柄必须覆盖整个发布事务。
    if (gate) fd = fs.openSync(gate, "a+");
  } catch (e) {
    fs.rmSync(p.join(lock, owner.taskId), { force: true });
    fs.rmSync(p.join(lock, "owner.json"), { force: true });
    fs.rmdirSync(lock);
    if (gate && e.path === gate && e.code === "EBUSY") return null;
    throw e;
  }
  return () => {
    try {
      try {
        release(lock, owner.taskId);
      } finally {
        if (fd !== undefined) fs.closeSync(fd);
        fd = undefined;
      }
    } catch (e) {
      throw failure("LOCK_RELEASE", e.message);
    }
  };
}

function acquire(proj, opts) {
  const lock = p.join(home, "state", sha(proj.project) + ".lock");
  const root = p.join(proj.base, ".objs", "ofgui");
  const id = process.env.OFGUI_EDITOR_JOB;
  const gate = windows && p.join(root, p.basename(proj.project) + ".gate");
  const started = performance.now();
  const owner = {
    pid: process.pid, taskId: randomUUID(), command: opts.action, packages: opts.packages || [],
    dryRun: !!opts.dryRun, startedAt: new Date().toISOString(), processStart: identity(process.pid),
  };
  try {
    fs.mkdirSync(p.dirname(lock), { recursive: true, mode: 0o700 });
    if (gate) {
      checkPath(gate);
      fs.mkdirSync(root, { recursive: true });
    }
    if (id && !/^[a-f0-9]{32}(\/dry-run)?$/i.test(id)) throw Error("无效的编辑器任务编号");
    const job = id && p.join(root, id);
    if (job) checkPath(job);
    let waiting = false;
    for (;;) {
      if (job && fs.existsSync(p.join(job, "cancelled"))) throw failure("LOCK_CANCELLED", "已取消等待发布");
      const unlock = claim(lock, owner, gate);
      if (unlock) {
        if (job && waiting) {
          // 编辑器取消与继续发布竞争同一个文件。取消成功后即使刚拿到锁也不能写入。
          try {
            fs.renameSync(p.join(job, "waiting"), p.join(job, "acquired"));
          } catch (e) {
            unlock();
            if (fs.existsSync(p.join(job, "cancelled"))) throw failure("LOCK_CANCELLED", "已取消等待发布");
            throw e;
          }
        }
        return unlock;
      }
      if (!opts.lockTimeout) throw failure("LOCK_BUSY", "已有发布任务正在执行，请稍候。\n工程锁 " + lock);
      const elapsed = performance.now() - started;
      const remaining = opts.lockTimeout * 1000 - elapsed;
      if (remaining <= 0)
        throw failure("LOCK_TIMEOUT", "等待发布锁超时（" + opts.lockTimeout + " 秒）。\n请检查 " + lock);
      if (job && !waiting) fs.writeFileSync(p.join(job, "waiting"), "", { flag: "wx" });
      if (!job) console.error("已有发布任务正在执行，请稍候… 已等待 " + Math.floor(elapsed / 1000) + " 秒，Ctrl+C 取消");
      waiting = true;
      Atomics.wait(sleep, 0, 0, Math.min(1000, remaining));
    }
  } catch (e) {
    if (e.errorCode) throw e;
    throw failure("LOCK_IO", "无法操作发布锁 " + e.message);
  }
}
module.exports = { acquire };
