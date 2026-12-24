"use strict";
const fs = require("node:fs"),
  p = require("node:path");
const { home, sha, pin, platform } = require("./ensure.cjs");
const { within } = require("./project.cjs");
function state(proj, branch, opts) {
  const root = p.join(home, "state");
  const key = sha(
    JSON.stringify([proj.project, branch, platform, pin.version, opts.output ? p.resolve(opts.output) : null]),
  );
  const file = p.join(root, key + ".json");
  const lock = p.join(root, sha(proj.project) + ".lock");
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const read = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {});
  const previous = read();
  for (const x of Object.values(previous)) {
    if (
      !p.isAbsolute(x.dir) ||
      !x.files ||
      Object.keys(x.files).some(
        (rel) => !within(x.dir, p.resolve(x.dir, rel)) || rel.split(/[\\/]/).includes(".."),
      )
    )
      throw Error("快照不合法 " + file);
  }
  return {
    previous: Object.assign(Object.create(null), previous),
    file,
    acquire() {
      try {
        fs.mkdirSync(lock);
      } catch {
        throw Error("工程被锁定。确认没有其他发布进程后再检查 " + lock);
      }
      try {
        if (JSON.stringify(previous) !== JSON.stringify(read())) throw Error("工程快照已变更，请重试");
      } catch (e) {
        fs.rmdirSync(lock);
        throw e;
      }
      return () => fs.rmdirSync(lock);
    },
    save(data) {
      const temp = file + "." + process.pid;
      fs.writeFileSync(temp, JSON.stringify(data, null, 2), { flag: "wx", mode: 0o600 });
      fs.renameSync(temp, file);
    },
  };
}
module.exports = { state };
