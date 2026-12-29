const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const repo = path.resolve(process.argv[2]);
const esbuild = require(process.env.OFGUI_ESBUILD || "esbuild");
const xmlDir = path.resolve(process.argv[4] || "node_modules");
const out = path.resolve(process.argv[3]);
fs.mkdirSync(out, { recursive: true });
const read = (p) => fs.readFileSync(p, "utf8");
const src = repo + "/packages/cli/src";
const cli = read(src + "/cli.ts");
const run = cli
  .slice(cli.indexOf("export async function runCli("), cli.indexOf("if (process.argv[1]"))
  .replaceAll("new Command('ofgui')", "new Command('fgui')");
const unity = read(repo + "/scripts/publish-unity.mjs");
const manifest = unity.slice(unity.indexOf("function field("), unity.indexOf("const { values, positionals }"));
const entry = read("entry.ts").replace("//MANIFEST", manifest).replace("//CLI", run);
const fmt = {
  name: "offline",
  setup(b) {
    require("./scoped.cjs")(b);
    b.onResolve({ filter: /^toolbox-limits$/ }, () => ({ path: repo + "/packages/functions/src/adapters/node/image-limits.ts" }));
    b.onResolve({ filter: /^toolbox-image-info$/ }, () => ({ path: repo + "/packages/core/src/utils/image-info.ts" }));
    b.onResolve({ filter: /^toolbox-images$/ }, () => ({ path: path.resolve("images.ts") }));
    b.onResolve({ filter: /^toolbox-png$/ }, () => ({ path: path.resolve("png.ts") }));
    b.onResolve({ filter: /^toolbox-validation$/ }, () => ({ path: path.resolve("validate.ts") }));
    b.onResolve({ filter: /^sharp$/ }, () => ({ path: "sharp", external: true }));
    b.onResolve({ filter: /^plugin-id$/ }, () => ({ path: path.resolve("../../ofgui/scripts/plugin-id.cjs") }));
    b.onLoad({ filter: /functions\/src\/publish\.ts$/ }, ({ path: p }) => {
      const contents = read(p)
        .replace(
          "outputDir = trimTrailingSlashes(options.output);",
          "outputDir = options.fs!.join(options.output, publishName);",
        )
        .replace(
          "const unresolvedPlan = plans.find(",
          `
 if(options.output){
   const names=new Set<string>();
   for(const plan of plans){
     const key=plan.publishName.normalize('NFC').toLowerCase();
     if(names.has(key))throw new Error('发布名称重复，不能共用输出目录 '+plan.publishName);
     names.add(key);
   }
 }
 const unresolvedPlan = plans.find(`,
        );
      if (
        !contents.includes("options.fs!.join(options.output, publishName)") ||
        !contents.includes("发布名称重复")
      )
        throw Error("output layout hook failed");
      return { contents, loader: "ts" };
    });

    b.onLoad({ filter: /project-input[.]ts$/ }, () => ({ contents: read("resolver.ts"), loader: "ts" }));
    b.onResolve({ filter: /^@openfairygui\/(core|functions)(\/node)?$/ }, (args) => {
      const [, p, sub] = args.path.split("/");
      return { path: repo + "/packages/" + p + "/src/" + (sub || "index") + ".ts" };
    });
    b.onResolve({ filter: /^fast-xml-parser$/ }, () => ({ path: xmlDir + "/fast-xml-parser/src/fxp.js" }));
    b.onLoad({ filter: /functions\/src\/adapters\/node\/plugins.ts$/ }, () => ({
      contents: 'export async function loadPlugins(){throw new Error("Plugin loading is disabled");}',
      loader: "ts",
    }));
    b.onLoad({ filter: /functions\/src\/adapters\/node\/(publish|validate)\.ts$/ }, ({ path: p }) => {
      let contents = read(p).replace(
        /const importNative = new Function[^\n]+/,
        "const importNative = (id:string) => import(id);",
      );
      // Sharp 新建空画布不会经过源文件的像素检查。
      if (path.basename(p) === "publish.ts") {
        const create = "return rawSharp(input);";
        if (contents.split(create).length !== 2) throw Error("找不到唯一的 Sharp 画布入口");
        contents = contents.replace(create, "assertImageDimensions(input.create.width, input.create.height); " + create);
      }
      return { contents, loader: "ts" };
    });
    b.onLoad({ filter: /cli\/src\/commands\/publish\.ts$/ }, ({ path: p }) => ({
      contents: read(p)
        .replace(
          "Override project or package publish output directory",
          "指定输出根目录，每个包按发布名称建立子目录",
        )
        .replace(
          "plugins: options.plugins === false ? [] : undefined,",
          "plugins: [], allowProjectPlugins: false, codeGeneration: false,",
        )
        .replace("Publish project to binary outputs and configured generated code", "发布资源，不加载工程插件")
        .replace("Disable project plugin discovery and execution", "兼容选项，已强制禁用插件"),
      loader: "ts",
    }));
  },
};
esbuild
  .build({
    stdin: { contents: entry, resolveDir: src, sourcefile: "portable.ts", loader: "ts" },
    bundle: true,
    outfile: out + "/cli.mjs",
    platform: "node",
    target: "node24",
    format: "esm",
    plugins: [fmt],
    banner: {
      js: "import { createRequire as makeRequire } from 'node:module';const require=makeRequire(import.meta.url);",
    },
    minify: true,
    legalComments: "eof",
    metafile: true,
  })
  .then((r) => {
    const deps = Object.keys(r.metafile.inputs);
    fs.writeFileSync("meta.json", JSON.stringify(r.metafile, null, 2));
    if (deps.some((x) => /\/jiti\/|\/backend\/|\/mcp\/|\/node_modules\/fast-xml-parser@5\.5/.test(x)))
      throw Error("unexpected input");
    console.log("inputs", deps.length, "bundle bytes", fs.statSync(out + "/cli.mjs").size);
    console.log(Object.values(r.metafile.outputs)[0].imports.map((e) => e.path));
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
