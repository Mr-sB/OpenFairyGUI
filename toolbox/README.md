# OpenFGUI 工具箱

向项目分发 Release 中的 **ofgui.zip**，将其中整个 ofgui 文件夹放在工程的 .agents/skills/ 目录。已有 ofgui-init 的项目可以移除旧技能，旧版 CLI 缓存不受影响。旧缓存不能替代带有新回调入口的运行包。工具箱也可以脱离 Codex 运行。

```sh
sh .agents/skills/ofgui/scripts/bootstrap.sh init
sh .agents/skills/ofgui/scripts/bootstrap.sh publish . --dry-run --json
```

Windows x64 通过 `scripts/bootstrap.cmd` 启动，不需要调整 PowerShell 策略。旧的 PowerShell 入口仍可用。参数、插件授权、独立工程配置和清理规则见[命令说明](ofgui/references/commands.md)。

## 升级至 fw.5

将工具箱和运行包一起升级。独立 CLI 的校验、解码及图集画布上限为 67,108,864 像素，按宽乘高计算。超过 8,388,608 像素的 JPG 和 PNG 仍检查文件结构，再由 Sharp 串行解码。单张 RGBA 画布最多 256 MiB，合成、编码和缓存还需要额外内存。npm SDK、Web 和恢复工具的限制保持不变。

Unity 独立 JPG 图集按实际 PNG 格式命名。已有旧版同名 .jpg 图集的工程应先预览并核对改名及其 .meta，避免丢失 Unity 引用。公共图集分页尺寸不变。

## 从 fw.3 升级

完整替换 `ofgui` 目录，避免保留旧版快照脚本。若工程显式设置了 `cliVersion`，同步改为 `0.14.0-fw.5`。首次发布先用 `--dry-run --json` 核对覆盖和删除清单。

- **发布范围变化**。默认校验并打包全部包，移除 `--changed` 和 Git 增量快照。用 `-p Common,Login` 指定包，内容相同的文件不重写。只清理完整匹配图集、音频命名的旧文件及配对元数据。
- **工程配置**。优先读取 `settings/ofgui.json`，兼容根目录 `ofgui.json`。原先依赖固定缓存约定的工程应在升级前设置 `plugins.blockedBy` 与 `publish.protectedDirectories`。路径均相对 `.fairy`。没有配置时不假定任何插件的缓存布局。
- **并发**。发布、预览和代码生成共用工程锁。编辑器集成还可以在持锁后执行前置回调，并在写入前复核预览清单。

## 运行及兼容性

本工具箱使用独立的发布入口，保持原仓库 npm CLI 的命令不变。Skill 中的 Node 脚本负责工程配置、发布锁、信任、预览和发布事务。平台运行包只提供读取、检查、打包和受信 Lua 回调的底层能力。插件在资源写入后按包触发，可查询完整工程包列表。Lua 适配器只覆盖部分官方接口。校验报告与操作成败分别输出。

macOS arm64 为本机构建，Windows x64 和 glibc Linux x64 为交叉编译。各平台验证结果见对应提交的 Actions。Windows 默认无断网隔离，Linux 受用户命名空间策略限制。CI 应按需求设置严格模式。禁止将游戏敏感资料、凭据、生产白名单和构建产物提交到此目录。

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
node --test ofgui/tests/*.test.cjs
OFGUI_ARCHIVE="$PWD/release/ofgui-cli-0.14.0-fw.5-darwin-arm64.tgz" node source/smoke.cjs
COPYFILE_DISABLE=1 zip -X -r release/ofgui.zip ofgui
(cd release && shasum -a 256 ofgui.zip *.tgz > SHA256SUMS)
```

每个新版本需同步更新入口版本号、pack.py 中的版本和说明示例。按平台的运行包及校验清单由打包脚本写入 ofgui/version.json。不要把不同构建结果覆盖到同一个已发布标签。source/smoke.cjs 在临时目录中生成自有 Lua 测试插件，测试无隔离时的显式授权只用于该夹具。执行前使用可信工具箱，并在测试机器上指定正确的平台归档。

发布包未作 Apple 公证。上游及许可说明见 [NOTICE](source/NOTICE.md) 和各运行包 licenses 文件夹。

## 三平台验证

`OpenFGUI portable CLI` 使用 macOS ARM64、Ubuntu x64、Windows x64 三个 GitHub 托管 Runner。向 `fix/unity-publish-parity` 或 `main` 推送 Skill、三平台测试或工作流变更时自动触发。可在 Actions 的运行记录中重新执行。GitHub 的手动触发按钮需要工作流先进入默认分支。

测试使用当前提交的 `toolbox/ofgui` 和 `version.json` 锁定的 GitHub Release 运行包。若准备升级版本，先确保对应附件已可下载。工作流不构建或发布新版本，不执行实际项目插件，也不需要项目、凭据或 Unity。

每台机器在独立临时目录模拟缺少 Node.js，运行系统启动脚本下载安装 Node 和 CLI，再用不可用的归档路径验证缓存复用。临时工程包含两个相互关联的包和两张图片。测试覆盖校验、按包与全量发布、重复写入检查、过期图集及音频清理、Unity 元数据保护、模拟 Lua 插件授权与回滚。无断网沙箱时，先验证严格模式及未授权执行被拒绝，再对自有测试插件显式放行。

全部通过后，汇总任务逐项比对两个 .bytes 的 SHA-256、图集尺寸和解码 RGBA 哈希。仅上传测试摘要 JSON，保留 14 天。运行记录中的沙箱状态可用于判断服务器能否使用 `--strict`。

本地复现需 Node.js 24、Git、系统下载与归档工具，Windows 另需 PowerShell 7。以下命令从仓库根目录执行，使用独立临时安装目录并写入 reports。

```sh
# macOS，Linux 请将平台改为 linux-x64
OFGUI_EXPECTED_PLATFORM=darwin-arm64 node toolbox/source/smoke.cjs --matrix
```

```powershell
$env:OFGUI_EXPECTED_PLATFORM = "win32-x64"
node toolbox/source/smoke.cjs --matrix
```
