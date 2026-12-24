#!/bin/sh
set -eu
umask 077
unset NODE_OPTIONS NODE_PATH
here=$(CDPATH='' cd "$(dirname "$0")" && pwd)
case "$(uname -s)/$(uname -m)" in
 Darwin/arm64) arch=darwin-arm64; hash=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
 Linux/x86_64) arch=linux-x64; hash=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 ;;
 *) echo '仅支持 Apple Silicon 和 Linux glibc x64，Windows 请使用 bootstrap.ps1' >&2; exit 1 ;;
esac
valid() { [ -x "$1" ] && "$1" -e 'process.exit(+!(process.versions.node.startsWith("24.") && process.platform+"-"+process.arch===process.argv[1]))' "$arch"; }
node=${FGUI_NODE:-$(command -v node || true)}
if ! valid "$node"; then
  ver=v24.24.0
  dir="$HOME/.local/share/ofgui/runtime"
  name=node-$ver-$arch
  node="$dir/$name/bin/node"
  if ! valid "$node"; then
    mkdir -p "$dir"
    tmp=$(mktemp -d "$dir/.node.XXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    if [ -n "${OFGUI_NODE_ARCHIVE:-}" ]; then cp "$OFGUI_NODE_ARCHIVE" "$tmp/node.tgz"
    else curl -q -fsSL --proto '=https' --retry 2 --max-time 360 "https://nodejs.org/dist/$ver/$name.tar.gz" -o "$tmp/node.tgz"; fi
    if command -v sha256sum >/dev/null; then sum=$(sha256sum "$tmp/node.tgz")
    else sum=$(shasum -a 256 "$tmp/node.tgz"); fi
    [ "${sum%% *}" = "$hash" ] || { echo 'Node.js 校验失败' >&2; exit 1; }
    tar -xzf "$tmp/node.tgz" -C "$tmp" "$name/bin/node" "$name/LICENSE"
    valid "$tmp/$name/bin/node"
    if mkdir "$dir/$name.lock" 2>/dev/null; then
      if [ ! -e "$dir/$name" ]; then mv "$tmp/$name" "$dir/"; fi
      rmdir "$dir/$name.lock"
    else sleep 1; fi
    valid "$node" || { echo '请检查缓存中的 Node.js' >&2; exit 1; }
    rm -rf "$tmp"
    trap - EXIT
  fi
fi
exec "$node" --no-global-search-paths "$here/ofgui.cjs" "$@"
