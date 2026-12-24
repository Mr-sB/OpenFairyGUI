# OpenFGUI 工具箱

向项目分发 Release 中的 **ofgui.zip**，将其中整个 ofgui 文件夹放在工程的 .agents/skills/ 目录。已有 ofgui-init 的项目可以移除旧技能，旧版 CLI 缓存不受影响。旧缓存不能替代带有新回调入口的运行包。工具箱也可以脱离 Codex 运行。

```sh
sh .agents/skills/ofgui/scripts/bootstrap.sh init
sh .agents/skills/ofgui/scripts/bootstrap.sh publish . --dry-run --json
```

Windows 使用 PowerShell 调用 .agents/skills/ofgui/scripts/bootstrap.ps1。严格隔离、白名单、配置覆盖、清理规则、诊断和所有参数见 [命令说明](ofgui/references/commands.md)。

升级 fw.3 时请替换项目内旧技能，并同步更新显式锁定的 cliVersion。fw.2 在混合目录可能误删 Unity 文件。新版仅清理顶层匹配发布名的旧图集、音频及配对 .meta。匹配命名的手工文件同样会被清理，先核对预览结果。指定包校验可使用 `validate . -p Common --json`，无变化的增量发布跳过校验。

## 运行及兼容性

本工具箱使用独立的发布入口，保持原仓库 npm CLI 的命令不变。Skill 中的 Node 脚本负责工程配置、Git 与内容快照、信任、预览和发布事务。平台运行包只提供读取、检查、打包和受信 Lua 回调的底层能力。插件在资源写入后按包触发，可查询完整工程包列表。Lua 适配器只覆盖部分官方接口。校验报告与操作成败分别输出。

本次在 macOS arm64 运行了真实工程副本和两包测试。Windows x64 和 glibc Linux x64 为交叉编译的实验包，未在对应系统上验收。Windows 默认无断网隔离，Linux 受用户命名空间策略限制。CI 应按需求设置严格模式。禁止将游戏敏感资料、凭据、生产白名单和构建产物提交到此目录。

## 维护和测试

在仓库根目录按开发文档安装锁定的 pnpm 依赖。下列步骤在 toolbox 目录执行。构建机使用 Apple Silicon、Xcode 命令行工具、Node 24、Python 3.9+ 和 Zig 0.14.1。source/deps.py 校验 Lua 5.3.6、图像依赖及上个版本的公共 TGZ，后者仅复用已审查的 JS 依赖、macOS 图像库和许可。source/adapter 通过 esbuild 生成专用入口，构建时引用上级仓库中的 CLI、core 和 functions 源文件，不修改原组件。

```sh
python3 source/deps.py
bash source/native/build.sh dl/lua-5.3.6/src build/native
(
  cd source/adapter
  npm install --workspaces=false --no-audit --no-fund
  node build.cjs ../../.. ../../build
)
python3 source/pack.py
OFGUI_ARCHIVE="$PWD/release/ofgui-cli-0.14.0-fw.3-darwin-arm64.tgz" node source/smoke.cjs
COPYFILE_DISABLE=1 zip -X -r release/ofgui.zip ofgui
(cd release && shasum -a 256 ofgui.zip *.tgz > SHA256SUMS)
```

每个新版本需同步更新入口版本号、pack.py 中的版本和说明示例。按平台的运行包及校验清单由打包脚本写入 ofgui/version.json。不要把不同构建结果覆盖到同一个已发布标签。source/smoke.cjs 在临时目录中生成自有 Lua 测试插件，测试无隔离时的显式授权只用于该夹具。执行前使用可信工具箱，并在测试机器上指定正确的平台归档。

发布包未作 Apple 公证。上游及许可说明见 [NOTICE](source/NOTICE.md) 和各运行包 licenses 文件夹。
