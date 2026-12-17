#!/bin/bash
# Produce one local menu-bar app. Project and materials paths stay outside source control.
set -euo pipefail
src="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$src/../.." && pwd)"
target="${1:?Provide a new .app path}"
node="$(command -v node)"
[[ "$target" == *.app && ! -e "$target" && -x "$node" && -f "$root/app/dist/app.js" ]]
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
bundle="$tmp/枝间.app"
contents="$bundle/Contents"
res="$contents/Resources"
icons="$tmp/Branch.iconset"
mkdir -p "$contents/MacOS" "$res" "$icons"
compile() {
  /usr/bin/clang -mmacosx-version-min=13.0 -fobjc-arc -O2 -framework Cocoa -framework CoreGraphics "$@"
}
compile "$src/Launcher.m" -o "$contents/MacOS/枝间"
compile "$src/Icon.m" -o "$tmp/render"
for n in 16 32 128 256 512; do
  "$tmp/render" "$n" "$icons/icon_${n}x${n}.png"
  "$tmp/render" "$((n * 2))" "$icons/icon_${n}x${n}@2x.png"
done
"$tmp/render" 18 "$res/Branch.png" menu
"$tmp/render" 36 "$res/Branch@2x.png" menu
/usr/bin/iconutil -c icns "$icons" -o "$res/Zhijian.icns"
plist="$contents/Info.plist"
/usr/bin/plutil -create xml1 "$plist"
put(){ /usr/bin/plutil -insert "$1" -string "$2" "$plist"; }
put CFBundleExecutable 枝间
put CFBundleIdentifier local.zhijian.tree
put CFBundleDisplayName '枝间'
put CFBundleName '枝间'
put CFBundleDevelopmentRegion zh_CN
put CFBundleShortVersionString '0.1.0'
put CFBundleVersion '1'
put CFBundleIconFile Zhijian.icns
put CFBundlePackageType APPL
put LSMinimumSystemVersion '13.0'
# Install only compiled code, the offline guide and a synthetic example.
mkdir -p "$res/app/dist/webview"
cp "$root/app/zhijian.mjs" "$root/app/instance.cjs" "$res/app/"
cp "$root/app/dist/app.js" "$res/app/dist/"
cp "$root/app/dist/webview/index.js" "$root/app/dist/webview/index.css" "$res/app/dist/webview/"
mkdir -p "$res/Licenses"
cp "$root/LICENSE" "$res/Licenses/LICENSE"
cp "$root/extension/LICENSE" "$res/Licenses/extension-MIT.txt"
cp "$root/TRADEMARK.md" "$res/Licenses/TRADEMARK.md"
cp "$src/Guide.html" "$res/快速上手.html"
cp "$root/docs/preview.png" "$res/preview.png"
cp "$root/THIRD_PARTY.md" "$res/Licenses/"
cp "$root/ATTRIBUTION.md" "$res/Licenses/"
put AFNode "$node"
/usr/bin/plutil -insert LSUIElement -bool YES "$plist"
/usr/bin/plutil -insert NSHighResolutionCapable -bool YES "$plist"
/usr/bin/codesign --force --sign - --timestamp=none "$bundle"
/usr/bin/codesign --verify --strict "$bundle"
mv "$bundle" "$target"
