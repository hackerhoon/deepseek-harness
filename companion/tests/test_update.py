"""Exercise a local bare upstream. Never modify or select a real installed build."""
import os
import plistlib
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from companion import update as u
from companion.mac.launcher_hash import launcher_hash


def write_fake_mac_app(app_path, bundle_id='local.dsh.korea.mac', lhash=None):
    plist_path = app_path / 'Contents/Info.plist'
    plist_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        'CFBundleIdentifier': bundle_id,
        'CFBundleShortVersionString': '1.0.0',
        'CFBundleVersion': '1',
    }
    if lhash is not None:
        payload['DSHLauncherHash'] = lhash
    plist_path.write_bytes(plistlib.dumps(payload))


class UpdateTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)
        upstream = self.data / 'upstream.git'
        versions = self.data / 'versions'
        versions.mkdir()
        self.state = self.data / 'state'
        self.state.mkdir()
        self.mac_app = self.data / 'DSH 한국어.app'
        env_patch = patch.dict(os.environ, {}, clear=False)
        env_patch.start()
        self.addCleanup(env_patch.stop)
        os.environ.pop('DSH_MAC_APP_PATH', None)
        change = patch.multiple(
            u,
            STATE=self.state,
            DATA=self.data,
            LOG=self.data / 'build.log',
            SELECT=self.data / 'selected.json',
            VERSIONS=versions,
            CACHE=self.data / 'cache.git',
            DEFAULT_MAC_APP=self.mac_app,
            URL=str(upstream),
        )
        change.start()
        self.addCleanup(change.stop)
        u.git('init', '--bare', '-q', str(upstream))
        self.env = dict(u.ENV, GIT_INDEX_FILE=str(self.data / 'upstream.index'),
                        GIT_AUTHOR_NAME='Fixture', GIT_AUTHOR_EMAIL='test@example.invalid',
                        GIT_COMMITTER_NAME='Fixture', GIT_COMMITTER_EMAIL='test@example.invalid')
        self.bare('fetch', '-q', '--no-tags', str(u.ROOT), u.BASE + ':refs/heads/master')
        self.bare('read-tree', u.BASE)

    def bare(self, *args, **kw):
        return u.git('--git-dir', u.URL, *args, env=self.env, **kw).decode().strip()

    def publish(self, conflict=False, parent=None, content=b'new upstream feature\n'):
        file = 'apps/web/index.html' if conflict else 'new-feature.txt'
        blob = self.bare('hash-object', '-w', '--stdin', data=content)
        self.bare('update-index', '--add', '--cacheinfo', '100644', blob, file)
        tree = self.bare('write-tree')
        rev = self.bare('commit-tree', tree, '-p', parent or u.BASE, '-m', 'Synthetic change')
        self.bare('update-ref', 'refs/heads/master', rev)
        return rev

    def test_preparation_and_rollback(self):
        self.assertIn('최신', u.execute('check'))
        rev = self.publish()
        self.assertIn('Synthetic change', u.execute('check'))
        with patch.object(u, 'verify') as verification:
            u.execute('prepare', rev)
            verification.assert_called_once()
        dest = u.VERSIONS / rev
        self.assertEqual((dest / 'new-feature.txt').read_text(), 'new upstream feature\n')
        self.assertIn('data-korean-build', (dest / 'apps/web/index.html').read_text())
        self.assertTrue((dest / 'packages/client/locale/src/locales/ko.ts').is_file())
        self.assertIn('name: ./draft.mjs', (dest / 'companion/korea.patch.yml').read_text())
        self.assertEqual((dest / 'companion/draft.mjs').read_bytes(), (u.ROOT / 'companion/draft.mjs').read_bytes())
        for path in ('companion/tool-recovery.mjs',
                     'packages/llm/llm-pi-ai/src/omlx-response.ts',
                     'packages/llm/llm-pi-ai/src/adapter.ts',
                     'packages/client/ui-conversation/src/client/skeleton/InputBar.tsx',
                     'packages/client/ui-conversation/src/client/input/hub.ts',
                     'packages/client/ui-chat/src/client/chat/GenericCommandCard.tsx',
                     'packages/api/session-controller/src/commands.ts',
                     'packages/session-query/session-query/src/list-metadata.ts'):
            self.assertEqual((dest / path).read_bytes(), (u.ROOT / path).read_bytes())
        self.assertEqual(u.selection(), dict(active=rev, previous=u.BASE))
        u.execute('rollback')
        self.assertEqual(u.selection(), dict(active=u.BASE, previous=rev))

    def test_conflict_preserves_selection(self):
        rev = self.publish(conflict=True)
        with self.assertRaises(subprocess.CalledProcessError):
            u.execute('prepare', rev)
        self.assertFalse(u.SELECT.exists())
        self.assertFalse((u.VERSIONS / rev).exists())

    def test_new_revision_requires_a_fresh_confirmation(self):
        self.publish()
        with self.assertRaises(ValueError):
            u.execute('prepare', u.BASE)
        self.assertFalse(u.SELECT.exists())

    def test_failed_checks_do_not_replace_build(self):
        write_fake_mac_app(self.mac_app, lhash='outdated')
        rev = self.publish()
        with patch.object(u, 'verify', side_effect=ValueError('failed test')), \
             patch.object(u, 'update_mac_app') as mac_update, \
             patch.object(u, 'update_android_app') as android_update, \
             self.assertRaisesRegex(ValueError, 'failed test'):
            u.execute('prepare', rev)
        self.assertEqual(u.selection()['active'], u.BASE)
        self.assertFalse((u.VERSIONS / rev).exists())
        mac_update.assert_not_called()
        android_update.assert_not_called()

    def test_prunes_stale_versions_keeping_active_and_previous(self):
        stale = '0' * 40
        stale_dir = u.VERSIONS / stale
        stale_dir.mkdir()
        (stale_dir / '.verified').write_text(stale)
        rev1 = self.publish(content=b'first\n')
        with patch.object(u, 'verify'):
            u.execute('prepare', rev1)
        self.assertFalse(stale_dir.exists())
        self.assertTrue((u.VERSIONS / rev1).is_dir())
        rev2 = self.publish(parent=rev1, content=b'second\n')
        with patch.object(u, 'verify'):
            u.execute('prepare', rev2)
        self.assertTrue((u.VERSIONS / rev1).is_dir())
        self.assertTrue((u.VERSIONS / rev2).is_dir())
        rev3 = self.publish(parent=rev2, content=b'third\n')
        with patch.object(u, 'verify'):
            u.execute('prepare', rev3)
        self.assertFalse((u.VERSIONS / rev1).exists())
        self.assertTrue((u.VERSIONS / rev2).is_dir())
        self.assertTrue((u.VERSIONS / rev3).is_dir())

    def test_mac_app_in_place_update_detected_and_applied(self):
        write_fake_mac_app(self.mac_app, lhash='outdated')
        check_out = u.execute('check')
        self.assertTrue(check_out.startswith('AVAILABLE ' + u.BASE))
        self.assertIn('Mac 앱(DSH 한국어.app)', check_out)
        with patch.object(u, 'update_mac_app') as mac_update:
            out = u.execute('prepare', u.BASE)
            mac_update.assert_called_once()
        self.assertIn('Mac 앱(DSH 한국어.app)', out)
        write_fake_mac_app(self.mac_app, lhash=launcher_hash(u.ROOT / 'companion/mac'))
        self.assertIn('최신', u.execute('check'))

    def test_ignores_unrelated_mac_bundle_id(self):
        write_fake_mac_app(self.mac_app, bundle_id='com.example.other', lhash='outdated')
        self.assertFalse(u.mac_app_needs_update())
        self.assertIn('최신', u.execute('check'))

    def test_android_app_in_place_update_detected_and_applied(self):
        (self.state / 'release.properties').write_text('package=local.dsh.korea\ncode=4\nversion=1.1.1\n')
        (self.state / 'signing.p12').write_bytes(b'key')
        (self.state / 'signing.pass').write_bytes(b'pass')
        with patch.object(u, 'android_tools_available', return_value=True):
            check_out = u.execute('check')
            self.assertTrue(check_out.startswith('AVAILABLE ' + u.BASE))
            self.assertIn('Android 앱(local.dsh.korea)', check_out)
            with patch.object(u, 'update_android_app') as android_update:
                out = u.execute('prepare', u.BASE)
                android_update.assert_called_once()
            self.assertIn('Android 앱(local.dsh.korea)', out)
