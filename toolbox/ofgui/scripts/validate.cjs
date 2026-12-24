"use strict";
function validate(runtime, project, names) {
  const obj = runtime.run(["validate", project, ...(names ? ["-p", names.join(",")] : []), "--json"]);
  const diagnostics = obj.result.diagnostics || [];
  const { scope, packages, projectPackageCount } = obj.result;
  const byPackage = Object.create(null),
    global = { errors: 0, warnings: 0 };
  for (const name of packages) byPackage[name] = { errors: 0, warnings: 0 };
  for (const d of diagnostics) {
    const group = d.packageName ? (byPackage[d.packageName] ??= { errors: 0, warnings: 0 }) : global;
    if (d.severity === "error") group.errors++;
    if (d.severity === "warning") group.warnings++;
  }
  return {
    scope,
    packages,
    projectPackageCount,
    byPackage,
    global,
    status: obj.result.status,
    complete: obj.result.complete,
    errors: diagnostics.filter((x) => x.severity === "error").length,
    warnings: diagnostics.filter((x) => x.severity === "warning").length,
    diagnostics,
  };
}
module.exports = { validate };
