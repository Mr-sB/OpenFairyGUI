// 只改独立工具箱的构建输入，避免上游升级后静默丢失包范围。
const fs = require("node:fs");
function hook(b, filter, edits) {
  b.onLoad({ filter }, ({ path }) => {
    let contents = fs.readFileSync(path, "utf8");
    for (const [from, to] of edits) {
      if (contents.split(from).length !== 2) throw Error("源码定位失败 " + from);
      contents = contents.replace(from, to);
    }
    return { contents, loader: "ts" };
  });
}
module.exports = (b) => {
  // 只改便携 CLI。发布、独立图和校验共用同一像素预算，RGBA 单个画布至多 256 MiB。
  hook(b, /functions\/src\/adapters\/node\/image-limits\.ts$/, [
    ["export const MAX_IMAGE_PIXELS = 16_777_216;",
      "export const MAX_IMAGE_PIXELS = 8192 ** 2; export const SMALL_IMAGE_PIXELS = 8 * 1024 * 1024;"],
  ]);
  hook(b, /functions\/src\/atlas\/inputs\.ts$/, [
    ["import type { AtlasOptions }", 'import { imageError } from "toolbox-images"; import type { AtlasOptions }'],
    ["error instanceof Error && error.message.startsWith('publishBrowser:') ? ` ${error.message}` : '';",
      '" " + await imageError(filePath, error);'],
  ]);
  // 只有随后一定经过 Sharp 完整解码的源文件校验可延后大图像素检查。
  hook(b, /core\/src\/uam\/source-validation\.ts$/, [
    ["!probeRasterImage(bytes)", "!probeRasterImage(bytes, true)"],
  ]);
  // 保留上游 CRC、长度上限、行过滤及交错校验，使用 Node 24 原生解压逐行检查。
  const info = fs.readFileSync(process.argv[2] + "/packages/core/src/utils/image-info.ts", "utf8");
  const block = info.match(
    /const inflater = new Inflate\(\{ windowBits: 15 \}\);[\s\S]*?passIndex === passes.length;/,
  );
  if (!block) throw Error("无法定位 PNG 检查");
  hook(b, /core\/src\/utils\/image-info\.ts$/, [
    [
      "export function probeRasterImage(data: Uint8Array)",
      'import { SMALL_IMAGE_PIXELS } from "toolbox-limits"; export function probeRasterImage(data: Uint8Array, deferLarge = false)',
    ],
    [
      "return readPngInfo(data, true) ?? readJpegInfo(data, true);",
      `const info = deferLarge && probeRasterImageDimensions(data);
       const mode = info && info.width * info.height > SMALL_IMAGE_PIXELS ? 'structure' : true;
       return readPngInfo(data, mode) ?? readJpegInfo(data, mode);`,
    ],
    // structure 仍校验 JPEG 表、扫描段与结束标记，以及 PNG 全部块的 CRC 和顺序。
    ["validateImageData: boolean", "validateImageData: boolean | 'structure'"],
    ["decodePixels: boolean", "decodePixels: boolean | 'structure'"],
    ["(!validateImageData ||", "(validateImageData !== true ||"],
    ["(!decodePixels || canDecodeJpeg", "(decodePixels !== true || canDecodeJpeg"],
    [
      block[0],
      'const raw = require("node:zlib").inflateSync(compressed,{maxOutputLength:expectedLength}); if(raw.length!==expectedLength)return false; for(const pass of passes) for(let row=0;row<pass.rows;row++){ if(raw[outputOffset]>4)return false; outputOffset+=pass.rowBytes+1; } return outputOffset===expectedLength;',
    ],
  ]);
  // 仅独立图、尺寸原样、无旋转/裁切/补边时沿用源 PNG。
  const needle = "const compositeInputs: Array<{ input: Uint8Array; left: number; top: number }> = [];";
  hook(b, /functions\/src\/atlas\/packing\.ts$/, [
    // Unity 的独立图集内容是 PNG，资源表与落盘名必须使用同一扩展名，保留已有 .png.meta。
    ["if (isImageResource(resource) && !options.extractAlpha) {",
      "if (options.projectType !== ProjectType.Unity && isImageResource(resource) && !options.extractAlpha) {"],
    ["import { ProjectType,", 'import {copyOriginalPng} from "toolbox-png"; import { ProjectType,'],
    [
      needle,
      `
 const first=inputs[0],rect=page.outputRects[0];
 if(options.projectType===ProjectType.Unity && options.basePath && !options.extractAlpha &&
    atlasFileName.startsWith((pkg.getPublishName()||pkg.getName())+"_atlas_") &&
    atlasFileName.endsWith(".png") && inputs.length===1 && page.outputRects.length===1 &&
    rect.index===0 && !rect.rotated && !rect.x && !rect.y &&
    page.width===rect.width && page.height===rect.height &&
    page.width===first.originalWidth && page.height===first.originalHeight &&
    !first.rasterizedBuffer && isImageResource(first.resource)) {
    const file=trimTrailingSlashes(options.outputPath)+"/"+assertSafeOutputFileName(atlasFileName,"atlas filename");
    const source=resolveImagePath(first.resource,pkg,options.basePath);
    if(await copyOriginalPng(source,file,page.width,page.height)){
      options.onFileWritten?.(file);
      return;
    }
 }
 ` + needle,
    ],
  ]);

  hook(b, /core\/src\/io\/project-reader\.ts$/, [
    [
      "const { pkg, packageDir, resources } = parsed;",
      "const { pkg, packageDir, resources } = parsed; if (options.targets && !options.targets.has(pkg.getName())) return;",
    ],
    [
      "if (!compPath) continue;",
      "if (!compPath || (options.targets && !options.targets.has(compPath.slice(basePath.length).split(/[\\\\/]/).filter(Boolean)[1]))) continue;",
    ],
  ]);
  hook(b, /core\/src\/uam\/reference-validation\.ts$/, [
    [
      "validateUamReferences(project: UamProject)",
      "validateUamReferences(project: UamProject, targets?:Set<string>)",
    ],
    [
      "for (const [packageIndex, pkg] of project.packages.entries()) {",
      "for (const [packageIndex, pkg] of project.packages.entries()) { if(targets && !targets.has(pkg.name)) continue;",
    ],
  ]);
};
