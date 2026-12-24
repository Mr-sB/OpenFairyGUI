#!/bin/bash
set -eu
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$2"
out=$(cd "$2" && pwd)
cd "$1"
files=()
for f in *.c; do
 case "$f" in lua.c|luac.c|linit.c) continue;; esac
 files+=("$f")
done
files+=("$here/host.c")
clang -std=gnu11 -I. -DLUA_USE_POSIX -O2 -arch arm64 -mmacosx-version-min=13.5 "${files[@]}" lua.c -o "$out/darwin-arm64"
zig cc -std=gnu11 -I. -DLUA_USE_POSIX -O2 -s -target x86_64-linux-gnu.2.28 "${files[@]}" lua.c -o "$out/linux-x64" -lm
zig cc -std=gnu11 -I. -O2 -s -target x86_64-windows-gnu -municode "${files[@]}" "$here/windows.c" -o "$out/win32-x64.exe"
