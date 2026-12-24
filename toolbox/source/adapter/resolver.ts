import path from "node:path";
import fs from "node:fs/promises";
export async function resolveFairyPath(input: string) {
  const p = path.resolve(input);
  const stat = await fs.stat(p);
  if (stat.isFile() && p.endsWith(".fairy")) return p;
  if (!stat.isDirectory()) throw Error("请指定 .fairy 文件或工程目录");
  const choices = (await fs.readdir(p, { withFileTypes: true })).filter(
    (x) => x.isFile() && x.name.endsWith(".fairy"),
  );
  if (choices.length !== 1) throw Error("目录内需恰好包含一个 .fairy 文件，请直接指定文件路径");
  return path.join(p, choices[0].name);
}
