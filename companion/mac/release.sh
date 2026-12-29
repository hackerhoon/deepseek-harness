#!/bin/bash
# Produce a portable, ad-hoc signed Apple Silicon application from a clean build.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${OUT:?Choose a new output directory}"
test ! -e "$OUT/DSH 한국어.app"
mkdir -p "$OUT"
test "$(uname -m)" = arm64
BUILD="$(mktemp -d /tmp/dsh-release.XXXXXXXX)"
trap 'rm -rf -- "$BUILD"' EXIT
bash companion/mac/build.sh --public
P="$OUT/DSH 한국어.app/Contents/Resources"
RT="$P/runtime"
cp -R packages/computer-use/cua-animations/native/{Package.swift,macos,tests} "$BUILD/"
(cd "$BUILD" && xcrun swift build --scratch-path "$BUILD/build" --configuration release --arch arm64 --product dsh-cua-animator)
/opt/homebrew/bin/python3 -B companion/mac/runtime.py "$RT" "$BUILD/build/release/dsh-cua-animator"
mkdir -p "$RT/companion/mac" "$RT/companion/review"
cp companion/mac/*.mjs "$RT/companion/mac/"
cp companion/review/bridge.py "$RT/companion/review/"
cp companion/korea.patch.yml companion/draft.mjs companion/tool-recovery.mjs "$RT/companion/"
cp LICENSE THIRD_PARTY_NOTICES.md "$RT/"
curl -fsSL "https://raw.githubusercontent.com/nodejs/node/$(node -v)/LICENSE" -o "$RT/NODE-LICENSE"
touch "$RT/BUNDLED"
/opt/homebrew/bin/python3 - "$P/.." <<'PYTHON'
import os, sys
from pathlib import Path
home = os.fsencode(Path.home())
for folder, _, files in os.walk(sys.argv[1]):
    for name in files:
        path = Path(folder, name)
        if not path.is_symlink() and home in path.read_bytes():
            raise SystemExit("Unexpected local build path in " + name)
PYTHON
codesign --force --sign - "$OUT/DSH 한국어.app"
codesign --verify --deep --strict "$OUT/DSH 한국어.app"
ditto -c -k --keepParent --norsrc --noextattr --noqtn "$OUT/DSH 한국어.app" "$OUT/DSH-Korea-macOS-arm64.zip"
