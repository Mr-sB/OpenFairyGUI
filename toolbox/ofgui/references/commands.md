# 命令与配置

以下用 `ofgui` 简写启动脚本。它不注册全局命令。终端、CI 和其他工具均可直接执行脚本，不需要启动 AI。

## 运行环境

- Apple Silicon macOS 13.5+、Linux x86_64 glibc 2.28+、Windows x64。Linux 需要兼容预编译 Sharp 的 CPU、libstdc++ 以及系统 tar 和 curl。Windows 需要系统 tar.exe、curl.exe 及 PowerShell。macOS 已实测，另两个平台为实验构建，正式使用前须在目标机器验证。
- 优先使用 FGUI_NODE 指定的可执行文件或 PATH 中的 Node.js 24。缺失时校验并解压官方 Node.js 24.24.0 到用户目录。可用 OFGUI_NODE_ARCHIVE 指向对应原版压缩包，Windows 使用 zip，其他平台用 tar.gz。
- CLI 按 version.json 的平台、版本和 SHA-256 锁定。依次查找 OFGUI_ARCHIVE 指定的文件、`~/.local/share/ofgui/packages/` 中的对应 tgz、技能目录旁的 tgz 和固定 GitHub Release。首次使用无需 npm。缓存位于 `~/.local/share/ofgui/`，不修改系统 PATH 或游戏工程依赖。不同工具箱版本并存。升级时使用配套 Skill 与校验清单。
- Windows 及不允许创建网络命名空间的 Linux 主机上可能没有断网隔离。macOS 尝试 sandbox-exec，Linux 尝试 unshare 用户及网络命名空间。使用 `--strict` 或环境变量 `OFGUI_STRICT=1` 强制要求隔离。该设置约束 CLI 和插件执行，首次准备依赖仍可能联网。离线机器请预置两个归档。
- 禁网不等于文件权限隔离。只运行可信的工程、技能和插件。不要直接调用安装目录中的内部 cli.mjs。

## 工程与发布

```sh
tool="/path/to/ofgui/scripts/bootstrap.sh"
sh "$tool" init --json
sh "$tool" inspect "./UIProject/Game.fairy" --json
sh "$tool" validate ./UIProject --json
sh "$tool" validate ./UIProject -p Common,Login --json
sh "$tool" publish ./UIProject --changed --dry-run --json
sh "$tool" publish ./UIProject -p Common,Login --no-plugins -o ./out
sh "$tool" publish ./UIProject --all --json
sh "$tool" codegen ./UIProject --packages Login
```

在当前目录及下方三层查找唯一 .fairy，跳过常见生成目录。也可传入文件或目录。最近的 ofgui.json 可指定以下字段，均可省略。project 相对配置文件解析。多个工程建议每个子目录各放一份配置。cliVersion 用于检查版本，冲突时停止。plugins.enabled 为插件文件夹名称的列表，空数组禁用，省略时静态筛选 `plugins/*/main.lua` 中声明 `onPublish` 函数或赋值的候选。动态加载或间接导出的回调可能漏检，请显式列出要运行的插件。列表无法代替摘要授权。

建议把 `ofgui.json` 放在 .fairy 旁，此时 project 填文件名。若 UI 工程独立管理 Git，允许上一级配置通过 project 明确指向当前工程，工程内配置优先。下面是上一级配置示例。

```json
{
  "project": "UIProject/Game.fairy",
  "cliVersion": "0.14.0-fw.3",
  "publish": { "generateCode": true },
  "plugins": { "enabled": ["AutoCodeGen"] }
}
```

1. 显式 `--codegen` 或 `--no-plugins`（也可写 `--no-codegen`）优先于 publish.generateCode。默认运行已授权的 Lua 发布插件。普通发布没有插件时仅生成资源，显式要求插件时没有插件会报错。
2. `publish` 默认增量。读取 Git 分支和工作区状态，再比较全量源文件内容、依赖、配置、插件和产物。首次没有快照时全量发布。增量识别文本资源中的包 ID 和常见 ui:// 引用，包含传递依赖。动态拼接、项目自定义格式和特殊分支资源可能无法识别，必要时使用 `--all`。指定包只处理所列名称。快照按工程绝对路径、分支、输出参数、平台和版本隔离。不在 Git 仓库中时只使用内容快照。
3. 默认读取包级和工程发布路径。显式 `-o` 时按发布名建立子目录。自定义输出仍可能触发工程插件写入，测试资源时加 `--no-plugins`。工程配置路径超出工程父目录时须显式指定专用输出根目录。
4. `--dry-run` 会在临时目录实际构建以预览差异，不执行插件或替换目标资源。仅预览插件时使用 `codegen --dry-run`。首次接管请核对预览中的 deleted。
5. 独立目录和共享目录按相同规则清理。只检查发布目录顶层的普通文件，保留全部在用产物及原 .meta。整包移除时只报告 removed 并更新快照，旧目录与文件留给项目核对。输出路径迁移也请核对旧目录。
6. 先在临时目录生成，再备份受影响文件并替换。运行中发生错误会尝试回滚资源。第三方插件写入的代码和缓存不在回滚范围。进程被强制终止时检查残留备份和报告中的锁路径。成功才更新快照。
7. 有待发布包时自动校验，未指定包且覆盖全工程时执行全量校验。发现诊断错误或检查不完整时仍可发布，解析失败、校验进程崩溃、插件失败等运行错误会中止。独立 validate 返回 0 表示通过，1 表示无效或执行失败，3 表示不完整。发布命令退出码 0 表示成功，结合 skipped、dryRun 和 validation 分别判断。

## 清理与校验

对照 FairyGUI Editor 6.05 的 Unity 默认发布行为。即使没有快照，也会删除符合下列命名、且不在本轮产物中的文件和与它配对的 .meta。发布名及 _atlas 区分大小写，扩展名忽略大小写。

- 图集匹配 `<发布名>_atlas*.png` 和 `<发布名>_atlas*.jpg`。例如 Common_atlasManual.PNG 会被清理，Common_Atlas9.png 和 Common_manual.png 保留。
- 音频匹配 `<发布名>_*.wav`、`<发布名>_*.mp3`、`<发布名>_*.ogg`。请勿使用这些命名保存手工文件。
- 不递归清空目录。保留孤立 .meta、Unity 资产、材质及其他不匹配文件。共享目录遇已知的其他包归属或更长发布名前缀时保守保留，写入冲突会中止。第一次覆盖已有同名产物仍须先预览。
- Unity 独立 PNG 满足尺寸及格式条件时复用源字节。PNG 编码不同但尺寸、解码 RGBA 和检查的色彩等元数据一致时保留原文件，快照使用磁盘实际哈希。合成图集的 ICC 等信息可能与官方不同，无法确认等价时仍会更新。
- 指定包保留全工程资源索引以检查跨包引用，仅对目标包深检组件及图片。其他包的索引解析问题仍可能报告。全量检查使用独立的 validate。查看 validation.scope、packages、complete、byPackage、global 和诊断中的包、资源及路径。增量无变更时 validation.status 为 skipped，不复用旧诊断。
- 发布报告的 timings 按毫秒记录扫描、校验、打包、插件、同步及总耗时，不含启动器安装。预览不缓存构建计划，正式发布会重新检查和打包。

## 插件与信任

仅支持 Lua 5.3.6。入口为 `plugins/名称/main.lua`，可定义全局 onPublish 或返回带该回调的表。按所选包调用，结束时调用可选的 onDestroy。提供部分 App.project、handler.pkg、handler:CollectClasses()、CS.System.IO 和计时器接口。没有完整的编辑器 UI、分支和 .NET API，未支持的调用可能失败。禁用 JS/TS 自动加载。代码生成完全由插件负责。仅需要绑定时建议显式启用 AutoCodeGen。ColorPalette 等依赖编辑器 API 的插件即使被发现也可能无法运行，排除后不会执行其色板同步。

```sh
sh "$tool" trust ./UIProject --json
# 审核并确认后替换名称和摘要
sh "$tool" trust ./UIProject --plugin AutoCodeGen --approve 审核后的完整摘要
```

摘要覆盖插件目录内全部普通文件。内容变化需再次审核。不接受链接。信任按本机工程绝对路径记录。若存在 pendingImports.json 请先在编辑器处理。没有沙箱时即使插件已信任也需显式授权本次运行。

Jenkins 使用凭据文件或受控的只读文件。设置 `OFGUI_ALLOWLIST` 或传 `--allowlist` 绝对路径，内容为插件名到审核后摘要的 JSON 对象，例如 `{"AutoCodeGen":"审核后的完整摘要"}`。不要从待构建分支直接获取白名单。CI 不允许记录本机授权。严格模式可避免在沙箱失效时继续运行。
