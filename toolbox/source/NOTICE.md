# OpenFGUI 工具箱运行组件

请通过同版 ofgui Skill 启动。由 OpenFairyGUI 0.14.0 的 Unity 修订版构建。Node.js 24 由启动脚本独立准备。未做 Apple 公证。直接执行 cli.mjs 不启用工具箱的断网和信任策略。

依赖清单见 versions.json 与 licenses。Lua 5.3.6 添加了创建目录的宿主函数，Windows 启动使用宽字符参数。Sharp 使用可动态替换的 libvips，由上游提供二进制，组件版本和许可证见 node_modules/@img 中对应平台目录。构建代码及第三方源代码见下列地址。

- https://github.com/Mr-sB/OpenFairyGUI
- https://www.lua.org/ftp/lua-5.3.6.tar.gz
- https://github.com/lovell/sharp/tree/v0.35.5
- https://github.com/lovell/sharp-libvips
- https://github.com/libvips/libvips/tree/v8.18.7
