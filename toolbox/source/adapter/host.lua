package.path = ""
package.cpath = ""
-- 已授权 Lua 发布插件的最小宿主，包上下文完整，回调仅针对所选包。
local base = arg[1]
PluginPath = base .. "/plugins/" .. arg[2]
local chosen = {}
for i=3,#arg do chosen[arg[i]]=true end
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
-- 只允许宿主构造的目录索引命令，插件本身不需要 shell。
local popen=io.popen
io.popen=nil
os.execute=nil
package.loadlib=nil
local win=package.config:sub(1,1)==string.char(92)
local function index(root)
    if root:find("[\n\r]") then error("invalid path") end
    local command
    if win then
        assert(not root:find('[%%!^&|<>"()]'), "unsupported Windows path")
        command='dir /s /b /a:-d "'..root:gsub("/",string.char(92))..'\\*.cs" 2>nul'
    else
        local q="'"..root:gsub("'","'\\''").."'"
        command='if test -d '..q..'; then find '..q.." -type f -name '*.cs' -print; fi"
    end
    local scan=assert(popen(command))
    for file in scan:lines() do
        file=file:gsub(string.char(92),"/")
        local key=file:match("([^/]+)$")
        if key then files[key]=files[key] or {}; table.insert(files[key],file) end
    end
    scan:close()
end
local indexed={}
local function prepare(path)
    if not indexed[path] then index(path); indexed[path]=true end
end
local directory={}
function directory.GetDirectories(path)
    assert(path==base.."/assets","unsupported directory query")
    return dirs
end
function directory.GetFiles(path,name)
    if name:sub(-3)==".cs" then prepare(path) end
    local result=list()
    local prefix=path:gsub("/+$","").."/"
    for _,file in ipairs(files[name] or {}) do
        if file:sub(1,#prefix)==prefix then add(result,file) end
    end
    return result
end
local created={}
function directory.CreateDirectory(path)
    path=path:gsub(string.char(92),"/")
    assert((path:match("^/") or path:match("^[A-Za-z]:/")) and not (path.."/"):find("/%.%./"))
    local cur=path:match("^[A-Za-z]:") or ""
    for part in path:sub(#cur+1):gmatch("[^/]+") do
        cur=cur.."/"..part
        if not created[cur] then ofgui_mkdir(cur); created[cur]=true end
    end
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
local plugin=dofile(PluginPath .. "/main.lua")
if type(plugin)=="table" then
    onPublish=plugin.onPublish or onPublish
    onDestroy=plugin.onDestroy or onDestroy
end
assert(type(onPublish)=="function","main.lua must provide onPublish")
for i = 0, packages.Count - 1 do
    local current = packages[i]
    if chosen[current.name] then
    -- Resource lookup follows package.xml declaration order, while editor
    -- classes are collected in ID order. Duplicate names rely on this distinction.
    local sorted = {}
    for j = 0, current.classes.Count - 1 do sorted[j + 1] = current.classes[j] end
    table.sort(sorted, function(a, b) return a.res.id < b.res.id end)
    local classes = list()
    for _, class in ipairs(sorted) do add(classes, class) end
    assert(onPublish({ pkg = current, CollectClasses = function() return classes end }) ~= false, "onPublish failed")
    if failure then error(failure) end
    end
end
if onDestroy then onDestroy() end
