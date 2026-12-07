// The preview session (src/preview/session.js), through its interface (`show`, `tell`, and what it
// calls back), with a real compiler, Workspace and sources, and frames that the test drives
// (test/fakes/frames.js) in place of the DOM.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSources } from '../src/core/sources.js';
import { pathOf, scan } from '../src/core/scanner.js';
import { memoryStore } from '../src/core/stores.js';
import { Workspace } from '../src/core/workspace.js';
import { createPreview } from '../src/preview/session.js';
import { fakeFrames } from './fakes/frames.js';
import { loadCompiler } from './helpers.js';

const compiler = loadCompiler();

const CARD = '<x-card>\n  <h2>Title</h2>\n  <p>Body</p>\n</x-card>\n';
const PAGE = "<script>\n  import './card.zb'\n</script>\n<x-page>\n  <x-card></x-card>\n</x-page>\n";

function setup(files = { '/card.zb': CARD, '/page.zb': PAGE }, options = {}) {
  const store = memoryStore(files);
  const workspace = new Workspace({ compiler, store });
  const sources = createSources({ workspace, store, keys: Object.keys(files), folder: true, onAdded: () => {} });
  const frames = fakeFrames();
  const picks = [];
  const notes = [];
  let relists = 0;
  let tokens = 0;
  const preview = createPreview({
    compiler,
    frames,
    assets: { origin: 'http://builder.test', runtime: {}, styles: [], imports: {} },
    manifestOf: (key, all) => (key in all ? compiler.manifest(key, all).declaration : null),
    relist: async () => { relists++; await options.relist?.(); },
    onPick: (pick) => picks.push(pick),
    onNote: (note) => notes.push(note),
    token: () => `channel-${++tokens}`,
  });
  return { store, workspace, sources, frames, preview, picks, notes, relists: () => relists, host: {} };
}

/** Show `entry` in `host` and make its frame load and say it is ready. */
async function shown(t, entry, host = t.host) {
  const result = await t.preview.show({ entry, workspace: t.workspace, sources: t.sources, host });
  assert.equal(result.kind, 'shown');
  const frame = t.frames.last;
  frame.load();
  frame.say({ channel: frame.channel, zb: 'ready' });
  return frame;
}

/** The `at` mark of the `index`th tag named `name` in `text`. */
const markOf = (text, name, index = 0) => `0:${scan(text).elements.filter((e) => e.name === name)[index].start}`;

test('show: the project\'s real output in a fresh frame, on its own channel; then ready: mode, then highlight', async () => {
  const t = setup();
  const result = await t.preview.show({ entry: '/card.zb', workspace: t.workspace, sources: t.sources, host: t.host });
  assert.equal(result.kind, 'shown');
  assert.equal(result.problems, '');
  assert.deepEqual(Object.keys(result.files), ['/card.zb']);
  const frame = t.frames.last;
  assert.equal(t.host.shows.frame, frame);
  assert.equal(frame.title, 'Preview of /card.zb');
  assert.match(frame.srcdoc, /channel-1/);
  // Not ready: nothing is posted, whatever the Builder wants.
  const doc = scan(CARD);
  t.preview.tell({ picking: false, selection: pathOf(doc, doc.elements.find((e) => e.name === 'h2')) });
  assert.deepEqual(frame.posted, []);
  // Ready on another channel: not heard.
  frame.load();
  frame.say({ channel: 'channel-0', zb: 'ready' });
  assert.equal(frame.ready, false);
  frame.say({ channel: frame.channel, zb: 'ready' });
  assert.equal(frame.ready, true);
  assert.deepEqual(frame.posted, [
    { zb: 'mode', picking: false },
    { zb: 'highlight', at: markOf(CARD, 'h2') },
  ]);
});

test('a pick maps through the text the frame was built from (a draft), and so does a highlight', async () => {
  const t = setup();
  const draft = '<x-card>\n  <p>New first</p>\n  <h2>Title</h2>\n  <p>Body</p>\n</x-card>\n';
  t.sources.draft('/card.zb', draft);
  const frame = await shown(t, '/card.zb');
  const doc = scan(draft);
  const h2 = doc.elements.find((e) => e.name === 'h2');
  // The innermost mark in the opened file wins; marks of other files are the insides of components.
  frame.say({ channel: frame.channel, zb: 'select', chain: ['1:40', markOf(draft, 'h2'), '0:0'], via: 'pointer', devtools: { component: { tag: 'x-card', file: '/card.zb', at: { line: 3 } } } });
  assert.deepEqual(t.picks.at(-1), { path: pathOf(doc, h2), via: 'pointer', devtools: { tag: 'x-card', file: '/card.zb', line: 3 }, frame: null });
  // No mark in the opened file (the stage around it): the component itself.
  frame.say({ channel: frame.channel, zb: 'select', chain: ['1:12'], via: 'keyboard' });
  assert.deepEqual(t.picks.at(-1), { path: pathOf(doc, doc.host), via: 'keyboard', devtools: null, frame: null });
  // A mark that names no tag: a pick of nothing (the Builder still takes the focus back).
  frame.say({ channel: frame.channel, zb: 'select', chain: ['0:5'], via: 'pointer' });
  assert.equal(t.picks.at(-1).path, null);
  // The highlight of a path is its tag in the draft, not in the saved file.
  frame.posted.length = 0;
  t.preview.tell({ selection: pathOf(doc, h2) });
  assert.deepEqual(frame.posted, [{ zb: 'highlight', at: markOf(draft, 'h2') }]);
  assert.notEqual(markOf(draft, 'h2'), markOf(CARD, 'h2'));
  t.preview.tell({ selection: null });
  assert.deepEqual(frame.posted.at(-1), { zb: 'highlight', at: null });
});

test('what the frame says is checked field by field: forged messages are dropped or reduced', async () => {
  const t = setup();
  const frame = await shown(t, '/card.zb');
  const say = (data) => frame.say(data);
  say(null);
  say('select');
  say({ zb: 'select', chain: [] }); // no channel
  say({ channel: frame.channel, zb: 'select', chain: 'nope' });
  say({ channel: frame.channel, zb: 'select', chain: Array(65).fill('0:0') });
  say({ channel: frame.channel, zb: 'undo' });
  say({ channel: frame.channel, zb: 'write', key: '/card.zb', text: 'owned' });
  assert.deepEqual(t.picks, []);
  // Bad marks are left out; odd devtools and via reduced to plain values.
  say({ channel: frame.channel, zb: 'select', chain: [42, { at: 1 }, '0:x', markOf(CARD, 'p')], via: 'mouse', devtools: { component: { tag: 7, file: {}, at: { line: 'x' } } } });
  const doc = scan(CARD);
  assert.deepEqual(t.picks, [{ path: pathOf(doc, doc.elements.find((e) => e.name === 'p')), via: 'pointer', devtools: { tag: '', file: '', line: null }, frame: null }]);
  say({ channel: frame.channel, zb: 'error', message: { toString: () => 'sneaky' } });
  say({ channel: frame.channel, zb: 'error', message: 'x'.repeat(1000) });
  assert.deepEqual(t.notes.map((n) => n.text.length), ['The preview reported an error: an error'.length, 'The preview reported an error: '.length + 300]);
  assert.ok(t.notes.every((n) => n.tone === 'danger'));
});

test('the latest show wins: an older, slower one changes nothing', async () => {
  const t = setup();
  let open;
  const gate = new Promise((resolve) => { open = resolve; });
  const slow = { ...t.sources, closure: async (entry) => { await gate; return t.sources.closure(entry); } };
  const first = t.preview.show({ entry: '/page.zb', workspace: t.workspace, sources: slow, host: t.host });
  const second = await t.preview.show({ entry: '/card.zb', workspace: t.workspace, sources: t.sources, host: t.host });
  assert.equal(second.kind, 'shown');
  open();
  assert.deepEqual(await first, { kind: 'overtaken' });
  assert.equal(t.frames.frames.length, 1);
  assert.equal(t.host.shows.frame.title, 'Preview of /card.zb');
});

test('while another entry is on its way, a pick from the frame still up selects nothing', async () => {
  const t = setup();
  const frame = await shown(t, '/card.zb');
  let open;
  const gate = new Promise((resolve) => { open = resolve; });
  const slow = { ...t.sources, closure: async (entry) => { await gate; return t.sources.closure(entry); } };
  const next = t.preview.show({ entry: '/page.zb', workspace: t.workspace, sources: slow, host: t.host });
  frame.say({ channel: frame.channel, zb: 'select', chain: [markOf(CARD, 'h2')], via: 'pointer' });
  assert.deepEqual(t.picks, [{ path: null, via: 'pointer', devtools: null, frame: null }]);
  open();
  assert.equal((await next).kind, 'shown');
  // The old frame is never heard again.
  frame.say({ channel: frame.channel, zb: 'select', chain: [markOf(CARD, 'h2')], via: 'pointer' });
  assert.equal(t.picks.length, 1);
  assert.equal(frame.attached(), false);
});

test('a frame that loads a second time left the page the Builder wrote: never heard again', async () => {
  const t = setup();
  const frame = await shown(t, '/card.zb');
  frame.load();
  assert.equal(frame.ready, false);
  assert.match(t.notes.at(-1).text, /left the page the Builder made for it/);
  frame.say({ channel: frame.channel, zb: 'select', chain: [markOf(CARD, 'h2')], via: 'pointer' });
  assert.deepEqual(t.picks, []);
  frame.posted.length = 0;
  t.preview.tell({ picking: true, selection: [0] });
  assert.deepEqual(frame.posted, []);
});

test('code that doesn\'t compile: a note with the problems, and no frame left up', async () => {
  const t = setup();
  const frame = await shown(t, '/card.zb');
  t.sources.draft('/card.zb', '<x-card>\n  <p>{</p>\n</x-card>\n');
  const result = await t.preview.show({ entry: '/card.zb', workspace: t.workspace, sources: t.sources, host: t.host });
  assert.equal(result.kind, 'failed');
  assert.match(result.problems, /^\/card\.zb:2:/m);
  assert.equal(t.host.shows.note.heading, 'No preview');
  assert.match(t.host.shows.note.text, /doesn't compile as it is/);
  assert.equal(frame.attached(), false);
  t.preview.tell({ selection: [0] });
  frame.say({ channel: frame.channel, zb: 'select', chain: [], via: 'pointer' });
  assert.deepEqual(t.picks, []);
});

test('a file deleted outside the Builder: the folder is listed again once, then a note says why', async () => {
  const t = setup();
  await shown(t, '/card.zb');
  await t.store.write('/card.zb', null, CARD);
  const result = await t.preview.show({ entry: '/card.zb', workspace: t.workspace, sources: t.sources, host: t.host });
  assert.equal(result.kind, 'error');
  assert.equal(t.relists(), 1);
  assert.match(result.message, /deleted or renamed outside the Builder/);
  assert.match(t.host.shows.note.text, /couldn't build the preview of \/card\.zb/);
  assert.equal(t.notes.at(-1).tone, 'danger');
});

test('a file changed outside the Builder is shown as it is now, and said', async () => {
  const t = setup();
  await shown(t, '/card.zb');
  const changed = CARD.replace('Title', 'Renamed');
  await t.store.write('/card.zb', changed, CARD);
  const result = await t.preview.show({ entry: '/card.zb', workspace: t.workspace, sources: t.sources, host: t.host });
  assert.equal(result.files['/card.zb'], changed);
  assert.match(t.notes.at(-1).text, /\/card\.zb changed outside the Builder/);
});

test('no entry: a note; moving to another host empties the one before', async () => {
  const t = setup();
  const other = {};
  await shown(t, '/card.zb', other);
  const result = await t.preview.show({ entry: null, host: t.host, empty: { heading: 'File gone', text: 'Pick another one.' } });
  assert.deepEqual(result, { kind: 'empty' });
  assert.deepEqual(t.host.shows, { note: { heading: 'File gone', text: 'Pick another one.' } });
  assert.equal(other.shows, null);
});

const SHELL = "<app-shell route={{ path: '/' }}>\n  <header>\n    <a href=\"/\">Home</a>\n  </header>\n  <zb-slot></zb-slot>\n</app-shell>\n";
const HOME = "<script>\n  'use route /'\n</script>\n<home-page title=\"Home\">\n  <h1>{title}</h1>\n</home-page>\n";

test('a page in its frames: drawn inside them as the router draws it; a pick in a frame is the frame\'s', async () => {
  const t = setup({ '/components/app.zb': SHELL, '/components/home-page.zb': HOME });
  const route = { path: '/', pattern: '/', params: {} };
  const result = await t.preview.show({ entry: '/components/home-page.zb', workspace: t.workspace, sources: t.sources, host: t.host, within: [{ key: '/components/app.zb', props: { route } }] });
  assert.equal(result.kind, 'shown');
  assert.deepEqual(result.frames, ['/components/app.zb']);
  const frame = t.frames.last;
  // The page, inside the shell: the shell's mark is file 1's (the page is file 0).
  assert.match(frame.srcdoc, /<app-shell data-zb-frame="0" data-zb-at="1:\d+"><home-page data-zb-instance data-zb-at="0:\d+"><\/home-page><\/app-shell>/);
  assert.match(frame.srcdoc, /"frames":\[\{"tag":"app-shell","props":\{"route":\{"path":"\/","pattern":"\/","params":\{\}\}\}\}\]/);
  frame.load();
  frame.say({ channel: frame.channel, zb: 'ready' });
  const shellAt = `1:${scan(SHELL).host.start}`;
  // A click in the frame's header: the frame's, not the page's.
  frame.say({ channel: frame.channel, zb: 'select', chain: [`1:${SHELL.indexOf('<a ')}`, shellAt], via: 'pointer' });
  assert.deepEqual(t.picks.at(-1), { path: null, via: 'pointer', devtools: null, frame: '/components/app.zb' });
  // A click in the page (inside the frame): the page's tag.
  const doc = scan(HOME);
  const h1 = doc.elements.find((e) => e.name === 'h1');
  frame.say({ channel: frame.channel, zb: 'select', chain: [`0:${h1.start}`, `0:${doc.host.start}`, shellAt], via: 'pointer' });
  assert.deepEqual(t.picks.at(-1), { path: pathOf(doc, h1), via: 'pointer', devtools: null, frame: null });
});

test('a frame that doesn\'t compile: the page alone, and the note says which frame', async () => {
  const t = setup({ '/components/app.zb': '<app-shell>\n  <p>{</p>\n</app-shell>\n', '/components/home-page.zb': HOME });
  const result = await t.preview.show({ entry: '/components/home-page.zb', workspace: t.workspace, sources: t.sources, host: t.host, within: [{ key: '/components/app.zb', props: {} }] });
  assert.equal(result.kind, 'shown');
  assert.deepEqual(result.frames, []);
  assert.doesNotMatch(t.frames.last.srcdoc, /<app-shell/);
  assert.match(t.notes.at(-1).text, /shown without its frame: \/components\/app\.zb doesn't compile/);
  // Variants: the component alone, never in its frames.
  const varied = await t.preview.show({ entry: '/components/home-page.zb', workspace: t.workspace, sources: t.sources, host: t.host, variants: true, within: [{ key: '/components/app.zb', props: {} }] });
  assert.deepEqual(varied.frames, []);
});

test('a frame the Map named but whose file is gone: the page alone, and the note says which', async () => {
  const t = setup({ '/components/home-page.zb': HOME });
  const result = await t.preview.show({ entry: '/components/home-page.zb', workspace: t.workspace, sources: t.sources, host: t.host, within: [{ key: '/components/app.zb', props: {} }] });
  assert.equal(result.kind, 'shown');
  assert.deepEqual(result.frames, []);
  assert.match(t.notes.at(-1).text, /shown without \/components\/app\.zb: it can't be read/);
});
