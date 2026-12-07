// A project's files as the person sees them (src/core/sources.js), through its interface, with an
// in-memory store and a real Workspace.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSources } from '../src/core/sources.js';
import { memoryStore } from '../src/core/stores.js';
import { Workspace } from '../src/core/workspace.js';
import { loadCompiler } from './helpers.js';

const compiler = loadCompiler();

function project(files, options = {}) {
  const store = memoryStore(files);
  const workspace = new Workspace({ compiler, store });
  const added = [];
  const keys = Object.keys(files).filter((key) => key.startsWith('/') && !key.startsWith('/node_modules/') && /\.zb$/.test(key));
  const sources = createSources({ workspace, store, keys: options.keys ?? keys, folder: options.folder ?? true, library: options.library, onAdded: (key) => added.push(key) });
  return { store, workspace, sources, added };
}

const PAGE = "<script>\n  import './card.zb'\n  // import './old.zb'\n  import 'zubra-ui/components/action-button.zb'\n  import { word } from './words.js'\n</script>\n<x-page>\n  <x-card></x-card>\n</x-page>\n";

test('text: what was typed and not saved, else the file; a draft equal to the file is no draft', async () => {
  const { sources } = project({ '/a.zb': '<x-a></x-a>\n' });
  assert.equal(await sources.text('/a.zb'), '<x-a></x-a>\n');
  sources.draft('/a.zb', '<x-a>typed</x-a>\n');
  assert.equal(await sources.text('/a.zb'), '<x-a>typed</x-a>\n');
  assert.deepEqual(sources.drafts(), ['/a.zb']);
  sources.draft('/a.zb', '<x-a></x-a>\n');
  assert.deepEqual(sources.drafts(), []);
  assert.equal(sources.saved('/a.zb'), '<x-a></x-a>\n');
});

test('closure: imports followed through drafts; packages from node_modules, else the Builder\'s Zubra UI; comments ignored', async () => {
  const files = {
    '/page.zb': PAGE,
    '/card.zb': "<script>\n  import './badge.zb'\n</script>\n<x-card>\n  <x-badge></x-badge>\n</x-card>\n",
    '/badge.zb': '<x-badge></x-badge>\n',
    '/old.zb': '<x-old></x-old>\n',
    '/words.js': "export const word = 'saved';\n",
    '/node_modules/zubra-ui/components/action-button.zb': '<action-button>installed</action-button>\n',
  };
  const { sources } = project(files);
  const closure = await sources.closure('/page.zb');
  assert.deepEqual(Object.keys(closure).sort(), ['/badge.zb', '/card.zb', '/page.zb', 'zubra-ui/components/action-button.zb']);
  assert.match(closure['zubra-ui/components/action-button.zb'], /installed/);
  // A draft changes what is followed.
  sources.draft('/card.zb', '<x-card></x-card>\n');
  assert.ok(!('/badge.zb' in (await sources.closure('/page.zb'))));
  // Not installed in the folder: the Builder's Zubra UI, and a note saying so, once.
  const bare = project({ '/page.zb': PAGE, '/card.zb': '<x-card></x-card>\n' }, { library: { sources: { '/components/action-button.zb': '<action-button>builder</action-button>\n' }, commit: 'abc1234' } });
  assert.match((await bare.sources.closure('/page.zb'))['zubra-ui/components/action-button.zb'], /builder/);
  assert.match(bare.sources.takeNotes()[0], /isn't in this folder's node_modules.*abc1234/);
  assert.deepEqual(bare.sources.takeNotes(), []);
});

test('closure: a file added since the folder was opened is found and listed; a missing import is left out; a missing entry throws', async () => {
  const files = { '/page.zb': "<script>\n  import './new.zb'\n  import './nowhere.zb'\n</script>\n<x-page></x-page>\n" };
  const { store, sources, added } = project(files);
  await store.write('/new.zb', '<x-new></x-new>\n', null); // written by another editor
  const closure = await sources.closure('/page.zb');
  assert.deepEqual(Object.keys(closure).sort(), ['/new.zb', '/page.zb']);
  assert.deepEqual(added, ['/new.zb']);
  assert.ok(sources.keys().includes('/new.zb'));
  // A file it never knew of: nothing. One it knew, deleted since: that is the caller's to decide.
  assert.deepEqual(await sources.closure('/never.zb'), {});
  // (A file it holds stays as held: noticing a deletion is the workspace's sync, before each preview.)
  const fresh = project({ '/a.zb': '<x-a></x-a>\n' });
  await fresh.store.write('/a.zb', null, '<x-a></x-a>\n');
  await assert.rejects(fresh.sources.closure('/a.zb'));
});

test('scripts: read fresh from the folder each time; a package\'s from its node_modules, not a file of the same path', async () => {
  const files = {
    '/page.zb': PAGE,
    '/card.zb': '<x-card></x-card>\n',
    '/words.js': "import { more } from './more.mjs'\nexport const word = 'saved' + more;\n",
    '/more.mjs': "export const more = '!';\n",
    '/node_modules/kit/widget.zb': "<script>\n  import { help } from './help.js'\n</script>\n<x-widget>{help}</x-widget>\n",
    '/node_modules/kit/help.js': "export const help = 'from the package';\n",
    '/kit/help.js': "export const help = 'the wrong file';\n",
  };
  const { store, sources } = project(files);
  const closure = await sources.closure('/page.zb');
  assert.deepEqual(Object.keys(await sources.scripts(closure)).sort(), ['/more.mjs', '/words.js']);
  await store.write('/words.js', "export const word = 'changed';\n", files['/words.js']);
  assert.match((await sources.scripts(closure))['/words.js'], /changed/);
  const widget = await sources.scripts({ 'kit/widget.zb': files['/node_modules/kit/widget.zb'] });
  assert.match(widget['kit/help.js'], /from the package/);
});

test('importers: the files that use a component, directly or through others, as they are typed', async () => {
  const files = {
    '/badge.zb': '<x-badge></x-badge>\n',
    '/card.zb': "<script>\n  import './badge.zb'\n</script>\n<x-card></x-card>\n",
    '/page.zb': "<script>\n  import './card.zb'\n</script>\n<x-page></x-page>\n",
    '/other.zb': '<x-other></x-other>\n',
  };
  const { sources } = project(files);
  assert.deepEqual(await sources.importers('/badge.zb'), ['/card.zb', '/page.zb']);
  sources.draft('/other.zb', "<script>\n  import './badge.zb'\n</script>\n<x-other></x-other>\n");
  assert.deepEqual(await sources.importers('/badge.zb'), ['/card.zb', '/other.zb', '/page.zb']);
  // The library: every Zubra UI component is a candidate.
  const library = project({ '/components/a.zb': "<script>\n  import './b.zb'\n</script>\n<x-a></x-a>\n", '/components/b.zb': '<x-b></x-b>\n' }, { folder: false, library: { sources: { '/components/a.zb': '', '/components/b.zb': '' }, commit: 'x' } });
  assert.deepEqual(await library.sources.importers('/components/b.zb'), ['/components/a.zb']);
});
