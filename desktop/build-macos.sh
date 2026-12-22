#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/.."
project=$PWD
if [[ "$(uname -s)/$(uname -m)" != Darwin/arm64 ]]; then
  echo "请在 Apple 芯片 Mac 上构建。" >&2
  exit 1
fi

# Keep the app's designated requirement stable so macOS can reuse folder consent.
signer=${WECHAT_EDITOR_SIGN_IDENTITY:-}
mode=${1:-local}
case "$mode" in
  local) certificate_prefix="Apple Development:" ;;
  --release)
    certificate_prefix="Developer ID Application:"
    : "${WECHAT_NOTARY_PROFILE:?请指定已存入钥匙串的公证凭据名称}"
    ;;
  *) echo "用法：$0 [--release]" >&2; exit 2 ;;
esac
identities=$(security find-identity -v -p codesigning | awk -v prefix="\"$certificate_prefix" 'index($0,prefix) {print $2}')
if [[ -z "$signer" ]]; then
  signer="$identities"
fi
if [[ -z "$signer" || "$signer" == "-" || "$signer" == *$'\n'* ]]; then
  echo "请用 WECHAT_EDITOR_SIGN_IDENTITY 指定一个有效的开发者签名身份。" >&2
  exit 1
fi

if [[ "$mode" == --release ]] && ! grep -Fqx -- "$signer" <<<"$identities"; then
  echo "分发构建需要有效的 Developer ID Application 证书指纹及匹配的私钥。" >&2
  exit 1
fi

# Pin the official Node archive checksum obtained from the release's SHASUMS256.txt.
version=v24.22.3
archive="node-$version-darwin-arm64.tar.gz"
digest=ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd
cache="$HOME/Library/Caches/local.wechat-article-editor.build"
dist="$project/dist"
mkdir -p "$dist" "$cache"
stage=$(mktemp -d "$dist/.build.XXXXXXXX")
trap 'rm -r "$stage"' EXIT

verify_archive() { [[ "$(shasum -a 256 "$1" | cut -d' ' -f1)" == "$digest" ]]; }
if ! [[ -f "$cache/$archive" ]] || ! verify_archive "$cache/$archive"; then
  curl --proto '=https' --tlsv1.2 --fail --show-error --silent --location --retry 2 \
    "https://nodejs.org/dist/$version/$archive" -o "$stage/$archive"
  verify_archive "$stage/$archive" || { echo "Node 发行包的 SHA-256 校验失败。" >&2; exit 1; }
  mv "$stage/$archive" "$cache/$archive"
fi

tar -xzf "$cache/$archive" -C "$stage"
toolchain="$stage/node-$version-darwin-arm64"
export PATH="$toolchain/bin:/usr/bin:/bin:/usr/sbin:/sbin"
appname=公众号编辑器.app
app="$stage/payload/$appname"
contents="$app/Contents"
resources="$contents/Resources"
editor="$resources/editor"
mkdir -p "$contents/MacOS" "$resources/runtime/bin" "$editor"/{lib,web,web/dist,desktop}
cp desktop/Info.plist "$contents/"
cp desktop/AppIcon.icns desktop/ThirdPartyNotices.txt "$resources/"
cp "$toolchain/bin/node" "$resources/runtime/bin/"
cp "$toolchain/LICENSE" "$resources/runtime/"
# Only distributable resources enter the app, never a working project directory.
cp package.json package-lock.json cli.mjs mcp.mjs server.mjs AI调用.md 配置公众号.command "$editor/"
cp lib/{connection-check,wechat-egress,html-style,html-import,article,article-templates,effects,paragraph-styles,profile,runtime,studio,wechat}.mjs "$editor/lib/"
cp web/{index.html,canvas.html,canvas.css,canvas.js,template-photo.svg,editor.js,editor.css,doc-model.js,doc-view.js} "$editor/web/"
"$project/node_modules/.bin/esbuild" web/src/writer.js --bundle --minify --format=iife --target=es2022 --outfile="$editor/web/dist/writer.js"
cp desktop/{service.mjs,guide.css,使用指南.md} "$editor/desktop/"
cp desktop/使用指南.md "$stage/payload/"

(cd "$editor" && "$toolchain/bin/node" "$toolchain/lib/node_modules/npm/bin/npm-cli.js" ci \
   --omit=dev --include=optional --ignore-scripts --prefer-offline --no-audit --no-fund)
xcrun clang -O2 -Wall -Wextra -Werror -target arm64-apple-macos14.0 desktop/cli-launcher.c \
  -o "$contents/MacOS/wechat-article"
xcrun swiftc -parse-as-library -O -target arm64-apple-macos14.0 desktop/*.swift \
  -framework AppKit -framework SwiftUI -framework WebKit -framework Security -framework UniformTypeIdentifiers \
  -o "$contents/MacOS/WechatArticleEditor"

# Retain Node's upstream signature and check the arm64 native runtime before sealing the bundle.
plutil -lint "$contents/Info.plist"
codesign --verify --strict "$resources/runtime/bin/node"
flags=(--force --sign "$signer" --timestamp=none)
if [[ "$mode" == --release ]]; then
  flags=(--force --sign "$signer" --options runtime --timestamp)
  while IFS= read -r -d '' native; do
    codesign "${flags[@]}" "$native"
  done < <(find "$editor/node_modules" -type f \( -name '*.node' -o -name '*.dylib' \) -print0)
  # V8 uses executable JIT memory. Native add-ons above share our team signature.
  codesign "${flags[@]}" --entitlements "$project/desktop/node-release.plist" "$resources/runtime/bin/node"
fi
codesign "${flags[@]}" "$contents/MacOS/wechat-article"
codesign "${flags[@]}" "$app"
codesign --verify --deep --strict --verbose=2 "$app"
(cd "$editor" && "$resources/runtime/bin/node" --input-type=module -e '
  import sharp from "sharp";
  import { DatabaseSync } from "node:sqlite";
  import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
  const pixels = await sharp({create:{width:2,height:2,channels:3,background:"white"}}).png().toBuffer();
  if (!pixels.length || !new DatabaseSync(":memory:").prepare("select 1 as ok").get().ok || !McpServer) process.exit(1);
')
"$contents/MacOS/wechat-article" catalog >/dev/null

# Test the exact bundled Node service and WebKit assets before creating an installer.
echo "验收 App 包内正文编辑、分隔线删除、撤销与保存重开…"
WX_PACKAGED_RESOURCES="$resources" "$toolchain/bin/node" --test \
  --test-name-pattern='embedded canvas (restores|converts the empty|selects and deletes|places dropped pictures|preserves|keeps the insertion|formats|aligns|deletes)' test/editor-input.test.mjs

ln -s /Applications "$stage/payload/Applications"
image=公众号编辑器-macOS-arm64.dmg
hdiutil create -quiet -volname "公众号编辑器" -fs HFS+ -srcfolder "$stage/payload" -format UDZO "$stage/$image"
hdiutil verify -quiet "$stage/$image"
if [[ "$mode" == --release ]]; then
  codesign --force --sign "$signer" --timestamp "$stage/$image"
else
  codesign --force --sign "$signer" --timestamp=none "$stage/$image"
fi
codesign --verify --strict "$stage/$image"
if [[ "$mode" == --release ]]; then
  xcrun notarytool submit "$stage/$image" --keychain-profile "$WECHAT_NOTARY_PROFILE" --wait --output-format json > "$stage/notary.json"
  cat "$stage/notary.json"
  [[ "$(plutil -extract status raw "$stage/notary.json")" == Accepted ]]
  xcrun stapler staple "$stage/$image"
  xcrun stapler validate "$stage/$image"
  spctl --assess --type open --context context:primary-signature "$stage/$image"
  mkdir -p "$dist/release"
  dist="$dist/release"
fi
mv "$stage/$image" "$dist/$image"
printf '安装包：%s\n' "$dist/$image"
