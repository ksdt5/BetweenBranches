#!/bin/bash
# Build a self-contained Universal 2 app. Extract the verified pkg without installing it.
set -euo pipefail
src="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$src/../.." && pwd)"
target="${1:?Provide a new .app path}"
version="$(node -p 'require(process.argv[1]).version' "$root/package.json")"
[[ "$target" == *.app && ! -e "$target" && -f "$root/app/dist/app.js" ]]
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
runtime=node-v24.24.0.pkg
sha=da6b2823d4f2684b95e1073151cb21f7efa3ecacf03f0f0a7b179fc7f69cc0de
if [[ -n "${ZHIJIAN_NODE_PKG:-}" ]]; then
  cp "$ZHIJIAN_NODE_PKG" "$tmp/$runtime"
else
  curl -qfsSL --proto '=https' --retry 2 "https://nodejs.org/dist/v24.24.0/$runtime" -o "$tmp/$runtime"
fi
(cd "$tmp" && echo "$sha  $runtime" | shasum -a 256 -c -)
/usr/sbin/pkgutil --check-signature "$tmp/$runtime" >/dev/null
/usr/sbin/pkgutil --expand-full "$tmp/$runtime" "$tmp/expanded"
node="$tmp/expanded/$runtime/Payload/usr/local/bin/node"
/usr/bin/codesign --verify --strict --all-architectures "$node"
archs=" $(/usr/bin/lipo -archs "$node") "
[[ "$archs" == *" arm64 "* && "$archs" == *" x86_64 "* ]]
[[ "$("$node" --version)" == v24.24.0 ]]

bundle="$tmp/枝间.app"
contents="$bundle/Contents"
res="$contents/Resources"
icons="$tmp/Branch.iconset"
mkdir -p "$contents/Helpers" "$contents/MacOS" "$res" "$icons"
compile() {
  /usr/bin/clang -mmacosx-version-min=13.5 -fobjc-arc -O2 -framework Cocoa -framework CoreGraphics "$@"
}
compile -arch arm64 -arch x86_64 "$src/Launcher.m" -o "$contents/MacOS/枝间"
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
put CFBundleShortVersionString "$version"
put CFBundleVersion '3'
put CFBundleIconFile Zhijian.icns
put CFBundlePackageType APPL
put LSMinimumSystemVersion '13.5'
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
cp "$tmp/expanded/Resources/license.rtf" "$res/Licenses/Node.js.rtf"
cp "$node" "$contents/Helpers/node"
chmod 755 "$contents/Helpers/node"
/usr/bin/plutil -insert LSUIElement -bool YES "$plist"
/usr/bin/plutil -insert NSHighResolutionCapable -bool YES "$plist"
/usr/bin/codesign --force --sign - --timestamp=none "$bundle"
/usr/bin/codesign --verify --deep --strict --all-architectures "$bundle"
mv "$bundle" "$target"
