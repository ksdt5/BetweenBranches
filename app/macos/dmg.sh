#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
version="$(node -p 'require("./package.json").version')"
app=app/dist/枝间.app
output="app/dist/Zhijian-$version-macOS-universal.dmg"
[[ -d "$app" && ! -e "$output" ]]
[[ "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" == "$version" ]]
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/disk"
ditto --noextattr --norsrc "$app" "$tmp/disk/枝间.app"
codesign --verify --deep --strict --all-architectures "$tmp/disk/枝间.app"
ln -s /Applications "$tmp/disk/Applications"
cp app/macos/Install.txt "$tmp/disk/安装说明.txt"
if diskutil image create from --help 2>&1 | grep -q -- '--volumeName'; then
  diskutil image create from --format UDZO --volumeName 枝间 "$tmp/disk" "$tmp/image.dmg"
else
  hdiutil create -format UDZO -fs HFS+ -volname 枝间 -nospotlight -srcowners off \
    -srcfolder "$tmp/disk" "$tmp/image.dmg"
fi
hdiutil verify -quiet "$tmp/image.dmg"
mv "$tmp/image.dmg" "$output"
(cd app/dist && shasum -a 256 "$(basename "$output")" > SHA256SUMS.txt)
