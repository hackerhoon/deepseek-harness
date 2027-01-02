"""Verify Android in-place versioning/signing guards and Mac in-place bundle replacement."""
import plistlib
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree as ET

from companion.android import android_version as av
from companion.mac.launcher_hash import launcher_hash

ROOT = Path(__file__).resolve().parent.parent.parent


class AndroidVersionTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.src = self.dir / 'AndroidManifest.xml'
        self.dst = self.dir / 'staged.xml'
        self.state = self.dir / 'state'
        self.state.mkdir()
        self.meta = self.state / 'release.properties'
        self.write_manifest('local.dsh.korea', 5, '1.2.0')

    def write_manifest(self, pkg, code, version):
        self.src.write_text(
            f'<manifest xmlns:android="http://schemas.android.com/apk/res/android" '
            f'package="{pkg}" android:versionCode="{code}" android:versionName="{version}"/>\n',
            encoding='utf-8',
        )

    def write_prior(self, pkg='local.dsh.korea', code=4, version='1.1.1', with_keys=True):
        self.meta.write_text(
            f'package={pkg}\ncode={code}\nversion={version}\nsize=123\nsha256={"a" * 64}\n',
            encoding='utf-8',
        )
        if with_keys:
            (self.state / 'signing.p12').write_bytes(b'keystore')
            (self.state / 'signing.pass').write_bytes(b'secret')

    def test_initial_build_uses_manifest_values(self):
        code, ver = av.stage(self.src, self.dst, self.meta, 'auto')
        self.assertEqual((code, ver), (5, '1.2.0'))
        root = ET.parse(self.dst).getroot()
        self.assertEqual(root.get(av.CODE), '5')
        self.assertEqual(root.get(av.NAME), '1.2.0')

    def test_update_mode_requires_existing_release(self):
        with self.assertRaises(SystemExit):
            av.stage(self.src, self.dst, self.meta, '--update')

    def test_existing_release_adopts_higher_manifest_version_and_increments_code(self):
        self.write_prior(code=4, version='1.1.1')
        code, ver = av.stage(self.src, self.dst, self.meta, 'auto')
        self.assertEqual((code, ver), (5, '1.2.0'))

    def test_existing_release_bumps_patch_and_code_when_manifest_not_newer(self):
        self.write_prior(code=5, version='1.2.0')
        code, ver = av.stage(self.src, self.dst, self.meta, '--update')
        self.assertEqual((code, ver), (6, '1.2.1'))

    def test_refuses_update_without_existing_signing_keys(self):
        self.write_prior(code=4, version='1.1.1', with_keys=False)
        with self.assertRaises(SystemExit):
            av.stage(self.src, self.dst, self.meta, 'auto')

    def test_refuses_wrong_package_in_metadata(self):
        self.write_prior(pkg='local.dsh.korea.client', code=4, version='1.1.1')
        with self.assertRaises(ValueError):
            av.stage(self.src, self.dst, self.meta, 'auto')

    def test_verify_signer_continuity_checks_sha256_match(self):
        old_apk = self.dir / 'old.apk'
        new_apk = self.dir / 'new.apk'
        old_apk.write_bytes(b'old')
        new_apk.write_bytes(b'new')
        same = 'Signer #1 certificate SHA-256 digest: ' + ('a' * 64) + '\n'
        diff = 'Signer #1 certificate SHA-256 digest: ' + ('b' * 64) + '\n'
        with patch.object(subprocess, 'check_output', side_effect=[same, same]):
            av.verify_signer_continuity(old_apk, new_apk, 'apksigner')
        with patch.object(subprocess, 'check_output', side_effect=[same, diff]):
            with self.assertRaises(SystemExit):
                av.verify_signer_continuity(old_apk, new_apk, 'apksigner')


class MacBuildInPlaceTest(unittest.TestCase):
    def test_builds_updates_in_place_and_guards_bundle_id(self):
        with tempfile.TemporaryDirectory() as tmpname:
            tmp = Path(tmpname)
            app = tmp / 'DSH 한국어.app'
            # 1. First install into isolated temp directory
            subprocess.run(
                ['/bin/bash', str(ROOT / 'companion/mac/build.sh'), '--app', str(app)],
                cwd=ROOT,
                check=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            apps = [p.name for p in tmp.iterdir() if p.name.endswith('.app')]
            self.assertEqual(apps, ['DSH 한국어.app'])
            info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
            self.assertEqual(info['CFBundleIdentifier'], 'local.dsh.korea.mac')
            self.assertEqual(info['DSHLauncherHash'], launcher_hash(ROOT / 'companion/mac'))
            first_build = int(info['CFBundleVersion'])

            # 2. Simulate an outdated hash on the existing app -> must update in place and bump build version
            info['DSHLauncherHash'] = 'stale-hash'
            (app / 'Contents/Info.plist').write_bytes(plistlib.dumps(info))
            subprocess.run(
                ['/bin/bash', str(ROOT / 'companion/mac/build.sh'), '--app', str(app)],
                cwd=ROOT,
                check=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            apps = [p.name for p in tmp.iterdir() if p.name.endswith('.app')]
            self.assertEqual(apps, ['DSH 한국어.app'])
            updated = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
            self.assertEqual(updated['DSHLauncherHash'], launcher_hash(ROOT / 'companion/mac'))
            self.assertEqual(int(updated['CFBundleVersion']), first_build + 1)
            subprocess.run(['/usr/bin/codesign', '--verify', '--deep', '--strict', str(app)], check=True)

            # 3. Refuse to clobber an unrelated .app bundle ID
            other = tmp / 'Other.app'
            (other / 'Contents').mkdir(parents=True)
            (other / 'Contents/Info.plist').write_bytes(
                plistlib.dumps({'CFBundleIdentifier': 'com.example.unrelated'})
            )
            result = subprocess.run(
                ['/bin/bash', str(ROOT / 'companion/mac/build.sh'), '--app', str(other)],
                cwd=ROOT,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            self.assertNotEqual(result.returncode, 0)
