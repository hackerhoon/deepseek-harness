"""Manage private Android versioning, source fingerprints, and in-place signer continuity."""
import hashlib
from pathlib import Path
import re
import subprocess
import sys
from xml.etree import ElementTree as ET

NS = 'http://schemas.android.com/apk/res/android'
ET.register_namespace('android', NS)
CODE = '{' + NS + '}versionCode'
NAME = '{' + NS + '}versionName'
PRIVATE_PACKAGE = 'local.dsh.korea'
SEMVER_RE = re.compile(r'^([0-9]+)\.([0-9]+)\.([0-9]+)$')
CERT_SHA256_RE = re.compile(r'Signer #\d+ certificate SHA-256 digest:\s*([0-9a-fA-F]{64})')


def parse_semver(version):
    match = SEMVER_RE.fullmatch(version.strip())
    if not match:
        raise ValueError(f'Invalid semantic version: {version!r}')
    return tuple(int(part) for part in match.groups())


def android_source_hash(android_dir=None):
    base = Path(android_dir) if android_dir is not None else Path(__file__).resolve().parent
    files = []
    for name in ('AndroidManifest.xml', 'android_version.py', 'build.sh', 'publish.py'):
        path = base / name
        if path.is_file():
            files.append(path)
    files.extend(sorted(base.glob('*.java')))
    res_dir = base / 'res'
    if res_dir.is_dir():
        files.extend(sorted(p for p in res_dir.rglob('*') if p.is_file()))
    digest = hashlib.sha256()
    for path in files:
        rel = path.relative_to(base).as_posix()
        digest.update(rel.encode('utf-8'))
        digest.update(b'\0')
        digest.update(path.read_bytes())
        digest.update(b'\0')
    return digest.hexdigest()


def stage(source, dest, metadata, action='auto'):
    source = Path(source)
    dest = Path(dest)
    metadata = Path(metadata)
    if action not in ('auto', '--update', '--initial'):
        raise ValueError(f'Unsupported action: {action}')
    manifest = ET.parse(source)
    root = manifest.getroot()
    if root.get('package') != PRIVATE_PACKAGE:
        raise ValueError('개인용 Android 패키지(local.dsh.korea)가 아닙니다.')
    manifest_code = int(root.get(CODE, '0'))
    manifest_ver = parse_semver(root.get(NAME, ''))
    if not 0 < manifest_code < 1_000_000_000:
        raise ValueError('Android versionCode 값이 올바르지 않습니다.')

    if metadata.exists():
        props = dict(
            line.split('=', 1)
            for line in metadata.read_text(encoding='utf-8').splitlines()
            if '=' in line
        )
        if props.get('package') != PRIVATE_PACKAGE:
            raise ValueError('기존 배포 정보의 패키지가 local.dsh.korea가 아닙니다.')
        if not all(
            (metadata.parent / name).is_file() and (metadata.parent / name).stat().st_size > 0
            for name in ('signing.p12', 'signing.pass')
        ):
            raise SystemExit(
                '기존 Android 서명 키(signing.p12, signing.pass)가 없어 제자리 업데이트를 진행할 수 없습니다.'
            )
        prior_code = int(props.get('code', '0'))
        prior_ver = parse_semver(props.get('version', ''))
        next_code = max(manifest_code, prior_code + 1)
        if not 1 < next_code < 1_000_000_000:
            raise ValueError('Android versionCode 값이 범위를 벗어났습니다.')
        if manifest_ver > prior_ver:
            next_ver = manifest_ver
        else:
            next_ver = (prior_ver[0], prior_ver[1], prior_ver[2] + 1)
        root.set(CODE, str(next_code))
        root.set(NAME, f'{next_ver[0]}.{next_ver[1]}.{next_ver[2]}')
    elif action == '--update':
        raise SystemExit('기존 Android 배포 정보가 없습니다. 최초 설치용 빌드를 먼저 실행하세요.')

    manifest.write(dest, encoding='utf-8', xml_declaration=True)
    return int(root.get(CODE)), root.get(NAME)


def cert_digests(apk_path, apksigner):
    out = subprocess.check_output(
        [str(apksigner), 'verify', '--print-certs', str(apk_path)],
        stderr=subprocess.STDOUT,
        text=True,
        timeout=30,
    )
    digests = [m.lower() for m in CERT_SHA256_RE.findall(out)]
    if not digests:
        raise ValueError(f'APK 서명 인증서를 확인할 수 없습니다: {apk_path}')
    return digests


def verify_signer_continuity(existing_apk, new_apk, apksigner):
    existing_apk = Path(existing_apk)
    if not existing_apk.is_file():
        return
    old_certs = cert_digests(existing_apk, apksigner)
    new_certs = cert_digests(new_apk, apksigner)
    if old_certs != new_certs:
        raise SystemExit(
            '새 APK의 서명 인증서가 기존 앱과 달라 제자리 업데이트할 수 없습니다. '
            '기존 signing.p12 키를 유지해 주세요.'
        )


def main(argv):
    if len(argv) >= 2 and argv[1] == 'source-hash':
        target = Path(argv[2]) if len(argv) > 2 else None
        print(android_source_hash(target))
        return
    if len(argv) == 6 and argv[1] == 'stage':
        code, ver = stage(argv[2], argv[3], argv[4], argv[5])
        print(f'{code} {ver}')
        return
    if len(argv) == 5 and argv[1] == 'verify-signer':
        verify_signer_continuity(argv[2], argv[3], argv[4])
        return
    raise SystemExit(
        'Usage: android_version.py <source-hash [dir] | stage <src> <dst> <meta> <action> | '
        'verify-signer <old_apk> <new_apk> <apksigner>>'
    )


if __name__ == '__main__':
    main(sys.argv)
