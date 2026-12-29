import { decodeImages } from "./images";
import path from "node:path";
import { NodeIO } from "@openfairygui/core/node";
import {
  createProjectValidationReport,
  liftDocumentToUamProject,
  validateUamProject,
  validateUamReferences,
  validateUamSourceBytes,
  type UamProject,
  type ProjectDiagnostic,
} from "@openfairygui/core";

// 使用同次读取的模型定位，不能假定 package.xml 的行号或资源顺序与 UAM 相同。
function locate(project: UamProject, d: ProjectDiagnostic) {
  const index = /^packages\[(\d+)\](?:\.resources\[(\d+)\])?/.exec(d.path);
  const folder = d.sourcePath?.replaceAll("\\", "/").match(/\/assets(?:_[^/]+)?\/([^/]+)\//)?.[1];
  const pkg = index
    ? project.packages[Number(index[1])]
    : project.packages.find((p) => (d.packageId ? p.id === d.packageId : p.name === folder));
  if (!pkg) return d;
  const r = index?.[2] ? pkg.resources[Number(index[2])] : pkg.resources.find((r) => r.id === d.resourceId);
  const sourcePath =
    d.sourcePath ||
    (r &&
      path.posix.join(
        r.path || "/",
        r.fileName || r.file || (r.kind === "component" && !r.name.endsWith(".xml") ? r.name + ".xml" : r.name),
      ));
  return { ...d, packageName: pkg.name, packageId: pkg.id, resourceId: r?.id ?? d.resourceId, sourcePath };
}

export async function checkProject(fairy: string, csv?: string) {
  const targets = csv ? new Set(csv.split(",")) : undefined;
  const read = await new NodeIO().readProjectDetailed(fairy, { hydrateResourceBytes: true, targets });
  if (!read.document) throw Error(read.diagnostics[0]?.message || "无法读取工程");
  const project = liftDocumentToUamProject(read.document);
  const names = project.packages.map((p) => p.name);
  for (const name of targets || []) if (!names.includes(name)) throw Error("没有包 " + name);
  // 保留包索引与跨包引用表。只对目标包读取组件、校验资源结构和解码图片。
  const selected = targets
    ? {
        ...project,
        packages: project.packages.map((pkg) => (targets.has(pkg.name) ? pkg : { ...pkg, resources: [] })),
      }
    : project;
  const source = validateUamSourceBytes(selected);
  const diagnostics = [
    ...read.diagnostics,
    ...validateUamProject(selected),
    ...validateUamReferences(project, targets),
    ...source.diagnostics,
  ];
  const invalid = new Set(diagnostics.filter((d) => d.code === "corrupt_source").map((d) => d.path));
  const images = selected.packages.flatMap((pkg, i) =>
    pkg.resources.flatMap((r, j) => {
      const key = "packages[" + i + "].resources[" + j + "]";
      return r.kind === "image" && r.sourceBytes instanceof Uint8Array && !invalid.has(key) ? [{ bytes: r.sourceBytes, key }] : [];
    }),
  );
  const decoded = new Set<string>();
  await decodeImages(images, (key, detail) => {
    if (detail === undefined) decoded.add(key);
    else diagnostics.push({
      severity: "error",
      code: "corrupt_source",
      path: key,
      message: "图片解码失败 " + detail,
    });
  });
  const result = diagnostics
    .filter((d) => d.code !== "decode_capability_unavailable" || !decoded.has(d.path))
    .map((d) => locate(project, d));
  const report = createProjectValidationReport(
    result,
    read.complete && source.complete && !result.some((d) => d.code === "decode_capability_unavailable"),
  );
  return {
    ...report,
    scope: targets ? "packages" : "project",
    packages: targets ? [...targets] : names,
    projectPackageCount: names.length,
  };
}
