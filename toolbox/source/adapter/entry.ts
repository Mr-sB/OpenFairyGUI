import { Command, CommanderError } from "commander";
import { configureJson, parsedCommand, printJsonError, wantsJson, printJson } from "./utils/json-output.js";
import { registerInspectCommand } from "./commands/inspect.js";
import { registerPublishCommand } from "./commands/publish.js";
import { comparePng } from "toolbox-png";
import { readFileSync } from "node:fs";
import { checkProject } from "toolbox-validation";
import { resolveFairyPath } from "./utils/project-input.js";
import { NodeIO } from "@openfairygui/core/node";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync, lstatSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fingerprint } from "plugin-id";
//MANIFEST
const runtime = path.dirname(fileURLToPath(import.meta.url));
async function load(project: string, indexOnly = false) {
  const fairy = realpathSync(await resolveFairyPath(project));
  const root = (
    await new NodeIO().readProject(fairy, indexOnly ? { targets: new Set<string>() } : undefined)
  ).getRoot();
  return { base: path.dirname(fairy), root, packages: root.listPackages() };
}
function configureProgram(program: Command) {
  program.version("0.14.0-fw.4").description("OpenFGUI 资源发布与 Lua 回调");
  registerPublishCommand(program);
  registerInspectCommand(program);
  program
    .command("compare-png", { hidden: true })
    .option("--json")
    .action(async () => {
      const pairs = JSON.parse(readFileSync(0, "utf8"));
      const same = [];
      for (const pair of pairs) same.push(await comparePng(pair[0], pair[1]));
      printJson("compare-png", same);
    });
  program
    .command("validate")
    .argument("<project>")
    .option("-p, --packages <names>")
    .option("--json")
    .action(async (input, opts) => {
      const v = await checkProject(await resolveFairyPath(input), opts.packages);
      printJson(
        "validate",
        v,
        v.status === "valid" ? undefined : { code: "validation_" + v.status, message: "请检查诊断结果" },
      );
      process.exitCode = v.status === "valid" ? 0 : v.status === "invalid" ? 1 : 3;
    });
  program
    .command("context")
    .argument("<project>")
    .action(async (input) => {
      const { root, packages } = await load(input, true);
      const settings = root.getSettings();
      printJson("context", {
        type: root.getProjectType(),
        variables: settings.customProperties || {},
        output: settings.publish?.path || "",
        packages: packages.map((p) => ({
          id: p.getId(),
          name: p.getName(),
          publishName: p.getPublishName() || p.getName(),
          path: p.getPublishPath() || "",
        })),
      });
    });
  program
    .command("callbacks")
    .argument("<project>")
    .requiredOption("--plugin <name>")
    .requiredOption("--digest <hex>")
    .requiredOption("--packages <csv>")
    .option("--blocked-by <file>")
    .action(async (input, opts) => {
      const { base, packages } = await load(input);
      const name = field(opts.plugin);
      const plugins = path.join(base, "plugins"),
        dir = path.join(plugins, name);
      if (
        lstatSync(plugins).isSymbolicLink() ||
        !lstatSync(dir).isDirectory() ||
        !lstatSync(path.join(dir, "main.lua")).isFile()
      )
        throw Error("插件路径无效");
      const names = opts.packages.split(",");
      for (const n of names) if (!packages.some((p) => p.getName() === n)) throw Error("包不存在 " + n);
      const payload = manifest(packages);
      if (fingerprint(dir) !== opts.digest) throw Error("插件已变更，拒绝执行 " + name);
      // 工程决定是否设置阻止标记，在加载各插件前复查打包期间出现的标记。
      if (opts.blockedBy !== undefined) {
        const marker = opts.blockedBy;
        if (/[:\\\0\r\n]/.test(marker) || marker.split("/").some((s: string) => !s.trim() || s === "." || s === ".."))
          throw Error("Expected a project-relative marker path");
        if (existsSync(path.join(base, marker))) throw Error("Plugin blocked by " + marker);
      }
      const lua = path.join(runtime, process.platform === "win32" ? "lua.exe" : "lua");
      const child = spawnSync(
        lua,
        ["-E", path.join(runtime, "host.lua"), base.replaceAll("\\", "/"), name, ...names],
        { input: payload, stdio: ["pipe", "inherit", "inherit"], cwd: base },
      );
      if (child.error || child.status !== 0) throw child.error ?? new Error("插件执行失败 " + name);
    });
}
//CLI
await runCli();
