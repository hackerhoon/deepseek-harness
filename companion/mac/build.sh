#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

BUNDLE_ID="local.dsh.korea.mac"
APP_NAME="DSH 한국어.app"
BASE_SHORT_VERSION="1.2.1"
BASE_BUILD_VERSION="6"
STATE="$HOME/Library/Application Support/DSH Korea"
SSL=/opt/homebrew/opt/openssl@3/bin/openssl
[ -x "$SSL" ] || SSL="$(command -v openssl)"
PYTHON=/opt/homebrew/bin/python3
[ -x "$PYTHON" ] || PYTHON="$(command -v python3)"

PUBLIC=false
DEST="${DSH_MAC_APP_PATH:-/Applications/$APP_NAME}"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --public)
      PUBLIC=true
      shift
      ;;
    --app)
      [ "$#" -ge 2 ] || { echo "Missing path after --app" >&2; exit 2; }
      DEST="$2"
      shift 2
      ;;
    --out-dir)
      [ "$#" -ge 2 ] || { echo "Missing directory after --out-dir" >&2; exit 2; }
      DEST="${2%/}/$APP_NAME"
      shift 2
      ;;
    *)
      echo "Usage: bash companion/mac/build.sh [--public | --app <path/to/DSH 한국어.app> | --out-dir <dir>]" >&2
      exit 2
      ;;
  esac
done

if $PUBLIC; then
  DEST="${OUT:?}/$APP_NAME"
fi

case "$DEST" in
  *.app) ;;
  *) echo "대상 경로는 .app 번들이어야 합니다: $DEST" >&2; exit 2 ;;
esac

if ! $PUBLIC; then
  if [ ! -s "$STATE/root.crt" ]; then
    source ../prepare.sh
  else
    mkdir -p "$STATE" "$HOME/DSH Workspace"
  fi
  (umask 077 && "$SSL" x509 -in "$STATE/root.crt" -outform DER -out "$STATE/root.der")
fi

if [ -e "$DEST" ]; then
  EXISTING_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$DEST/Contents/Info.plist" 2>/dev/null || true)"
  if [ "$EXISTING_ID" != "$BUNDLE_ID" ]; then
    echo "기존 앱($DEST)의 번들 ID가 $BUNDLE_ID 가 아닙니다 ($EXISTING_ID). 안전을 위해 중단합니다." >&2
    exit 1
  fi
fi

NODE_BIN=""
for candidate in \
  "$STATE/toolchain/bin/node" \
  "$DEST/Contents/Resources/node" \
  "$(command -v node 2>/dev/null || true)"; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    NODE_BIN="$candidate"
    break
  fi
done
if [ -z "$NODE_BIN" ]; then
  echo "Node.js 실행 파일을 찾을 수 없습니다." >&2
  exit 1
fi

LAUNCHER_HASH="$("$PYTHON" launcher_hash.py .)"
BUILD_VERSION="$BASE_BUILD_VERSION"
if ! $PUBLIC && [ -f "$DEST/Contents/Info.plist" ]; then
  EXISTING_BUILD="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$DEST/Contents/Info.plist" 2>/dev/null || echo 0)"
  EXISTING_HASH="$(/usr/libexec/PlistBuddy -c 'Print :DSHLauncherHash' "$DEST/Contents/Info.plist" 2>/dev/null || true)"
  if [[ "$EXISTING_BUILD" =~ ^[0-9]+$ ]]; then
    if [ "$EXISTING_HASH" = "$LAUNCHER_HASH" ] && [ "$EXISTING_BUILD" -ge "$BUILD_VERSION" ]; then
      BUILD_VERSION="$EXISTING_BUILD"
    elif [ "$EXISTING_BUILD" -ge "$BUILD_VERSION" ]; then
      BUILD_VERSION="$((EXISTING_BUILD + 1))"
    fi
  fi
fi

TEMP="$(mktemp -d)"
NEXT=""
BACKUP=""
cleanup() {
  rm -rf -- "$TEMP"
  if [ -n "$NEXT" ] && [ -e "$NEXT" ]; then
    rm -rf -- "$NEXT"
  fi
}
trap cleanup EXIT

STAGE="$TEMP/$APP_NAME"
P="$STAGE/Contents"
mkdir -p "$P/MacOS" "$P/Resources"
swiftc -target arm64-apple-macosx14.0 -file-prefix-map "$PWD"=/dsh main.swift -o "$P/MacOS/DSHKorea" -framework Cocoa -framework WebKit -framework Security -O
cp -p "$NODE_BIN" "$P/Resources/node"

ICON_PNG=""
if [ -n "${DSH_ICON_SOURCE:-}" ] && [ -f "$DSH_ICON_SOURCE" ]; then
  ICON_PNG="$DSH_ICON_SOURCE"
elif [ -f "../../apps/web/dist/icon-512.png" ]; then
  ICON_PNG="../../apps/web/dist/icon-512.png"
elif ! $PUBLIC && [ -f "$STATE/updates/selected.json" ]; then
  ACTIVE_REV="$("$PYTHON" -c 'import json,sys; print(json.load(open(sys.argv[1])).get("active",""))' "$STATE/updates/selected.json" 2>/dev/null || true)"
  if [ -n "$ACTIVE_REV" ] && [ -f "$STATE/updates/versions/$ACTIVE_REV/apps/web/dist/icon-512.png" ]; then
    ICON_PNG="$STATE/updates/versions/$ACTIVE_REV/apps/web/dist/icon-512.png"
  fi
fi

if [ -n "$ICON_PNG" ]; then
  mkdir -p "$TEMP/icon.iconset"
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" "$ICON_PNG" --out "$TEMP/icon.iconset/icon_${size}x${size}.png" >/dev/null
    sips -z "$((size*2))" "$((size*2))" "$ICON_PNG" --out "$TEMP/icon.iconset/icon_${size}x${size}@2x.png" >/dev/null
  done
  iconutil -c icns "$TEMP/icon.iconset" -o "$P/Resources/AppIcon.icns"
elif [ -f "$DEST/Contents/Resources/AppIcon.icns" ]; then
  cp -p "$DEST/Contents/Resources/AppIcon.icns" "$P/Resources/AppIcon.icns"
else
  echo "앱 아이콘 원본(apps/web/dist/icon-512.png)을 찾을 수 없습니다." >&2
  exit 1
fi

cat > "$P/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>DSHKorea</string>
<key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
<key>CFBundleDisplayName</key><string>DSH 한국어</string>
<key>CFBundleName</key><string>DSH 한국어</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$BASE_SHORT_VERSION</string>
<key>CFBundleVersion</key><string>$BUILD_VERSION</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>DSHLauncherHash</key><string>$LAUNCHER_HASH</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>CFBundleDevelopmentRegion</key><string>ko</string>
</dict></plist>
PLIST

chmod -R u+rwX,go+rX,go-w "$STAGE"
codesign --force --sign - "$STAGE"
codesign --verify --deep --strict "$STAGE"

PARENT="$(dirname "$DEST")"
mkdir -p "$PARENT"

if [ -w "$PARENT" ]; then
  NEXT="$PARENT/.DSH-Korea-next.$$.app"
  ditto "$STAGE" "$NEXT"
  codesign --verify --deep --strict "$NEXT"
  if [ -e "$DEST" ]; then
    BACKUP="$PARENT/.DSH-Korea-prev.$$.app"
    mv "$DEST" "$BACKUP"
    if mv "$NEXT" "$DEST"; then
      NEXT=""
      rm -rf -- "$BACKUP"
    else
      mv "$BACKUP" "$DEST" || true
      echo "기존 앱을 교체하지 못해 원래 상태로 복구했습니다." >&2
      exit 1
    fi
  else
    mv "$NEXT" "$DEST"
    NEXT=""
  fi
elif [ -d "$DEST" ] && [ -w "$DEST" ]; then
  NEXT="$DEST/.Contents-next.$$"
  BACKUP="$DEST/.Contents-prev.$$"
  ditto "$STAGE/Contents" "$NEXT"
  mv "$DEST/Contents" "$BACKUP"
  if mv "$NEXT" "$DEST/Contents"; then
    NEXT=""
    rm -rf -- "$BACKUP"
  else
    mv "$BACKUP" "$DEST/Contents" || true
    echo "기존 앱 내용을 교체하지 못해 원래 상태로 복구했습니다." >&2
    exit 1
  fi
else
  echo "앱 경로에 쓸 수 없습니다: $DEST" >&2
  exit 1
fi

codesign --verify --deep --strict "$DEST"
if ! $PUBLIC; then
  touch "$DEST"
  LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
  if [ -x "$LSREGISTER" ]; then
    "$LSREGISTER" -f "$DEST" >/dev/null 2>&1 || true
  fi
fi
echo "Updated in place: $DEST ($BASE_SHORT_VERSION / $BUILD_VERSION)"
