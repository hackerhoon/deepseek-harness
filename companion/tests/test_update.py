"""Exercise a local bare upstream. Never modify or select a real installed build."""
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from companion import update as u


class UpdateTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        data = Path(tmp.name)
        upstream = data / 'upstream.git'
        versions = data / 'versions'
        versions.mkdir()
        change = patch.multiple(u, DATA=data, LOG=data/'build.log', SELECT=data/'selected.json',
                                VERSIONS=versions, CACHE=data/'cache.git', URL=str(upstream))
        change.start()
        self.addCleanup(change.stop)
        u.git('init','--bare','-q',str(upstream))
        self.env = dict(u.ENV, GIT_INDEX_FILE=str(data / 'upstream.index'),
                        GIT_AUTHOR_NAME='Fixture', GIT_AUTHOR_EMAIL='test@example.invalid',
                        GIT_COMMITTER_NAME='Fixture', GIT_COMMITTER_EMAIL='test@example.invalid')
        self.bare('fetch','-q','--no-tags',str(u.ROOT),u.BASE+':refs/heads/master')
        self.bare('read-tree',u.BASE)

    def bare(self, *args, **kw):
        return u.git('--git-dir',u.URL,*args,env=self.env,**kw).decode().strip()

    def publish(self, conflict=False):
        file = 'apps/web/index.html' if conflict else 'new-feature.txt'
        blob = self.bare('hash-object','-w','--stdin',data=b'new upstream feature\n')
        self.bare('update-index','--add','--cacheinfo','100644',blob,file)
        tree = self.bare('write-tree')
        rev = self.bare('commit-tree',tree,'-p',u.BASE,'-m','Synthetic change')
        self.bare('update-ref','refs/heads/master',rev)
        return rev

    def test_preparation_and_rollback(self):
        self.assertIn('최신',u.execute('check'))
        rev = self.publish()
        self.assertIn('Synthetic change',u.execute('check'))
        with patch.object(u,'verify') as verification:
            u.execute('prepare',rev)
            verification.assert_called_once()
        dest = u.VERSIONS/rev
        self.assertEqual((dest/'new-feature.txt').read_text(),'new upstream feature\n')
        self.assertIn('data-korean-build', (dest/'apps/web/index.html').read_text())
        self.assertTrue((dest/'packages/client/locale/src/locales/ko.ts').is_file())
        self.assertIn('name: ./draft.mjs', (dest/'companion/korea.patch.yml').read_text())
        self.assertEqual((dest/'companion/draft.mjs').read_bytes(), (u.ROOT/'companion/draft.mjs').read_bytes())
        for path in ('companion/tool-recovery.mjs',
                     'packages/llm/llm-pi-ai/src/omlx-response.ts',
                     'packages/llm/llm-pi-ai/src/adapter.ts',
                     'packages/client/ui-conversation/src/client/skeleton/InputBar.tsx',
                     'packages/client/ui-conversation/src/client/input/hub.ts',
                     'packages/client/ui-chat/src/client/chat/GenericCommandCard.tsx',
                     'packages/api/session-controller/src/commands.ts',
                     'packages/session-query/session-query/src/list-metadata.ts'):
            self.assertEqual((dest/path).read_bytes(), (u.ROOT/path).read_bytes())
        self.assertEqual(u.selection(),dict(active=rev,previous=u.BASE))
        u.execute('rollback')
        self.assertEqual(u.selection(),dict(active=u.BASE,previous=rev))

    def test_conflict_preserves_selection(self):
        rev = self.publish(conflict=True)
        with self.assertRaises(subprocess.CalledProcessError):
            u.execute('prepare',rev)
        self.assertFalse(u.SELECT.exists())
        self.assertFalse((u.VERSIONS/rev).exists())

    def test_new_revision_requires_a_fresh_confirmation(self):
        self.publish()
        with self.assertRaises(ValueError):
            u.execute('prepare',u.BASE)
        self.assertFalse(u.SELECT.exists())

    def test_failed_checks_do_not_replace_build(self):
        rev = self.publish()
        with patch.object(u,'verify',side_effect=ValueError('failed test')), self.assertRaisesRegex(ValueError,'failed test'):
            u.execute('prepare',rev)
        self.assertEqual(u.selection()['active'],u.BASE)
        self.assertFalse((u.VERSIONS/rev).exists())
