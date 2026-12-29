import { MAX_IMAGE_PIXELS, SMALL_IMAGE_PIXELS } from "toolbox-limits";
import { probeRasterImageDimensions } from "toolbox-image-info";

// 仅在 Sharp 已拒绝输入时重读文件头。不得在这个管线上请求像素。
export async function imageError(input: string | Uint8Array, error: unknown) {
  const detail = error instanceof Error ? error.message : String(error);
  if (!detail.includes("Input image exceeds pixel limit")) return detail;
  try {
    const sharp = (await import("sharp")).default;
    const { width, height } = await sharp(input, { limitInputPixels: false }).metadata();
    return `${detail}: ${width}x${height} (${width * height} pixels), maximum ${MAX_IMAGE_PIXELS} pixels`;
  } catch {
    return `${detail} (maximum ${MAX_IMAGE_PIXELS} pixels)`;
  }
}

// 小图保留并发。未知格式和大图单独排队，避免多个大缓冲区同时存活。
export async function decodeImages(
  images: { bytes: Uint8Array; key: string }[],
  report: (key: string, error?: string) => void,
) {
  if (!images.length) return;
  const sharp = (await import("sharp")).default;
  const small: typeof images = [], large: typeof images = [];
  for (const image of images) {
    const info = probeRasterImageDimensions(image.bytes);
    if (info && info.width * info.height <= SMALL_IMAGE_PIXELS) small.push(image);
    else large.push(image);
  }
  async function decode({ bytes, key }: (typeof images)[number], limit: number) {
    try {
      await sharp(bytes, {
        limitInputPixels: limit,
        failOn: limit === SMALL_IMAGE_PIXELS ? "error" : "warning",
      }).raw().toBuffer();
      report(key);
    } catch (error) {
      report(key, await imageError(bytes, error));
    }
  }
  let next = 0;
  async function worker() {
    while (next < small.length) await decode(small[next++], SMALL_IMAGE_PIXELS);
  }
  await Promise.all([worker(), worker(), worker()]);
  for (const image of large) await decode(image, MAX_IMAGE_PIXELS);
}
