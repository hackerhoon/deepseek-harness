#!/usr/bin/env python3
"""DSH Korea, manual in-place upgrades from official master without duplicate apps."""
import fcntl
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

URL = 'https://github.com/deepseek-ai/deepseek-harness.git'
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from companion.android.android_version import PRIVATE_PACKAGE, android_source_hash
from companion.mac.launcher_hash import launcher_hash


def upstream_base():
    # Keep the parent of the first overlay commit stable across later local changes.
    def ref(*args):
        return subprocess.check_output(['/usr/bin/git', *args], cwd=ROOT, timeout=30, text=True).strip()
    if ref('rev-parse', '--is-shallow-repository') == 'true':
        raise ValueError('업데이트에는 전체 Git 이력이 필요합니다.')
    path = 'companion/overlay-files.txt'
    initial = ref('log', '-1', '--first-parent', '--diff-filter=A', '--format=%H', 'HEAD', '--', path)
    if not initial and ref('ls-tree', 'HEAD', '--', path):
        raise ValueError('한국어판 기준 커밋을 확인할 수 없습니다.')
    return ref('rev-parse', initial + '^1' if initial else 'HEAD')


BASE = upstream_base()
STATE = Path.home() / 'Library/Application Support/DSH Korea'
DATA = STATE / 'updates'
SELECT = DATA / 'selected.json'
VERSIONS = DATA / 'versions'
CACHE = DATA / 'objects.git'
LOG = DATA / 'build.log'
MAC_BUNDLE_ID = 'local.dsh.korea.mac'
DEFAULT_MAC_APP = Path('/Applications/DSH 한국어.app')
ENV = dict(HOME=str(Path.home()), PATH=f"{STATE}/toolchain/bin:{Path.home()}/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
           LANG='en_US.UTF-8', CI='1', LEFTHOOK='0', GIT_TERMINAL_PROMPT='0',
           ELECTRON_SKIP_BINARY_DOWNLOAD='1', GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL='/dev/null')
CHECKS = ['packages/client/ui-settings-general/tests', 'packages/client/ui-settings-web-search/tests', 'packages/mcp/mcp-client/tests/google-search.spec.ts',
          'packages/client/remote-connection/tests', 'packages/api/workspace-controller/tests',
          'packages/workspace/workspace/tests/workspace.spec.ts', 'packages/session/session-persistence-jsonl/tests/jsonl.spec.ts',
          'packages/client/ui-workspace/tests', 'packages/client/locale/tests',
          'packages/api/session-controller/tests/agent.host.spec.ts', 'packages/api/session-controller/tests/review.host.spec.ts',
          'packages/experimental/liveshare/tests/endpoint-classification.spec.ts',
          'packages/compaction/compaction-basic/tests']


def run(*args, cwd=ROOT, env=ENV, timeout=150, data=None, log=False):
    with LOG.open('ab') as sink:
        result = subprocess.run(args, cwd=cwd, env=env, input=data, timeout=timeout,
                                stdout=sink if log else subprocess.PIPE, stderr=sink, check=True)
    return result.stdout or b''


def git(*args, **kwargs):
    return run('/usr/bin/git', *args, **kwargs)


def object_git(*args, **kwargs):
    return git('--git-dir', str(CACHE), *args, **kwargs)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def validate(rev):
    require(isinstance(rev, str) and re.fullmatch('[a-f0-9]{40}', rev), '버전 번호가 올바르지 않습니다.')
    return rev


def selection():
    value = json.loads(SELECT.read_text()) if SELECT.exists() else {'active': BASE, 'previous': None}
    validate(value['active'])
    if value['previous']:
        validate(value['previous'])
    return value


def save(active, previous):
    tmp = DATA / 'selected.tmp'
    tmp.write_text(json.dumps(dict(active=active, previous=previous)))
    os.replace(tmp, SELECT)


def prune_versions(keep):
    keep_set = {rev for rev in keep if isinstance(rev, str) and re.fullmatch('[a-f0-9]{40}', rev)}
    if not VERSIONS.is_dir():
        return
    for entry in VERSIONS.iterdir():
        if entry.is_dir() and re.fullmatch('[a-f0-9]{40}', entry.name) and entry.name not in keep_set:
            shutil.rmtree(entry, ignore_errors=True)


def target_mac_app():
    configured = os.environ.get('DSH_MAC_APP_PATH', '').strip()
    if configured:
        return Path(configured)
    return DEFAULT_MAC_APP


def mac_app_needs_update(app_path=None):
    app = Path(app_path) if app_path is not None else target_mac_app()
    if app is None:
        return False
    plist_path = app / 'Contents/Info.plist'
    if not plist_path.is_file():
        return False
    try:
        info = plistlib.loads(plist_path.read_bytes())
    except (OSError, plistlib.InvalidFileException, ValueError):
        return False
    if info.get('CFBundleIdentifier') != MAC_BUNDLE_ID:
        return False
    return info.get('DSHLauncherHash') != launcher_hash(ROOT / 'companion/mac')


def android_tools_available():
    meta = STATE / 'release.properties'
    if not meta.is_file():
        return False
    if not all((STATE / name).is_file() and (STATE / name).stat().st_size > 0 for name in ('signing.p12', 'signing.pass')):
        return False
    sdk = Path(os.environ.get('ANDROID_HOME', str(Path.home() / 'Library/Android/sdk')))
    apksigner = sdk / 'build-tools/36.0.0/apksigner'
    javac = Path('/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home/bin/javac')
    return apksigner.is_file() and javac.is_file()


def android_app_needs_update():
    if not android_tools_available():
        return False
    try:
        props = dict(
            line.split('=', 1)
            for line in (STATE / 'release.properties').read_text(encoding='utf-8').splitlines()
            if '=' in line
        )
    except OSError:
        return False
    if props.get('package') != PRIVATE_PACKAGE:
        return False
    stamp = STATE / 'android-source.sha256'
    current_hash = android_source_hash(ROOT / 'companion/android')
    if not stamp.is_file():
        return True
    try:
        return stamp.read_text(encoding='utf-8').strip() != current_hash
    except OSError:
        return True


def update_mac_app(app_path=None, icon_source=None):
    app = Path(app_path) if app_path is not None else target_mac_app()
    require(app is not None, 'Mac 앱 경로를 확인할 수 없습니다.')
    env = dict(ENV, DSH_MAC_APP_PATH=str(app))
    if icon_source is not None and Path(icon_source).is_file():
        env['DSH_ICON_SOURCE'] = str(icon_source)
    run('/bin/bash', str(ROOT / 'companion/mac/build.sh'), '--app', str(app), cwd=ROOT, env=env, timeout=300, log=True)


def update_android_app():
    env = dict(ENV)
    env.pop('OUT', None)
    if 'ANDROID_HOME' in os.environ:
        env['ANDROID_HOME'] = os.environ['ANDROID_HOME']
    run('/bin/bash', str(ROOT / 'companion/android/build.sh'), '--update', cwd=ROOT, env=env, timeout=300, log=True)


def latest():
    ref = git('ls-remote', '--exit-code', URL, 'refs/heads/master', timeout=30).decode().strip().split()
    require(len(ref) == 2 and ref[1] == 'refs/heads/master', '공식 버전을 확인할 수 없습니다.')
    return validate(ref[0])


def prepare_cache(rev):
    if not CACHE.exists():
        git('init', '--bare', '-q', str(CACHE))
    if not (CACHE / 'refs/heads/base').exists():
        object_git('fetch', '-q', '--no-tags', str(ROOT), BASE + ':refs/heads/base')
    if rev != BASE:
        object_git('fetch', '-q', '--no-tags', URL, 'refs/heads/master:refs/heads/upstream', timeout=360)
        require(object_git('rev-parse', 'refs/heads/upstream').decode().strip() == rev, '새 커밋이 추가되었습니다. 버전을 다시 확인하세요.')
        object_git('merge-base', '--is-ancestor', BASE, rev)


def local_patch(tmp):
    # A private index excludes unrelated changes, secrets, signing assets and user data.
    paths = (ROOT / 'companion/overlay-files.txt').read_text().splitlines()
    for name in paths:
        path = ROOT / name
        require(path.resolve().is_relative_to(ROOT) and path.is_file() and not path.is_symlink(), '한국어판 소스 파일을 확인하세요.')
    env = dict(ENV, GIT_INDEX_FILE=str(tmp / 'local.index'))
    git('read-tree', BASE, env=env)
    git('add', '--', *paths, env=env)
    return git('diff', '--cached', '--binary', '--full-index', BASE, '--', *paths, env=env)


def assemble(tmp, rev, patch):
    env = dict(ENV, GIT_INDEX_FILE=str(tmp / 'merge.index'))
    object_git('read-tree', rev, env=env)
    object_git('apply', '--3way', '--cached', '--whitespace=nowarn', '-', env=env, data=patch)
    tree = validate(object_git('write-tree', env=env).decode().strip())
    archive = tmp / 'source.tar'
    object_git('archive', '--format=tar', '--output=' + str(archive), tree)
    folder = tmp / 'source'
    folder.mkdir()
    run('/usr/bin/tar', '-xf', str(archive), cwd=folder)
    return folder


def verify(folder, tmp, rev):
    env = dict(ENV, DSH_HOME=str(tmp / 'sandbox'), DSH_CLIENT_COMMIT_HASH=rev)
    for command in (['install', '--frozen-lockfile', '--reporter=append-only'], ['run', 'build:artifacts'],
                    ['exec', 'vitest', 'run', *CHECKS]):
        run('pnpm', *command, cwd=folder, env=env, timeout=1200, log=True)
    for f in ['apps/web/dist/index.html', 'apps/cli/lib/bin.js', 'companion/korea.patch.yml']:
        require((folder / f).is_file(), '필수 빌드 결과가 없습니다.')
    run('node', 'apps/cli/lib/bin.js', '--profile', 'web', '--patch', str(folder / 'companion/korea.patch.yml'),
        '--help', cwd=folder, env=env, log=True)


def execute(mode, requested=None):
    value = selection()
    current = value['active']
    if mode == 'rollback':
        previous = value['previous']
        require(previous and (previous == BASE or (VERSIONS / previous / '.verified').is_file()), '되돌릴 설치 버전이 없습니다.')
        save(previous, current)
        return f'{previous[:10]} 버전으로 되돌렸습니다. 작업을 마치고 앱을 다시 여세요.'
    if mode == 'sync-apps':
        updated = []
        if mac_app_needs_update():
            icon = VERSIONS / current / 'apps/web/dist/icon-512.png'
            update_mac_app(icon_source=icon if icon.is_file() else ROOT / 'apps/web/dist/icon-512.png')
            updated.append('Mac 앱(DSH 한국어.app)')
        if android_app_needs_update():
            update_android_app()
            updated.append('Android 앱(local.dsh.korea)')
        if not updated:
            return 'Mac 및 Android 앱이 이미 최신 상태입니다.'
        return '기존 앱 제자리 업데이트 완료: ' + ', '.join(updated)

    mac_pending = False if mode == 'rehearse' else mac_app_needs_update()
    android_pending = False if mode == 'rehearse' else android_app_needs_update()

    if mode == 'rehearse':
        rev = BASE
    else:
        try:
            rev = latest()
        except (ValueError, subprocess.SubprocessError):
            if (mode == 'check' or (mode == 'prepare' and requested == current)) and (mac_pending or android_pending):
                rev = current
            else:
                raise

    if mode == 'check':
        upstream_pending = current != rev
        if not upstream_pending and not mac_pending and not android_pending:
            return '현재 최신 버전입니다. ' + current[:10]
        parts = ['AVAILABLE ' + rev]
        if upstream_pending:
            prepare_cache(rev)
            notes = object_git('log', '-5', '--format=%h %s', current + '..' + rev).decode(errors='replace')[:720].strip()
            parts.append(current[:10] + ' → ' + rev[:10])
            if notes:
                parts.append('')
                parts.append(notes)
        extras = []
        if mac_pending:
            extras.append('• Mac 앱(DSH 한국어.app): 기존 앱을 제자리에서 업데이트')
        if android_pending:
            extras.append('• Android 앱(local.dsh.korea): 기존 서명 유지, 버전 자동 증가 후 제자리 업데이트 배포')
        if extras:
            if upstream_pending:
                parts.append('')
            parts.extend(extras)
        return '\n'.join(parts)

    require(mode in ['prepare', 'rehearse'], '알 수 없는 작업입니다.')
    upstream_pending = current != rev
    if mode == 'prepare':
        require(rev == validate(requested), '버전을 다시 확인하세요.')
        require(upstream_pending or mac_pending or android_pending, '버전을 다시 확인하세요.')

    if mode == 'rehearse' or upstream_pending:
        prepare_cache(rev)
        if mode == 'prepare':
            object_git('merge-base', '--is-ancestor', current, rev)
        dest = VERSIONS / rev
        if mode == 'rehearse' or not (dest / '.verified').exists():
            require(shutil.disk_usage(DATA).free > 8 * 1024 ** 3, '여유 공간을 8GB 이상 확보해 주세요.')
            with tempfile.TemporaryDirectory(dir=DATA) as tmpname:
                tmp = Path(tmpname)
                patch = local_patch(tmp)
                folder = assemble(tmp, rev, patch)
                verify(folder, tmp, rev)
                if mode == 'rehearse':
                    return '한국어판 병합, 빌드, 테스트 검증 완료 ' + rev[:10]
                if dest.exists():
                    shutil.rmtree(dest)
                (folder / '.verified').write_text(rev)
                folder.rename(dest)
        save(rev, current)
        prune_versions((rev, current))

    updated = []
    if upstream_pending:
        updated.append(f'하네스 코드 {rev[:10]}')
    if mac_pending:
        icon = VERSIONS / rev / 'apps/web/dist/icon-512.png'
        update_mac_app(icon_source=icon if icon.is_file() else ROOT / 'apps/web/dist/icon-512.png')
        updated.append('Mac 앱(DSH 한국어.app)')
    if android_pending:
        update_android_app()
        updated.append('Android 앱(local.dsh.korea)')

    if upstream_pending or mac_pending:
        return (
            '기존 앱 제자리 업데이트 완료: ' + ', '.join(updated) +
            '\n\n새 앱을 설치하거나 기존 앱을 삭제할 필요가 없습니다. 지금 재시작하거나 작업을 마친 뒤 앱을 다시 여세요.'
        )
    return (
        '기존 Android 앱 제자리 업데이트 배포 완료: ' + ', '.join(updated) +
        '\n\n휴대폰에서 DSH 한국어 앱을 열면 상단에 업데이트 알림이 표시됩니다.'
    )


def main():
    os.umask(0o077)
    VERSIONS.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (DATA / 'update.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        print(execute(*sys.argv[1:]))


if __name__ == '__main__':
    try:
        main()
    except BlockingIOError:
        print('다른 업데이트를 확인하고 있습니다.')
        sys.exit(1)
    except (ValueError, OSError, subprocess.SubprocessError, KeyError) as exc:
        with LOG.open('a') as output:
            print(type(exc).__name__, str(exc)[:240], file=output)
        print('업데이트를 적용하지 않았습니다. ' + (str(exc) if isinstance(exc, ValueError) else '네트워크, 병합 또는 빌드 기록을 확인하세요.') + '\n' + str(LOG))
        sys.exit(1)
