"""Publish metadata last, so clients never trust a partial download."""
import hashlib
import os
from pathlib import Path
import sys
import tempfile
import xml.etree.ElementTree as ET

manifest, apk, dest, public = sys.argv[1:]
root = ET.parse(manifest).getroot()
attr = '{http://schemas.android.com/apk/res/android}'
data = Path(apk).read_bytes()
target = Path(dest)
meta = {"package": root.attrib['package'], "code": root.attrib[attr+'versionCode'],
        "version": root.attrib[attr+'versionName'], "size": len(data), "sha256": hashlib.sha256(data).hexdigest()}

def put(name, value):
    with tempfile.NamedTemporaryFile(dir=target, delete=False) as f:
        f.write(value)
    os.replace(f.name, target/name)

put('DSH-Korea.apk' if public == 'true' else 'dsh-ko.apk', data)
put('release.properties', ''.join(f'{k}={v}\n' for k,v in meta.items()).encode())
