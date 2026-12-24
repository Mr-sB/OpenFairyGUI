import { Command, CommanderError } from "commander";
import { configureJson, parsedCommand, printJsonError, wantsJson, printJson } from "./utils/json-output.js";
import { registerInspectCommand } from "./commands/inspect.js";
import { registerPublishCommand } from "./commands/publish.js";
import { registerValidateCommand } from "./commands/validate.js";
import { resolveFairyPath } from "./utils/project-input.js";
import { NodeIO } from "@openfairygui/core/node";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync, lstatSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fingerprint } from "plugin-id";
//MANIFEST
const runtime = path.dirname(fileURLToPath(import.meta.url));
async function load(project: string) {
  const fairy = realpathSync(await resolveFairyPath(project));
  const root = (await new NodeIO().readProject(fairy)).getRoot();
  return { base: path.dirname(fairy), root, packages: root.listPackages() };
}
function configureProgram(program: Command) {
  program.version("0.14.0-fw.2").description("OpenFGUI 资源发布与 Lua 回调");
  registerPublishCommand(program);
  registerInspectCommand(program);
  registerValidateCommand(program);
  program
    .command("context")
    .argument("<project>")
    .action(async (input) => {
      const { root, packages } = await load(input);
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
      if (existsSync(path.join(base, "autoGenCache", "pendingImports.json")))
        throw Error("请先在编辑器处理 pendingImports.json");
      const names = opts.packages.split(",");
      for (const n of names) if (!packages.some((p) => p.getName() === n)) throw Error("包不存在 " + n);
      const payload = manifest(packages);
      if (fingerprint(dir) !== opts.digest) throw Error("插件已变更，拒绝执行 " + name);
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
