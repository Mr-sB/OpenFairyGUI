"use strict";
const fs = require("node:fs"),
  p = require("node:path");
const { sha } = require("./ensure.cjs");
const { norm, checkPath } = require("./project.cjs");
const { walk } = require("./changes.cjs");
const exists = (f) => !!fs.lstatSync(f, { throwIfNoEntry: false });
const fileHash = (f) => sha(fs.readFileSync(f));
// 6.05 的默认 Unity 发布规则。仅检查包输出目录顶层，不递归，也不从历史快照推导删除范围。
function matches(name, prefix) {
  return (
    (name.startsWith(prefix + "_atlas") && /\.(png|jpg)$/i.test(name)) ||
    (name.startsWith(prefix + "_") && /\.(wav|mp3|ogg)$/i.test(name))
  );
}
function plan(items, selected, old, stage, runtime) {
  const writes = [],
    deletes = [],
    unchanged = [],
    kept = [],
    claims = new Map(),
    png = [];
  const activeWrites = new Set(),
    observed = new Map();
  const filesByName = Object.create(null),
    toRemove = new Set();
  for (const [name, entry] of Object.entries(old)) {
    for (const rel of Object.keys(entry.files)) claims.set(norm(p.join(entry.dir, rel)), name);
  }
  const addDelete = (f) => {
    if (!exists(f) || toRemove.has(norm(f))) return;
    if (!fs.lstatSync(f).isFile()) throw Error("拒绝清理特殊文件 " + f);
    observed.set(f, fileHash(f));
    deletes.push(f);
    toRemove.add(norm(f));
  };
  for (const it of selected) {
    checkPath(it.dir);
    const files = Object.create(null);
    filesByName[it.name] = files;
    {
      const from = p.join(stage, it.publishName);
      if (!fs.existsSync(from)) throw Error("未生成预期目录 " + it.name);
      walk(from, (src, rel) => {
        const dest = p.join(it.dir, rel);
        checkPath(dest);
        if (/\.meta$/i.test(rel)) throw Error("发布资源与 Unity 元数据冲突 " + rel);
        if (exists(dest) && !fs.lstatSync(dest).isFile()) throw Error("输出位置不是普通文件 " + dest);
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
        const prior = exists(dest) ? fileHash(dest) : null;
        observed.set(dest, prior);
        if (
          prior &&
          prior !== val &&
          (/\.(?:asset|mat|prefab|unity|controller|anim|cs)$/i.test(dest) ||
            (owner === it.name &&
              old[it.name]?.files[rel] &&
              old[it.name].files[rel] !== prior &&
              old[it.name].files[rel] !== val))
        )
          throw Error("同名资源受保护或已被外部修改，请核对 " + dest);
        if (prior === val) unchanged.push(dest);
        else if (prior && /\.png$/i.test(rel)) png.push({ src, dest, prior, files, rel });
        else writes.push({ src, dest, replace: prior !== null });
      });
      if (!Object.keys(files).length) throw Error("空发布结果 " + it.name);
    }
  }
  if (png.length) {
    const same = runtime.run(
      ["compare-png", "--json"],
      false,
      JSON.stringify(png.map((w) => [w.src, w.dest])),
    ).result;
    if (!Array.isArray(same) || same.length !== png.length) throw Error("PNG 比较结果不完整");
    png.forEach(({ src, dest, files, rel, prior }, i) => {
      if (same[i] === true) {
        files[rel] = prior;
        unchanged.push(dest);
      } else writes.push({ src, dest, replace: true });
    });
  }
  for (const it of selected) {
    if (!exists(it.dir)) continue;
    const peers = items.filter((o) => o.name !== it.name && norm(o.dir) === norm(it.dir));
    for (const entry of fs.readdirSync(it.dir, { withFileTypes: true })) {
      if (!entry.isFile() || !matches(entry.name, it.publishName)) continue;
      const f = p.join(it.dir, entry.name);
      if (activeWrites.has(norm(f))) continue;
      const owner = claims.get(norm(f));
      if (
        (owner && owner !== it.name) ||
        peers.some(
          (o) => entry.name.startsWith(o.publishName + "_") && o.publishName.length > it.publishName.length,
        )
      ) {
        kept.push(f);
        continue;
      }
      addDelete(f);
      addDelete(f + ".meta");
    }
  }
  const targets = new Set(writes.map((w) => norm(w.dest)));
  if (deletes.some((f) => targets.has(norm(f)))) throw Error("检测到清理与写入冲突");
  return { writes, deletes, kept, unchanged, filesByName, observed };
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
        throw Error("发布期间目标文件发生变化，请重新预览 " + f);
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
