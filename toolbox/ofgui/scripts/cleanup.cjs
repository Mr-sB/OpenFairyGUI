"use strict";
const fs = require("node:fs"),
  p = require("node:path");
const { sha } = require("./ensure.cjs");
const { norm, checkPath, within } = require("./project.cjs");
const { walk } = require("./changes.cjs");
const exists = (f) => !!fs.lstatSync(f, { throwIfNoEntry: false });
const fileHash = (f) => sha(fs.readFileSync(f));
function plan(items, selected, old, stage, removed) {
  const writes = [],
    deletes = [],
    unchanged = [],
    kept = [],
    claims = new Map(),
    staleDirs = new Set();
  const activeWrites = new Set();
  const filesByName = Object.create(null),
    toRemove = new Set();
  for (const [name, entry] of Object.entries(old)) {
    for (const rel of Object.keys(entry.files)) claims.set(norm(p.join(entry.dir, rel)), name);
  }
  const addDelete = (f) => {
    if (!exists(f) || toRemove.has(norm(f))) return;
    if (!fs.lstatSync(f).isFile()) throw Error("拒绝清理特殊文件 " + f);
    deletes.push(f);
    toRemove.add(norm(f));
  };
  for (const it of [...selected, ...removed]) {
    checkPath(it.dir);
    const prev = old[it.name],
      files = Object.create(null);
    filesByName[it.name] = files;
    if (!it.removed) {
      const from = p.join(stage, it.publishName);
      if (!fs.existsSync(from)) throw Error("未生成预期目录 " + it.name);
      walk(from, (src, rel) => {
        if (rel.endsWith(".meta")) throw Error("发布资源与 Unity 元数据冲突 " + rel);
        const dest = p.join(it.dir, rel);
        checkPath(dest);
        const owner = claims.get(norm(dest));
        if (
          !it.dedicated &&
          !owner &&
          exists(dest) &&
          !rel.startsWith(it.publishName + "_") &&
          !rel.startsWith(it.publishName + ".") &&
          fileHash(dest) !== fileHash(src)
        )
          throw Error("共享目录有未确认归属的同名文件 " + dest);
        if (owner && owner !== it.name)
          throw Error("共享目录同名文件冲突 " + dest + " (" + owner + " / " + it.name + ")");
        if (activeWrites.has(norm(dest))) throw Error("同名产物 " + dest);
        activeWrites.add(norm(dest));
        claims.set(norm(dest), it.name);
        const val = fileHash(src);
        files[rel] = val;
        if (exists(dest) && !fs.lstatSync(dest).isFile()) throw Error("输出位置不是普通文件 " + dest);
        if (exists(dest) && fileHash(dest) === val) unchanged.push(dest);
        else writes.push({ src, dest, replace: exists(dest) });
      });
      if (!Object.keys(files).length) throw Error("空发布结果 " + it.name);
    }
    const previous = prev && norm(prev.dir) === norm(it.dir) ? prev.files : {};
    // 只有模板或显式 -o 形成的独立包目录才整体清理。共享目录只清理有归属记录的文件。
    if (it.dedicated && !it.removed) {
      const active = new Set(Object.keys(files).map((rel) => norm(p.join(it.dir, rel))));
      // 第一次接管空目录或已存在对应包二进制的专用目录。拒绝仅因目录同名就清空其他资料。
      const managed =
        Object.keys(previous).length > 0 ||
        Object.keys(files).some(
          (rel) => rel.toLowerCase().startsWith(it.publishName.toLowerCase()) && exists(p.join(it.dir, rel)),
        );
      if (!managed && exists(it.dir) && fs.readdirSync(it.dir).some((n) => n !== ".DS_Store"))
        throw Error("无法确认非空目录归属，请核对路径并使用独立输出目录 " + it.dir);
      for (const rel of Object.keys(files)) {
        let parent = p.dirname(p.join(it.dir, rel));
        while (within(it.dir, parent) && norm(parent) !== norm(it.dir)) {
          active.add(norm(parent));
          parent = p.dirname(parent);
        }
      }
      walk(it.dir, (f, rel) => {
        const source = f.endsWith(".meta") ? f.slice(0, -5) : f;
        if (active.has(norm(source))) return;
        if (
          /(^|\/)(?:\.git|\.svn|\.ssh|\.codex|\.agents|node_modules|package\.xml|package\.json)(\/|$)|\.fairy$/i.test(
            rel,
          )
        )
          throw Error("输出目录疑似包含工程源文件 " + f);
        addDelete(f);
        if (f.endsWith(".meta") && exists(source) && fs.lstatSync(source).isDirectory()) staleDirs.add(source);
        for (
          let d = p.dirname(f);
          within(it.dir, d) && norm(d) !== norm(it.dir) && !active.has(norm(d));
          d = p.dirname(d)
        )
          staleDirs.add(d);
      });
    } else {
      for (const [rel, hash] of Object.entries(previous)) {
        const f = p.join(it.dir, rel);
        checkPath(f);
        if (Object.hasOwn(files, rel) || claims.get(norm(f)) !== it.name) continue;
        if (exists(f) && (!fs.lstatSync(f).isFile() || fileHash(f) !== hash)) {
          kept.push(f);
          continue;
        }
        addDelete(f);
        addDelete(f + ".meta");
      }
    }
  }
  const targets = new Set(writes.map((w) => norm(w.dest)));
  if (deletes.some((f) => targets.has(norm(f)))) throw Error("检测到清理与写入冲突");
  return { writes, deletes, kept, unchanged, filesByName, staleDirs: [...staleDirs] };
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
  for (const d of plan.staleDirs.sort((a, b) => b.length - a.length))
    try {
      fs.rmdirSync(d);
    } catch {}
}
module.exports = { plan, transaction };
