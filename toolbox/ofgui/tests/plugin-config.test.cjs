"use strict";
// 只通过技能入口查询临时工程的候选，不运行 Lua 或修改本机授权。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ofgui 配置 & ! -"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, content) => {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  write(".git/HEAD", "");
  write("Game.fairy", "");
  write("plugins/Bindings/main.lua", "function onPublish(handler) end");
  write("plugins/NewPlugin/main.lua", "onPublish = function() end");
  write("plugins/EditorOnly/main.lua", "function onPublish(handler) end");
  write("plugins/PreviewOnly/main.lua", "function onPublish(handler) end");
  write("plugins/Inspector/main.lua", "-- function onPublish(handler) end");
  const config = (plugins, file = "settings/ofgui.json", project) =>
    write(file, JSON.stringify({ project, plugins }));
  function trust(input = ".", success = true) {
    const script = path.resolve(__dirname, "../scripts/bootstrap");
    const win = process.platform === "win32";
    // /s /c 剥掉最外层引号，保留脚本和工程路径各自的引号。
    const exe = win ? path.join(process.env.SystemRoot, "System32/cmd.exe") : "sh";
    const args = win
      ? ["/d", "/v:off", "/s", "/c", '""' + script + '.cmd" trust "' + path.join(dir, input) + '" --json"']
      : [script + ".sh", "trust", path.join(dir, input), "--json"];
    const r = spawnSync(exe, args, {
      encoding: "utf8", windowsVerbatimArguments: win, windowsHide: true,
      env: { ...process.env, CI: "true", OFGUI_ALLOWLIST: "" },
    });
    assert.equal(r.status, success ? 0 : 1, r.stderr + r.stdout);
    const result = JSON.parse(r.stdout);
    if (!success) return result.error;
    assert.ok(result.plugins.every((p) => !p.trusted));
    return result.plugins.map((p) => p.name);
  }
  return { config, trust };
}

test("settings 配置优先，自动发现发布回调并排除编辑器插件", (t) => {
  const { config, trust } = fixture(t);
  config({ enabled: [] }, "ofgui.json");
  config({ enabled: "all", excluded: ["EditorOnly", "PreviewOnly"] });
  for (const input of [".", "Game.fairy", "settings/ofgui.json"])
    assert.deepEqual(trust(input), ["Bindings", "NewPlugin"]);
});

test("兼容旧配置、动态入口、禁用插件和相对工程路径", (t) => {
  const { config, trust } = fixture(t);
  config({ enabled: ["Inspector"] }, "ofgui.json");
  assert.deepEqual(trust(), ["Inspector"]);
  config({ enabled: [] });
  assert.deepEqual(trust(), []);
  config({ enabled: ["Bindings", "Inspector"], excluded: ["Inspector"] }, undefined, "../Game.fairy");
  assert.deepEqual(trust(), ["Bindings"]);
  config({ excluded: ["NewPlugin"] });
  assert.deepEqual(trust(), ["Bindings", "EditorOnly", "PreviewOnly"]);
});

test("none 默认不选插件，included 仅添加指定目录，excluded 优先", (t) => {
  const { config, trust } = fixture(t);
  config({ enabled: "none" });
  assert.deepEqual(trust(), []);
  config({ enabled: "none", included: ["Bindings", "Bindings"] });
  assert.deepEqual(trust(), ["Bindings"]);
  config({ enabled: "none", included: ["Bindings", "Inspector"], excluded: ["Bindings"] });
  assert.deepEqual(trust(), ["Inspector"]);
  config({ enabled: "none", included: ["Missing"], excluded: ["Missing"] });
  assert.deepEqual(trust(), []);
});

test("included 可补充自动发现和旧版数组中的动态入口", (t) => {
  const { config, trust } = fixture(t);
  config({ enabled: "all", included: ["Inspector", "Bindings"], excluded: ["EditorOnly", "PreviewOnly"] });
  assert.deepEqual(trust(), ["Bindings", "Inspector", "NewPlugin"]);
  config({ enabled: ["Bindings"], included: ["Inspector"] });
  assert.deepEqual(trust(), ["Bindings", "Inspector"]);
});

test("无效配置不能静默扩大插件范围", (t) => {
  const { config, trust } = fixture(t);
  config({ enabled: "ALL" });
  assert.match(trust(".", false), /plugins\.enabled/);
  config({ enabled: "all", excluded: "EditorOnly" });
  assert.match(trust(".", false), /plugins\.excluded/);
  config({ enabled: "none", included: "Bindings" });
  assert.match(trust(".", false), /plugins\.included/);
  config({ enabled: "none", included: [null] });
  assert.match(trust(".", false), /plugins\.included/);
  config({ enabled: "none", included: ["Missing"] });
  assert.match(trust(".", false), /main\.lua/);
});
