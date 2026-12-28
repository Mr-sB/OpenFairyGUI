$ErrorActionPreference = "Stop"
$saveOptions = $env:NODE_OPTIONS
$savePath = $env:NODE_PATH
function Test-OfguiNode([string] $Exe) {
  if (!$Exe -or !(Test-Path -LiteralPath $Exe -PathType Leaf)) { return $false }
  & $Exe -e 'process.exit(+!(process.versions.node.split(String.fromCharCode(46))[0]==24 && process.arch==process.argv[1]))' x64
  return $LASTEXITCODE -eq 0
}
try {
  $env:NODE_OPTIONS = $null
  $env:NODE_PATH = $null
  $node = $env:FGUI_NODE
  if (!$node) { $node = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source }
  if (!(Test-OfguiNode $node)) {
    $base = Join-Path $HOME '.local\share\ofgui\runtime'
    $name = 'node-v24.24.0-win-x64'
    $target = Join-Path $base $name
    $node = Join-Path $target 'node.exe'
    if (!(Test-OfguiNode $node)) {
      $tmp = Join-Path $base ([guid]::NewGuid().ToString())
      New-Item -ItemType Directory -Force -Path $tmp | Out-Null
      try {
        $zip = Join-Path $tmp 'node.zip'
        if ($env:OFGUI_NODE_ARCHIVE) { Copy-Item -LiteralPath $env:OFGUI_NODE_ARCHIVE -Destination $zip }
        else { Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v24.24.0/$name.zip" -OutFile $zip }
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash -ne '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc') { throw 'Node.js SHA-256 mismatch' }
        Expand-Archive -LiteralPath $zip -DestinationPath $tmp
        if (!(Test-Path -LiteralPath $target)) {
          try { [IO.Directory]::Move((Join-Path $tmp $name), $target) }
          catch { if (!(Test-OfguiNode $node)) { throw } }
        }
        if (!(Test-OfguiNode $node)) { throw 'Node.js 24 x64 required' }
      } finally { Remove-Item -LiteralPath $tmp -Recurse -Force }
    }
  }
  # Windows PowerShell 5.1 重定向 stderr 时可能把等待提示当成终止错误。原生命令以退出码为准。
  $ErrorActionPreference = 'Continue'
  & $node --no-global-search-paths (Join-Path $PSScriptRoot 'ofgui.cjs') @args
  if (!$? -and !$LASTEXITCODE) { $code = 1 } else { $code = $LASTEXITCODE }
} finally {
  $ErrorActionPreference = 'Stop'
  $env:NODE_OPTIONS = $saveOptions
  $env:NODE_PATH = $savePath
}
exit $code
