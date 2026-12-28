"use strict";
const fs = require("node:fs"),
  p = require("node:path");
const { sha } = require("./ensure.cjs");
const { norm, checkPath } = require("./project.cjs");
const { walk } = require("./changes.cjs");
const exists = (f) => !!fs.lstatSync(f, { throwIfNoEntry: false });
const fileHash = (f) => sha(fs.readFileSync(f));
// Spine 可能保留 Sample_atlasFx 这样的原名。仅清理完整匹配分页或资源 ID 格式的文件。
function matches(name, prefix) {
  if (!name.startsWith(prefix + "_")) return false;
  const dot = name.lastIndexOf(".");
  if (dot <= prefix.length + 1) return false;
  const stem = name.slice(prefix.length + 1, dot);
  const ext = name.slice(dot + 1).toLowerCase();
  if (ext === "png" || ext === "jpg") return /^atlas(?:[0-9]+(?:_[0-9]+)?|_[a-zA-Z0-9]+)$/.test(stem);
  return (ext === "wav" || ext === "mp3" || ext === "ogg") && /^[a-zA-Z0-9]+$/.test(stem);
}
// 仅清理时按最长发布名区分共享目录里的包。
function cleanupOwner(packages, rel) {
  const name = rel.normalize("NFC").toLowerCase();
  let owner;
  for (const item of packages) {
    const prefix = item.publishName.normalize("NFC").toLowerCase();
    if (!name.startsWith(prefix + "_") && !name.startsWith(prefix + ".")) continue;
    if (!owner || item.publishName.length > owner.publishName.length) owner = item;
  }
  return owner;
}

// 保护失败后禁止 Windows 原生回退再次写入相同目标。
function conflict(message) {
  throw Object.assign(Error(message), { errorCode: "EDITOR_OUTPUT_CONFLICT" });
}

function plan(items, selected, stage, runtime) {
  const writes = [],
    deletes = [],
    unchanged = [],
    kept = new Set(),
    png = [];
  const activeWrites = new Map(),
    observed = new Map();
  const toRemove = new Set();
  const addDelete = (f) => {
    if (!exists(f) || toRemove.has(norm(f))) return;
    if (!fs.lstatSync(f).isFile()) throw Error("拒绝清理特殊文件 " + f);
    observed.set(f, fileHash(f));
    deletes.push(f);
    toRemove.add(norm(f));
  };
  for (const it of selected) {
    checkPath(it.dir);
    const count = activeWrites.size;
    const from = p.join(stage, it.publishName);
    if (!fs.existsSync(from)) throw Error("未生成预期目录 " + it.name);
    walk(from, (src, rel) => {
      const dest = p.join(it.dir, rel);
      checkPath(dest);
      if (/\.meta$/i.test(rel)) throw Error("发布资源与 Unity 元数据冲突 " + rel);
      if (exists(dest) && !fs.lstatSync(dest).isFile()) throw Error("输出位置不是普通文件 " + dest);
      const key = norm(dest);
      // 只按本轮产物的实际路径判重。单包和全量发布都直接覆盖已有资源。
      const writer = activeWrites.get(key);
      if (writer === it) conflict("同名产物 " + dest);
      if (writer) conflict("共享目录同名文件冲突 " + dest + " (" + writer.name + " / " + it.name + ")");
      activeWrites.set(key, it);
      const val = fileHash(src);
      const prior = exists(dest) ? fileHash(dest) : null;
      observed.set(dest, prior);
      if (prior === val) unchanged.push(dest);
      else if (prior && /\.png$/i.test(rel)) png.push({ src, dest });
      else writes.push({ src, dest, replace: prior !== null });
    });
    if (activeWrites.size === count) throw Error("空发布结果 " + it.name);
  }
  if (png.length) {
    const same = runtime.run(
      ["compare-png", "--json"],
      false,
      JSON.stringify(png.map((w) => [w.src, w.dest])),
    ).result;
    if (!Array.isArray(same) || same.length !== png.length) throw Error("PNG 比较结果不完整");
    png.forEach(({ src, dest }, i) => {
      if (same[i] === true) unchanged.push(dest);
      else writes.push({ src, dest, replace: true });
    });
  }
  // 本轮仍在使用的资源（包括等价 PNG）及其 .meta 不参与清理。
  const groups = Map.groupBy(items, (item) => norm(item.dir));
  for (const it of selected) {
    if (!exists(it.dir)) continue;
    const group = groups.get(norm(it.dir));
    for (const entry of fs.readdirSync(it.dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.startsWith(it.publishName + "_")) continue;
      const f = p.join(it.dir, entry.name);
      if (activeWrites.has(norm(f))) continue;
      if (!matches(entry.name, it.publishName)) {
        // 近似命名只列入保留清单，不删除原文件或它的 Unity 元数据。
        if ((entry.name.startsWith(it.publishName + "_atlas") && /\.(png|jpg)$/i.test(entry.name)) ||
            /\.(wav|mp3|ogg)$/i.test(entry.name)) kept.add(f);
        continue;
      }
      if (group.length > 1 && cleanupOwner(group, entry.name) !== it) {
        kept.add(f);
        continue;
      }
      addDelete(f);
      addDelete(f + ".meta");
    }
  }
  // 短前缀包跳过的文件，可能由同批次的长前缀包清理。
  for (const f of deletes) kept.delete(f);
  return { writes, deletes, kept: [...kept], unchanged, observed };
}
function transaction(plan, finish) {
  const backups = new Map(),
    saved = [],
    installed = [],
    created = [];
  function directory(d) {
    if (exists(d)) return;
    directory(p.dirname(d));
    fs.mkdirSync(d);
    created.push(d);
  }
  function backup(file) {
    checkPath(file);
    const parent = p.dirname(file);
    if (!backups.has(parent)) backups.set(parent, fs.mkdtempSync(p.join(parent, ".ofgui-backup-")));
    const dest = p.join(backups.get(parent), String(saved.length));
    fs.renameSync(file, dest);
    saved.push([dest, file]);
  }
  let retain = false;
  try {
    for (const [f, h] of plan.observed) {
      checkPath(f);
      if (h === null ? exists(f) : !fs.lstatSync(f, { throwIfNoEntry: false })?.isFile() || fileHash(f) !== h)
        conflict("发布期间目标文件发生变化，请重新预览 " + f);
    }
    for (const f of plan.deletes) backup(f);
    for (const { src, dest, replace } of plan.writes) {
      checkPath(dest);
      directory(p.dirname(dest));
      if (replace) backup(dest);
      fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
      installed.push(dest);
      if (fileHash(dest) !== fileHash(src)) throw Error("复制后校验失败 " + dest);
    }
    finish();
  } catch (err) {
    try {
      for (const f of installed.reverse()) if (exists(f)) fs.unlinkSync(f);
      for (const [savedFile, file] of saved.reverse()) fs.renameSync(savedFile, file);
    } catch (e) {
      retain = true;
      throw Error(err.message + "；回滚失败，保留备份 " + [...backups.values()].join(", ") + ": " + e.message);
    }
    throw err;
  } finally {
    if (!retain)
      for (const path of backups.values())
        try {
          fs.rmSync(path, { recursive: true, force: true });
        } catch {
          console.error("请检查残留备份 " + path);
        }
    for (const d of created.reverse())
      try {
        fs.rmdirSync(d);
      } catch {}
  }
}
module.exports = { plan, transaction, matches };
