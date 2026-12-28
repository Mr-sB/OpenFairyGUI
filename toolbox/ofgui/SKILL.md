---
name: ofgui
description: OpenFGUI 通用工具箱。用于初始化 FairyGUI 命令行、识别 .fairy 工程、查看资源和引用诊断、预览发布清单、指定包或全量发布，以及单独运行已授权的 Lua 发布插件。可用于 Unity 工程的 C# 绑定生成。无需额外安装 ofgui-init。
---

# OpenFGUI 工具箱

使用 `$ofgui`。保持工作目录在用户指定的工程中，用当前 SKILL.md 所在目录的绝对路径替换下方的「技能目录」。通过启动脚本执行，保留引号。命令和参数详见 [命令说明](references/commands.md)。

```sh
# macOS Apple Silicon 或 Linux x64
sh "/技能目录/scripts/bootstrap.sh" inspect . --json
```

Windows x64 默认使用 `bootstrap.cmd`，由代理直接调用，保留工程路径和包名参数的引号。无需用户安装 Node.js 或更改 PowerShell 执行策略。以下示例在 PowerShell 中调用 CMD 入口，使用 cmd.exe 时去掉开头的 `&`。

```powershell
& "C:\技能目录\scripts\bootstrap.cmd" inspect "." --json
```

按用户意图选择命令。脚本自动准备匹配版本，通常只执行目标命令即可。

| 请求 | 命令和参数 |
|---|---|
| 初始化、查看 CLI 版本 | `init` |
| 列出包及资源 | `inspect 工程路径` |
| 检查源文件、资源引用 | `validate 工程路径`，指定包加 `-p Common,Login` |
| 预览将新增、覆盖、清理哪些文件 | `publish 工程路径 --dry-run` |
| 全量发布 | `publish 工程路径`，也可显式加 `--all` |
| 发布指定包 | `publish 工程路径 -p Common,Login` |
| 只发布资源 | 为发布加 `--no-plugins` |
| 只触发插件，不打包 | `codegen 工程路径`，可选 `-p` |
| 查询插件信任 | `trust 工程路径` |

## 执行边界

- 同一工程的 `publish`、`codegen` 和预览共用发布锁，默认最多等待 300 秒。用 `--lock-timeout 秒数` 调整，0 表示占用时立即返回。等待中按 Ctrl+C 取消。仅在确认原进程已退出或 PID 被复用时自动回收，不能凭锁的存在时间删除。
- 支持工程根目录、.fairy 文件或配置文件。优先读取工程的 `settings/ofgui.json`，兼容根目录 `ofgui.json`。多工程时依据明确路径或项目配置，无法确定时请用户选择。不要猜测输出目录。
- 仅请求查看、校验或预览时不执行发布写入、插件或信任变更。发布默认写入工程配置路径。独立和共享目录只清理顶层完整匹配[分页、独立图集或音频命名](references/commands.md#清理与校验)的旧文件及配对 .meta。仅前缀相似的文件保留。手工文件同样可能命中，首次使用或变更路径先用 --dry-run 核对 deleted 与 updated，发现冲突时先告知用户。移除整个源包后，旧输出目录保留，需单独核对。
- `plugins.enabled` 省略或为 `"all"` 时自动发现发布回调，为 `"none"` 时默认不选插件，也兼容原有名称数组。`plugins.included` 按目录名补充插件，`plugins.excluded` 优先排除。仅启用指定插件时使用 `"none"` 搭配 `included`。
- 首次执行或插件摘要改变时，先用 `trust` 获取目录和摘要，审阅插件的文件操作、外部命令和加载来源，说明风险。获得对该插件版本的明确授权后才运行 `trust 工程 --plugin 名称 --approve 摘要`。不得自动授权或修改 CI 白名单来跳过校验。
- 未启用断网沙箱时默认禁止插件。仅在用户明确授权本次无沙箱运行后才加 `--allow-unsandboxed`。不可自行关闭严格模式。未授权时可建议纯资源发布，不能擅自省略用户要求的代码生成。
- 工程可通过 `plugins.blockedBy` 和 `publish.protectedDirectories` 配置插件阻止标记和受保护目录。遇到阻止标记按工程约定处理，不擅自删除标记。
- 插件自行决定如何生成代码。没有兼容插件时说明原因，勿自行编造绑定。插件报错后检查其独立写入的代码和缓存。
- 加 `--json` 读取标准输出，日志在标准错误。分别报告资源发布结果、插件执行范围、校验范围、错误和警告、清理结果、耗时及沙箱状态。指定包校验保留跨包索引。每次发布都会校验并打包所选包，内容相同的产物跳过写入。不要把预览、跳过或校验未完成说成已经发布或校验通过。
