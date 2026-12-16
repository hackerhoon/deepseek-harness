#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
OUT="${OUT:-$HOME/Downloads/DSH-Korea}"
mkdir -p "$OUT"
PUBLIC=false
if [ "$#" -gt 0 ] && [ "$1" = "--public" ]; then
 PUBLIC=true
 STATE="$HOME/Library/Application Support/DSH Korea/public-signing"
 mkdir -p "$STATE"
 SSL=/opt/homebrew/opt/openssl@3/bin/openssl
 HOST=""
 PORT=18743
else
 source ../prepare.sh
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
if $PUBLIC;then
 sed 's/package="local.dsh.korea"/package="local.dsh.korea.client"/' AndroidManifest.xml > "$TEMP/AndroidManifest.xml"
 sed 's|@raw/mac|system|' res/xml/network.xml > "$TEMP/res/xml/network.xml"
else
 cp AndroidManifest.xml "$TEMP/AndroidManifest.xml"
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
if [ ! -s "$STATE/signing.p12" ];then
 "$SSL" rand -hex 32 > "$STATE/signing.pass"
 keytool -genkeypair -storetype PKCS12 -keystore "$STATE/signing.p12" -alias dshko -storepass:file "$STATE/signing.pass" -keypass:file "$STATE/signing.pass" -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=DSH Korea Android'
fi
"$BT/apksigner" sign --ks "$STATE/signing.p12" --ks-key-alias dshko --ks-pass "file:$STATE/signing.pass" --out "$TEMP/dsh-ko.apk" "$TEMP/aligned.apk"
"$BT/apksigner" verify --verbose "$TEMP/dsh-ko.apk"
"$BT/aapt2" dump badging "$TEMP/dsh-ko.apk" |head -9
DEST="$STATE"
if $PUBLIC; then
 DEST="$OUT/public"
 mkdir -p "$DEST"
fi
python3 publish.py "$TEMP/AndroidManifest.xml" "$TEMP/dsh-ko.apk" "$DEST" "$PUBLIC"
if ! $PUBLIC && [ -n "$OUT" ]; then cp "$TEMP/dsh-ko.apk" "$OUT/DSH-Korea.apk";fi
