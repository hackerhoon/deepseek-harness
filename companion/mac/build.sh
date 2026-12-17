#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ "${1:-}" != "--public" ]]; then
  source ../prepare.sh
  "$SSL" x509 -in "$STATE/root.crt" -outform DER -out "$STATE/root.der"
fi
DEST="${OUT:?}/DSH 한국어.app"
P="$DEST/Contents"
mkdir -p "$P/MacOS" "$P/Resources"
swiftc -target arm64-apple-macosx14.0 -file-prefix-map "$PWD"=/dsh main.swift -o "$P/MacOS/DSHKorea" -framework Cocoa -framework WebKit -framework Security -O
cp -p "$(command -v node)" "$P/Resources/node"
cat > "$P/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>DSHKorea</string>
<key>CFBundleIdentifier</key><string>local.dsh.korea.mac</string>
<key>CFBundleDisplayName</key><string>DSH 한국어</string>
<key>CFBundleName</key><string>DSH 한국어</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.2.0</string>
<key>CFBundleVersion</key><string>5</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>CFBundleDevelopmentRegion</key><string>ko</string>
</dict></plist>
PLIST
mkdir -p "$OUT/icon.iconset"
for size in 16 32 128 256 512;do
  sips -z "$size" "$size" ../../apps/web/dist/icon-512.png --out "$OUT/icon.iconset/icon_${size}x${size}.png" >/dev/null
  sips -z "$((size*2))" "$((size*2))" ../../apps/web/dist/icon-512.png --out "$OUT/icon.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$OUT/icon.iconset" -o "$P/Resources/AppIcon.icns"
codesign --force --sign - "$DEST"
codesign --verify --deep --strict "$DEST"
