# 命令与配置

以下用 `ofgui` 简写启动脚本。它不注册全局命令。终端、CI 和其他工具均可直接执行脚本，不需要启动 AI。

## 运行环境

- Apple Silicon macOS 13.5+、Linux x86_64 glibc 2.28+、Windows x64。Linux 需要兼容预编译 Sharp 的 CPU、libstdc++ 以及系统 tar 和 curl。Windows 默认使用 `scripts/bootstrap.cmd`，首次在线准备需要系统自带的 curl.exe、certutil.exe、findstr.exe 和 tar.exe。保留 `scripts/bootstrap.ps1` 兼容已有调用。macOS 已实测，另两个平台为实验构建，正式使用前须在目标机器验证。
- 优先使用 FGUI_NODE 指定的可执行文件或 PATH 中的 Node.js 24。缺失时校验并解压官方 Node.js 24.24.0 到用户目录。可用 OFGUI_NODE_ARCHIVE 指向对应原版压缩包，Windows 使用 zip，其他平台用 tar.gz。
- CLI 按 version.json 的平台、版本和 SHA-256 锁定。依次查找 OFGUI_ARCHIVE 指定的文件、`~/.local/share/ofgui/packages/` 中的对应 tgz、技能目录旁的 tgz 和固定 GitHub Release。首次使用无需 npm。缓存位于 `~/.local/share/ofgui/`，不修改系统 PATH 或游戏工程依赖。不同工具箱版本并存。升级时使用配套 Skill 与校验清单。
- Windows 及不允许创建网络命名空间的 Linux 主机上可能没有断网隔离。macOS 尝试 sandbox-exec，Linux 尝试 unshare 用户及网络命名空间。使用 `--strict` 或环境变量 `OFGUI_STRICT=1` 强制要求隔离。该设置约束 CLI 和插件执行，首次准备依赖仍可能联网。离线机器请预置两个归档。
- 禁网不等于文件权限隔离。只运行可信的工程、技能和插件。不要直接调用安装目录中的内部 cli.mjs。

## 工程与发布

Windows 在目标工程目录中运行启动器，参数与下方示例相同。将路径和包名列表分别作为带引号的单个参数传入。首次准备的诊断写到标准错误，`--json` 的标准输出只包含命令结果。

```bat
"C:\技能目录\scripts\bootstrap.cmd" validate ".\ui\Game.fairy" -p "Common,Login" --json
```

```sh
tool="/path/to/ofgui/scripts/bootstrap.sh"
sh "$tool" init --json
sh "$tool" inspect "./ui/Game.fairy" --json
sh "$tool" validate ./ui --json
sh "$tool" validate ./ui -p Common,Login --json
sh "$tool" publish ./ui --dry-run --json
sh "$tool" publish ./ui -p Common,Login --no-plugins -o ./out
sh "$tool" publish ./ui --all --json
sh "$tool" codegen ./ui --packages Login
```

在当前目录及下方三层查找唯一 .fairy，跳过常见生成目录。也可传入文件或目录。工程优先读取 `settings/ofgui.json`，没有时读取同级根目录的 `ofgui.json`，两份配置不合并。字段均可省略。多工程时 `project` 相对配置文件解析，例如从 settings 指向 `../Game.fairy`。cliVersion 用于检查版本，冲突时停止。

插件按目录名选择，名称区分大小写。先按 `plugins.enabled` 确定候选，再加入 `plugins.included`，最后去掉 `plugins.excluded`。两份名单都是字符串数组，同名插件只选一次，排除优先。显式添加可用于动态注册的回调，未排除的指定插件必须存在且有 `main.lua`。选中插件仍需单独审核摘要。

| `plugins.enabled` | 初始候选 |
|---|---|
| `"all"` 或省略 | 静态识别 `plugins/*/main.lua` 中声明或赋值 `onPublish` 的插件 |
| `"none"` | 空，仅选取 `included` 指定的插件 |
| 名称数组 | 沿用原有显式列表，空数组等同于 `"none"` |

例如只启用绑定生成插件时，设置 `"enabled": "none"` 和 `"included": ["Bindings"]`。需要自动发现并排除依赖编辑器界面的插件时，设置 `"enabled": "all"` 和 `"excluded": ["EditorOnly"]`。名称示例均需换成目标工程中的目录名。

可选的 `plugins.blockedBy` 指定一个标记文件。标记存在时阻止执行插件，预览和纯资源发布仍可用。`publish.protectedDirectories` 可额外禁止向指定目录及其子目录发布，显式指定 `-o` 同样生效。两项均相对 `.fairy` 所在目录，使用 `/` 分隔，不允许绝对路径或 `..`。未配置时没有额外限制。

若 UI 工程独立管理 Git，允许上一级配置通过 project 明确指向当前工程，工程内配置优先。下面是上一级根目录配置示例。

```json
{
  "project": "ui/Game.fairy",
  "publish": { "generateCode": true, "protectedDirectories": ["cache"] },
  "plugins": { "enabled": ["Bindings"], "blockedBy": "cache/pending.flag" }
}
```

1. 显式 `--codegen` 或 `--no-plugins`（也可写 `--no-codegen`）优先于 publish.generateCode。默认运行已授权的 Lua 发布插件。普通发布没有插件时仅生成资源，显式要求插件时没有插件会报错。
2. `publish` 默认发布全部包，与 `--all` 相同。用 `-p` 限定范围。每次都校验并打包所选包，再比较生成物与当前磁盘文件，内容相同则跳过写入。正式发布在打包前后核对本次工程内容，避免并发修改。
3. 默认读取包级和工程发布路径。显式 `-o` 时按发布名建立子目录。自定义输出仍可能触发工程插件写入，测试资源时加 `--no-plugins`。工程配置路径超出工程父目录时须显式指定专用输出根目录。
4. `--dry-run` 会在临时目录实际构建以预览差异，不执行插件或替换目标资源。仅预览插件时使用 `codegen --dry-run`。首次接管请核对预览中的 deleted。
5. 独立目录和共享目录按相同规则清理。只检查发布目录顶层的普通文件，保留全部在用产物及原 .meta。整包移除后不再跟踪旧目录与文件，需单独核对。输出路径迁移也请核对旧目录。
6. 先在临时目录生成，再备份受影响文件并替换。运行中发生错误会尝试回滚资源。第三方插件写入的代码和缓存不在回滚范围。进程被强制终止时检查残留备份和报告中的锁路径。
7. 有待发布包时自动校验，未指定包且覆盖全工程时执行全量校验。发现诊断错误或检查不完整时仍可发布，解析失败、校验进程崩溃、插件失败等运行错误会中止。独立 validate 返回 0 表示通过，1 表示无效或执行失败，3 表示不完整。发布命令退出码 0 表示成功，结合 skipped、dryRun 和 validation 分别判断。

单包和全量发布都以本次生成结果为准。先从目标目录移走符合清理规则的旧文件，再按生成路径覆盖，保留在用资源的 `.meta` 和等价 PNG。文件名前缀只用于清理。同一批次中两个包生成相同目标路径会报错。分批发布到共享目录时，后发布的同名文件会覆盖之前的内容。

## 并发发布

编辑器预览和正式发布分别获取工程锁。无论是否注册自定义回调，正式写入前都会核对同一任务的预览清单。新增的覆盖或删除项会中止发布，需重新预览。未做预览的日常发布和独立 CLI 不读取其他任务的报告。

编辑器专属发布回调由配套插件在编辑器内调用。独立 CLI、预览、代码生成均不执行这些回调。编辑器启动脚本仅在正式发布有监听器时传入内部选项 `--editor-hooks`，仍保持 `--no-plugins`。获锁后等待编辑器同步前置回调，最多 300 秒，耗时记录在 `timings.editorMs`。回调失败返回 `EDITOR_HOOK_FAILED`，覆盖或删除清单超出预览返回 `EDITOR_PREVIEW_CHANGED`。这两种情况不会写入正式资源或触发原生回退。正式发布和编辑器预览在扫描、校验、打包或生成计划失败时也会复核本次源文件内容。若源文件变化或无法读取，保留原始错误并返回 `EDITOR_OUTPUT_CONFLICT`，阻止 Windows 写回旧的原生产物。

同一本机账户使用相同的 `.fairy` 绝对路径时，`publish`、`codegen` 和它们的预览共享 `~/.local/share/ofgui/state/<工程路径摘要>.lock/`。不同分支、包和输出参数也互斥。获得锁后重新核对配置，再读取工程。等待时每秒重试，默认最多 300 秒。终端进度写入标准错误，按 Ctrl+C 可停止等待。传 `--lock-timeout 60` 等待一分钟，传 `--lock-timeout 0` 立即返回占用错误。此参数只接受非负整数秒。

`owner.json` 记录 PID、进程启动时间、任务编号、开始时间、命令、指定包和预览标记。只在确认 PID 已退出或被复用时回收。任务专属标记避免迟到的清理误删新锁。旧版空锁、损坏记录或无法确认进程身份时保留现场，先排查持有者，不按目录年龄强制删除。

`--json` 报告的 `timings.lockMs` 计入总耗时。占用、超时和编辑器取消分别返回 `LOCK_BUSY`、`LOCK_TIMEOUT`、`LOCK_CANCELLED`。锁读写或释放失败、等待后工程配置变化也会在 `errorCode` 返回 `LOCK_` 前缀的错误，调用方不可改走其他写入路径。

## 清理与校验

- 单图和单个画布的宽乘高上限为 67,108,864 像素，超过 8,388,608 像素的 JPG 和 PNG 逐张校验。共享图集仍受工程分页尺寸限制。超限时降低分辨率或拆图，调低 JPEG 质量不会减少像素数。
- Unity 独立 JPG 图集使用 .png 文件名。升级时若预览将删除旧 .jpg 和配对 .meta，请先核对引用。

只清理完整匹配下列命名且不在本轮产物中的文件和配对的 `.meta`。发布名及 `_atlas` 区分大小写，扩展名忽略大小写。资源 ID 按一串英文字母或数字识别。手工文件完全符合这些命名时也会被清理。

- 分页图集匹配 `<发布名>_atlas<数字>`，可再接 `_<数字>`。独立图集匹配 `<发布名>_atlas_<资源ID>`。扩展名为 `.png` 或 `.jpg`，例如 `Common_atlas10_2.png`、`Common_atlas_abc123.jpg`。
- 音频匹配 `<发布名>_<资源ID>`，扩展名为 `.wav`、`.mp3` 或 `.ogg`。
- 仅前缀相似的 `Common_atlasManual.PNG`、`Common_atlasFx_2.png`、`Common_click_test.wav` 等会列入 `kept`，原文件与配对的 `.meta` 均保留。
- 不递归清空目录。不清理孤立的 .meta 和其他不匹配文件。共享目录按最长发布名匹配旧资源。第一次覆盖已有同名产物仍须先预览。
- Unity 独立 PNG 满足尺寸及格式条件时复用源字节。PNG 编码不同但尺寸、解码 RGBA 和检查的色彩等元数据一致时保留原文件。合成图集的 ICC 等信息可能与官方不同，无法确认等价时仍会更新。
- 指定包保留全工程资源索引以检查跨包引用，仅对目标包深检组件及图片。其他包的索引解析问题仍可能报告。全量检查使用独立的 validate。查看 validation.scope、packages、complete、byPackage、global 和诊断中的包、资源及路径。
- 发布报告的 timings 按毫秒记录扫描、校验、打包、插件、同步及总耗时，不含启动器安装。预览不缓存构建计划，正式发布会重新检查和打包。

## 插件与信任

仅支持 Lua 5.3.6。入口为 `plugins/名称/main.lua`，可定义全局 onPublish 或返回带该回调的表。按所选包调用，结束时调用可选的 onDestroy。提供部分 App.project、handler.pkg、handler:CollectClasses()、CS.System.IO 和计时器接口。没有完整的编辑器 UI、分支和 .NET API，未支持的调用可能失败。禁用 JS/TS 自动加载。代码生成完全由插件负责。仅启用工程中兼容命令行的插件。依赖编辑器界面的插件请通过 `excluded` 排除。

```sh
sh "$tool" trust ./ui --json
# 审核并确认后替换名称和摘要
sh "$tool" trust ./ui --plugin Bindings --approve 审核后的完整摘要
```

摘要覆盖插件目录内全部普通文件。内容变化需再次审核。不接受链接。信任按本机工程绝对路径记录。如工程配置了阻止标记，按该工程说明处理后再运行。没有沙箱时即使插件已信任也需显式授权本次运行。

Jenkins 使用凭据文件或受控的只读文件。设置 `OFGUI_ALLOWLIST` 或传 `--allowlist` 绝对路径，内容为插件名到审核后摘要的 JSON 对象，例如 `{"Bindings":"审核后的完整摘要"}`。不要从待构建分支直接获取白名单。CI 不允许记录本机授权。严格模式可避免在沙箱失效时继续运行。
