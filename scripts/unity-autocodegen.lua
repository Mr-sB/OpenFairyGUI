-- Minimal POSIX host for the trusted AutoCodeGen plugin. The plugin reads XML
-- for member metadata and owns the output paths, registration and cache.
local base = arg[1]
PluginPath = base .. "/plugins/AutoCodeGen"
local function list() return { Count = 0, Length = 0 } end
local function add(t, value)
    t[t.Count] = value
    t.Count = t.Count + 1
    t.Length = t.Count
end
local packages, dirs, files = list(), list(), {}
local pkg
for line in io.lines() do
    local tag, id, name, exported, file = line:match("^(%w)\t([^\t]+)\t([^\t]+)\t?(%d?)\t?(.*)$")
    if tag == "P" then
        pkg = { name = name, id = id, items = list(), classes = list() }
        add(packages, pkg)
        add(dirs, base .. "/assets/" .. name)
    elseif tag == "M" then
        local members = pkg.classes[pkg.classes.Count - 1].members
        table.insert(members, {name = name, type = id})
    else
        assert(tag == "C" and pkg and file ~= "", "Invalid component record")
        local folder = file:sub(#pkg.name + 8, -#name - 5)
        local item = { name = name, id = id, exported = exported == "1", type = "Component",
                       owner = pkg, file = name .. ".xml", path = folder, branch = "" }
        add(pkg.items, item)
        local full = base .. "/" .. file
        local xml = assert(io.open(full, "rb"))
        local ext = xml:read("*a"):match('<component[^>]-extention="([%a]+)"')
        xml:close()
        add(pkg.classes, { resName = name, res = item, members = {}, superClassName = "FairyGUI.G" .. (ext or "Component") })
        local key = name .. ".xml"
        files[key] = files[key] or {}
        table.insert(files[key], full)
    end
end
local function exists(path)
    local f = io.open(path, "rb")
    if f then f:close() end
    return f ~= nil
end
-- Index existing bindings once, including files moved between packages.
local function quote(path) return "'" .. path:gsub("'", "'\\''") .. "'" end
local config = dofile(PluginPath .. "/Config.lua")
local output = base:match("^(.+)/[^/]+$") .. "/" .. config.FGUI_CODE_OUTPUT_PATH
assert(not output:find("/%.%./") and not output:find("[\r\n]"))
local scan = assert(io.popen("if test -d " .. quote(output) .. "; then find " .. quote(output) .. " -type f -name '*.cs' -print0; fi"))
for file in scan:read("*a"):gmatch("[^%z]+") do
    local key = file:match("([^/]+)$")
    files[key] = files[key] or {}
    table.insert(files[key], file)
end
assert(scan:close())
-- GetFiles already supplies the recursive index. Avoid the plugin's shell fallback.
io.popen = nil
local directory = {}
function directory.GetDirectories(path)
    assert(path == base .. "/assets")
    return dirs
end
function directory.GetFiles(path, name)
    local result = list()
    local prefix = path:gsub("/+$", "") .. "/"
    for _, file in ipairs(files[name] or {}) do
        if file:sub(1, #prefix) == prefix then add(result, file) end
    end
    return result
end
local created = {}
function directory.CreateDirectory(path)
    if created[path] then return end
    assert(path:sub(1,1) == "/" and not path:find("/%.%./"))
    assert(os.execute("mkdir -p " .. quote(path)))
    created[path] = true
end
local function timer()
    local start = os.clock()
    return { Elapsed = setmetatable({}, { __index = function() return (os.clock() - start) * 1000 end }) }
end
CS = { System = { IO = { Directory = directory, File = { Exists = exists }, SearchOption = { AllDirectories = 1 } },
                 Diagnostics = { Stopwatch = { StartNew = timer } } } }
local function noop() end
local menu = { AddItem = noop, RemoveItem = noop, GetSubMenu = function(self) return self end }
App = { project = { basePath = base, allPackages = packages }, menu = menu,
        libView = { contextMenu = menu }, onProjectClosed = noop }
local failure
function fprint(message)
    print(message)
    if message:find("ERROR:") or message:find("Generation failed") then failure = message end
end
dofile(PluginPath .. "/main.lua")
for i = 0, packages.Count - 1 do
    local current = packages[i]
    -- Resource lookup follows package.xml declaration order, while editor
    -- classes are collected in ID order. Duplicate names rely on this distinction.
    local sorted = {}
    for j = 0, current.classes.Count - 1 do sorted[j + 1] = current.classes[j] end
    table.sort(sorted, function(a, b) return a.res.id < b.res.id end)
    local classes = list()
    for _, class in ipairs(sorted) do add(classes, class) end
    onPublish({ pkg = current, CollectClasses = function() return classes end })
    if failure then error(failure) end
end
if onDestroy then onDestroy() end
