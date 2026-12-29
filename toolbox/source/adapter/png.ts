import { createHash } from "node:crypto";
import { MAX_IMAGE_PIXELS, SMALL_IMAGE_PIXELS } from "toolbox-limits";
import { readFile, writeFile, stat } from "node:fs/promises";
import { crc32 } from "node:zlib";

// 只对完整静态 PNG 做优化。颜色、方向和透明度语义不能仅靠外观判断。
async function inspect(file: string) {
  if ((await stat(file)).size > 128 * 1024 * 1024) return;
  const bytes = await readFile(file);
  if (
    bytes.length < 45 ||
    bytes.readBigUInt64BE() !== 0x89504e470d0a1a0an ||
    bytes.toString("latin1", 12, 16) !== "IHDR"
  )
    return;
  const width = bytes.readUInt32BE(16),
    height = bytes.readUInt32BE(20);
  if (width * height > MAX_IMAGE_PIXELS || bytes[24] > 8) return;
  const metadata: Buffer[] = [];
  for (let i = 8; i + 12 <= bytes.length; ) {
    const end = i + 8 + bytes.readUInt32BE(i);
    if (end + 4 > bytes.length || crc32(bytes.subarray(i + 4, end)) !== bytes.readUInt32BE(end)) return;
    const type = bytes.toString("latin1", i + 4, i + 8);
    if (type === "acTL" || type === "fdAT" || type === "fcTL") return;
    if (type === "IEND")
      return end + 4 === bytes.length && end === i + 8
        ? { width, height, bytes, meta: Buffer.concat(metadata) }
        : undefined;
    if (!["IDAT", "IHDR", "PLTE", "tRNS", "tIME", "tEXt", "iTXt", "zTXt", "pHYs"].includes(type))
      metadata.push(bytes.subarray(i, end + 4));
    i = end + 4;
  }
}
async function rgba(bytes: Buffer) {
  const sharp = (await import("sharp")).default;
  return sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS, ignoreIcc: true, failOn: "warning" })
    .ensureAlpha()
    .raw()
    .toBuffer();
}
export async function copyOriginalPng(source: string, file: string, width: number, height: number) {
  const png = await inspect(source);
  if (!png || png.width !== width || png.height !== height) return false;
  await rgba(png.bytes);
  await writeFile(file, png.bytes);
  return true;
}
export async function comparePng(src: string, dest: string) {
  try {
    const a = await inspect(src),
      b = await inspect(dest);
    if (!a || !b || a.width !== b.width || a.height !== b.height || !a.meta.equals(b.meta)) return false;
    // 两张大图可各占 256 MiB。先算第一张的像素摘要，再解码第二张。
    if (a.width * a.height > SMALL_IMAGE_PIXELS) {
      const digest = async (bytes: Buffer) => createHash("sha256").update(await rgba(bytes)).digest();
      return (await digest(a.bytes)).equals(await digest(b.bytes));
    }
    return (await rgba(a.bytes)).equals(await rgba(b.bytes));
  } catch {
    return false;
  }
}
