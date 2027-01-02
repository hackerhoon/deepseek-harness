#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077

PYTHON=/opt/homebrew/bin/python3
[ -x "$PYTHON" ] || PYTHON="$(command -v python3)"
SSL=/opt/homebrew/opt/openssl@3/bin/openssl
[ -x "$SSL" ] || SSL="$(command -v openssl)"

MODE="auto"
PUBLIC=false
if [ "$#" -gt 1 ]; then
  echo "Usage: bash companion/android/build.sh [--update|--public]" >&2
  exit 2
fi
if [ "$#" -eq 1 ]; then
  case "$1" in
    --public) PUBLIC=true ;;
    --update) MODE="--update" ;;
    *)
      echo "Usage: bash companion/android/build.sh [--update|--public]" >&2
      exit 2
      ;;
  esac
fi

EXPORT_OUT="${OUT:-}"
if $PUBLIC; then
  STATE="$HOME/Library/Application Support/DSH Korea/public-signing"
  mkdir -p "$STATE"
  HOST=""
  PORT=18743
else
  STATE="$HOME/Library/Application Support/DSH Korea"
  PORT=18743
  LIVE_HOST="$(/usr/local/bin/tailscale ip -4 2>/dev/null | head -1 || true)"
  if [[ "$LIVE_HOST" =~ ^100\.([0-9]+)\.[0-9]+\.[0-9]+$ && ${BASH_REMATCH[1]} -ge 64 && ${BASH_REMATCH[1]} -le 127 ]]; then
    source ../prepare.sh
  elif [ -s "$STATE/host" ] && [ -s "$STATE/root.crt" ] && [ -s "$STATE/mac.crt" ]; then
    HOST="$(tr -d '\r\n' < "$STATE/host")"
    "$SSL" verify -verify_ip "$HOST" -CAfile "$STATE/root.crt" "$STATE/mac.crt" >/dev/null
  else
    source ../prepare.sh
  fi
fi

export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export PATH="$JAVA_HOME/bin:$PATH"
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
JAR="$SDK/platforms/android-36/android.jar"
BT="$SDK/build-tools/36.0.0"

TEMP="$(mktemp -d)"
trap 'rm -rf -- "$TEMP"' EXIT
mkdir -p "$TEMP/classes" "$TEMP/dex" "$TEMP/res/raw"
cp -R res/ "$TEMP/res/"

if $PUBLIC; then
  sed \
    -e 's/package="local.dsh.korea"/package="local.dsh.korea.client"/' \
    -e 's/android:label="DSH 한국어"/android:label="DSH 한국어 (공개)"/' \
    AndroidManifest.xml > "$TEMP/AndroidManifest.xml"
  sed 's|@raw/mac|system|' res/xml/network.xml > "$TEMP/res/xml/network.xml"
else
  "$PYTHON" android_version.py stage AndroidManifest.xml "$TEMP/AndroidManifest.xml" "$STATE/release.properties" "$MODE" >/dev/null
  cp "$STATE/root.crt" "$TEMP/res/raw/mac.crt"
fi

cat > "$TEMP/Config.java" <<END
package local.dsh.korea;
final class Config {
  static final String HOST = "$HOST";
  static final int PORT = $PORT;
  static final boolean PUBLIC = $PUBLIC;
}
END

"$BT/aapt2" compile --dir "$TEMP/res" -o "$TEMP/res.zip"
"$BT/aapt2" link -I "$JAR" --manifest "$TEMP/AndroidManifest.xml" -o "$TEMP/base.apk" "$TEMP/res.zip"
javac --release 17 -encoding UTF-8 -classpath "$JAR" -d "$TEMP/classes" ./*.java "$TEMP/Config.java"
jar --create --file "$TEMP/app.jar" -C "$TEMP/classes" .
"$BT/d8" --lib "$JAR" --min-api 30 --output "$TEMP/dex" "$TEMP/app.jar"
(cd "$TEMP/dex" && zip -q "$TEMP/base.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$TEMP/base.apk" "$TEMP/aligned.apk"

if [ ! -s "$STATE/signing.p12" ]; then
  if ! $PUBLIC && [ -f "$STATE/release.properties" ]; then
    echo "기존 Android 서명 키(signing.p12)가 없어 제자리 업데이트를 진행할 수 없습니다." >&2
    exit 1
  fi
  "$SSL" rand -hex 32 > "$STATE/signing.pass"
  keytool -genkeypair -storetype PKCS12 -keystore "$STATE/signing.p12" -alias dshko -storepass:file "$STATE/signing.pass" -keypass:file "$STATE/signing.pass" -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=DSH Korea Android'
fi

"$BT/apksigner" sign --ks "$STATE/signing.p12" --ks-key-alias dshko --ks-pass "file:$STATE/signing.pass" --out "$TEMP/dsh-ko.apk" "$TEMP/aligned.apk"
"$BT/apksigner" verify --verbose "$TEMP/dsh-ko.apk"
if ! $PUBLIC; then
  "$PYTHON" android_version.py verify-signer "$STATE/dsh-ko.apk" "$TEMP/dsh-ko.apk" "$BT/apksigner"
fi
"$BT/aapt2" dump badging "$TEMP/dsh-ko.apk" | sed -n '1,9p'

DEST="$STATE"
if $PUBLIC; then
  DEST="${EXPORT_OUT:-$HOME/Downloads/DSH-Korea}/public"
  mkdir -p "$DEST"
fi

"$PYTHON" publish.py "$TEMP/AndroidManifest.xml" "$TEMP/dsh-ko.apk" "$DEST" "$PUBLIC"
if ! $PUBLIC; then
  SRC_HASH="$("$PYTHON" android_version.py source-hash .)"
  printf '%s\n' "$SRC_HASH" > "$STATE/android-source.sha256.tmp"
  mv "$STATE/android-source.sha256.tmp" "$STATE/android-source.sha256"
  if [ -n "$EXPORT_OUT" ]; then
    mkdir -p "$EXPORT_OUT"
    cp "$TEMP/dsh-ko.apk" "$EXPORT_OUT/DSH-Korea.apk"
  fi
fi
