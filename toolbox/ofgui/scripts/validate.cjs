"use strict";
function validate(runtime, project) {
  const obj = runtime.run(["validate", project, "--json"]);
  const diagnostics = obj.result.diagnostics || [];
  return {
    status: obj.result.status,
    complete: obj.result.complete,
    errors: diagnostics.filter((x) => x.severity === "error").length,
    warnings: diagnostics.filter((x) => x.severity === "warning").length,
    diagnostics,
  };
}
module.exports = { validate };
