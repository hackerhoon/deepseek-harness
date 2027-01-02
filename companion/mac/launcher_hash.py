"""Compute a deterministic fingerprint of the Mac launcher sources."""
import hashlib
from pathlib import Path
import sys

MAC_SOURCE_FILES = ('main.swift', 'build.sh')


def launcher_hash(mac_dir=None):
    base = Path(mac_dir) if mac_dir is not None else Path(__file__).resolve().parent
    digest = hashlib.sha256()
    for name in MAC_SOURCE_FILES:
        path = base / name
        digest.update(name.encode('utf-8'))
        digest.update(b'\0')
        digest.update(path.read_bytes())
        digest.update(b'\0')
    return digest.hexdigest()


if __name__ == '__main__':
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    print(launcher_hash(target))
