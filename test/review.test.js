// Regressions for the defects the B1 review found (each was reproduced before it was fixed).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { demos } from 'zubra-ui/site/demos.js';
import { EditRefused, addedErrors, applyEdit, insertAttribute } from '../src/core/edit.js';
import { bindingOf, propEdit, propsOf, valueFromInput } from '../src/core/props.js';
import { scan } from '../src/core/scanner.js';
import { memoryStore } from '../src/core/stores.js';
import { parseLiteral, printLiteral, readValue, writeValue } from '../src/core/values.js';
import { Workspace } from '../src/core/workspace.js';
import { compilePreview, previewDocument, previewModules } from '../src/preview/build.js';
import { instanceFor } from '../src/app/instance.js';
import { loadCompiler, root } from './helpers.js';

const compiler = loadCompiler();
const DOTTED_I = String.fromCodePoint(0x130); // lower-cases to two UTF-16 units
const NEL = String.fromCodePoint(0x85);

test('a script or style body ends at its close tag whatever Unicode comes before it', () => {
  for (const src of [
    `<style>p::after { content: "${DOTTED_I}" }</style>\n<x-a>\n  <p class="a">hi</p>\n</x-a>\n`,
    `<script>// ${DOTTED_I.repeat(32)}\nlet n = 1;</script>\n<x-a>\n  <p class="a">hi</p>\n</x-a>\n`,
  ]) {
    assert.ok(compiler.parses('x.zb', src).ok);
    const doc = scan(src);
    assert.equal(doc.host?.name, 'x-a');
    assert.deepEqual(doc.elements.map((e) => e.name), [src.startsWith('<style') ? 'style' : 'script', 'x-a', 'p']);
  }
});

test('markup in braces is recognised after a NEL, as the parser trims it', () => {
  const src = `<script>let ok = true;</script>\n<x-a>{ok &&${NEL}<b>it's</b>}<p class="q">x</p></x-a>\n`;
  assert.ok(compiler.parses('x.zb', src).ok);
  const doc = scan(src);
  assert.equal(doc.tokens.filter((t) => t.kind === 'bogus').length, 0);
  assert.deepEqual(doc.elements.map((e) => e.name), ['script', 'x-a', 'p']);
});

test('a new attribute line in a lone-CR file uses CR', () => {
  const src = '<x-a>\r  <p\r    class="a"\r    id="b"\r  >hi</p>\r</x-a>\r';
  const doc = scan(src);
  assert.equal(doc.eol, '\r');
  const edit = insertAttribute(doc, doc.elements[1], 'title="t"');
  assert.equal(edit.text, '\r    title="t"');
});

test('use sites: text with a character reference is read-only, and `&` is written as a string expression', () => {
  const child = '<x-card title="t">\n  <b>{title}</b>\n</x-card>\n';
  const parent = "<script>\n  import './x-card.zb'\n</script>\n<x-page>\n  <x-card title=\"R &amp; D\"></x-card>\n</x-page>\n";
  const files = { '/x-card.zb': child, '/x-page.zb': parent };
  const doc = scan(parent);
  const card = doc.elements.find((e) => e.name === 'x-card');
  const title = propsOf(compiler.manifest('/x-card.zb', files).declaration).find((p) => p.name === 'title');
  assert.equal(readValue(parent, card.tag.attrs[0], { useSite: true }).kind, 'expression');
  assert.equal(bindingOf(doc, card, title, { host: false }).editable, false);
  // On a fresh use site, a value with `&` goes in as a string expression, which means what it says.
  const plain = parent.replace(' title="R &amp; D"', '');
  const plainDoc = scan(plain);
  const edit = propEdit(plainDoc, plainDoc.elements.find((e) => e.name === 'x-card'), title, 'R & D', { host: false });
  assert.equal(edit.text, ' title={"R & D"}');
  assert.equal(writeValue('a & b', { kind: 'none' }, { useSite: false }), '"a & b"', 'host defaults are not decoded: kept as text');
});

test('use sites: a camelCase spelling of a prop is not the prop', () => {
  const child = '<x-a foo-bar="d">\n  <b>{fooBar}</b>\n</x-a>\n';
  const decl = compiler.manifest('/x-a.zb', { '/x-a.zb': child }).declaration;
  const prop = propsOf(decl).find((p) => p.name === 'fooBar');
  assert.equal(prop.attribute, 'foo-bar');
  const parent = scan('<x-p>\n  <x-a fooBar="u"></x-a>\n</x-p>\n');
  const binding = bindingOf(parent, parent.elements[1], prop, { host: false });
  assert.equal(binding.editable, false);
  assert.match(binding.reason, /isn't the prop/);
});

test('numbers: non-finite values are refused, not written as null', () => {
  assert.deepEqual(valueFromInput({ control: 'number' }, 'Infinity'), { error: 'a finite number' });
  assert.deepEqual(valueFromInput({ control: 'number' }, '1e999'), { error: 'a finite number' });
  assert.throws(() => printLiteral(Infinity), RangeError);
  assert.equal(parseLiteral('1e999').ok, false);
  assert.equal(printLiteral(-0), '-0');
});

test('a number with a leading zero is not a literal: in a module it is a syntax error', () => {
  for (const text of ['010', '08', '09.5', '-010', '00', '[1, 07]', '{ 01: 1 }']) assert.equal(parseLiteral(text).ok, false, text);
  for (const [text, value] of [['0', 0], ['-0.5', -0.5], ['0.25', 0.25], ['10', 10], ['0e3', 0], ['.5', 0.5], ['{ 0: 1, 10: 2 }', { 0: 1, 10: 2 }]]) assert.deepEqual(parseLiteral(text), { ok: true, value }, text);
});

test('a __proto__ key is not a literal the Builder reads', () => {
  assert.equal(parseLiteral('{ __proto__: [1] }').ok, false);
  assert.equal(parseLiteral('{ "__proto__": { a: 1 } }').ok, false);
});

test('edits made back to back both land, in order, with their undo steps', async () => {
  const key = '/a.zb';
  const store = memoryStore({ [key]: '<x-a>\n  <p class="a" id="b">hi</p>\n</x-a>\n' });
  const workspace = new Workspace({ compiler, store });
  await workspace.read(key);
  const set = (name, value) => (doc) => ({ ...doc.elements[1].tag.attrs.find((a) => doc.src.slice(a.name.start, a.name.end) === name).value, text: `"${value}"`, start: doc.elements[1].tag.attrs.find((a) => doc.src.slice(a.name.start, a.name.end) === name).value.start, end: doc.elements[1].tag.attrs.find((a) => doc.src.slice(a.name.start, a.name.end) === name).value.end });
  const results = await Promise.allSettled([workspace.edit(key, set('class', 'x')), workspace.edit(key, set('id', 'y'))]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'fulfilled']);
  assert.equal(store.peek(key), '<x-a>\n  <p class="x" id="y">hi</p>\n</x-a>\n');
  assert.equal(workspace.done.length, 2);
  await workspace.undo();
  await workspace.undo();
  assert.equal(store.peek(key), '<x-a>\n  <p class="a" id="b">hi</p>\n</x-a>\n');
});

test('the preview: modules the compiler won\'t join run as separate modules', () => {
  const files = {
    '/x-a.zb': "<script>\n  import { id as label } from '@zubra/runtime'\n  import './x-b.zb'\n  const v = label\n</script>\n<x-a>\n  <x-b></x-b>\n</x-a>\n",
    '/x-b.zb': "<script>\n  import { hasSlot as label } from '@zubra/runtime'\n  const w = label('x')\n</script>\n<x-b>\n  <p>b</p>\n</x-b>\n",
  };
  const compiled = compilePreview(compiler, files, '/x-a.zb');
  assert.ok(compiled.ok);
  assert.equal(compiler.join('__builder/preview.js', compiled.modules).ok, false, 'join refuses these');
  const modules = previewModules(compiler, compiled.modules);
  assert.equal(modules.length, 2);
  for (const code of modules) assert.doesNotMatch(code, /import\s+["']\.\//);
});

test('the preview: module text is never rewritten for an inline script', () => {
  const code = 'const strip = (s) => s.replace(/<!--[^]*?-->/gu, ""); const tag = String.raw`</script>`;';
  const html = previewDocument({ modules: [code], instance: { tag: 'x-a', at: '0:0' }, assets: { origin: 'http://localhost', runtime: {}, styles: [] }, channel: 'c' });
  const src = /<script type="module" src="([^"]+)"/.exec(html)[1].replace(/&amp;/g, '&');
  assert.equal(decodeURIComponent(src.slice(src.indexOf(',') + 1)), code);
  assert.doesNotMatch(html.slice(html.indexOf('<body>')), /<!--/);
});

test('the preview: demo content fills a default that is only a placeholder object', () => {
  const src = readFileSync(join(root, 'node_modules', 'zubra-ui', 'components', 'chat-message.zb'), 'utf8');
  const instance = instanceFor(scan(src), demos['chat-message']);
  assert.ok('message' in instance.props, JSON.stringify(Object.keys(instance.props)));
});

test('an edit that adds a compile error is refused before it is written; one that adds none goes through', async () => {
  const list = '<x-list items={[]}>\n  <b>{items.length}</b>\n</x-list>\n';
  const page = "<script>\n  import './x-list.zb'\n</script>\n<x-page>\n  <x-list items={[1, 2]}></x-list>\n</x-page>\n";
  // A literal of the wrong kind for the prop (its default is an array): ZB4007.
  assert.deepEqual(addedErrors(compiler, '/x-page.zb', { '/x-list.zb': list }, page, page.replace('{[1, 2]}', '"three"')).map((d) => d.code), ['ZB4007']);
  assert.deepEqual(addedErrors(compiler, '/x-page.zb', { '/x-list.zb': list }, page, page.replace('{[1, 2]}', '{[3, 4]}')), []);
  // An error the file already had doesn't count: a broken file can still be edited.
  const broken = page.replace('{[1, 2]}', '{7}');
  assert.deepEqual(addedErrors(compiler, '/x-page.zb', { '/x-list.zb': list }, broken, broken.replace('<x-page>', '<x-page title="t">')), []);
  // Through the workspace: refused, nothing written, no history.
  const store = memoryStore({ '/x-page.zb': page, '/x-list.zb': list });
  const verify = async (key, before, after) => {
    const added = addedErrors(compiler, key, { '/x-list.zb': list }, before, after);
    if (added.length) throw new EditRefused('the edit would stop the file compiling', added);
  };
  const workspace = new Workspace({ compiler, store, verify });
  const props = propsOf(compiler.manifest('/x-list.zb', { '/x-list.zb': list }).declaration);
  const items = props.find((prop) => prop.name === 'items');
  await assert.rejects(workspace.edit('/x-page.zb', (doc) => propEdit(doc, doc.elements.find((e) => e.name === 'x-list'), items, 'three', { host: false })), /stop the file compiling: .*must be an array/);
  assert.equal(store.peek('/x-page.zb'), page);
  assert.equal(workspace.canUndo, false);
  const ok = await workspace.edit('/x-page.zb', (doc) => propEdit(doc, doc.elements.find((e) => e.name === 'x-list'), items, [3, 4], { host: false }));
  assert.equal(ok.changed, true);
});

test('a use-site prop written in upper case gets its own name when its value needs braces', () => {
  const tag = '<x-tag label="">\n  <b>{label}</b>\n</x-tag>\n';
  const page = "<script>\n  import './x-tag.zb'\n</script>\n<x-page>\n  <x-tag LABEL=\"Hi\"></x-tag>\n</x-page>\n";
  const label = propsOf(compiler.manifest('/x-tag.zb', { '/x-tag.zb': tag }).declaration).find((prop) => prop.name === 'label');
  const doc = scan(page);
  const element = doc.elements.find((e) => e.name === 'x-tag');
  const apply = (edit) => page.slice(0, edit.start) + edit.text + page.slice(edit.end);
  // Quoted text: the author's name stays.
  assert.match(apply(propEdit(doc, element, label, 'Bye', { host: false })), /<x-tag LABEL="Bye">/);
  // Both quotes in the value: braces, under the prop's own name, and the file compiles.
  const both = apply(propEdit(doc, element, label, 'it\'s "q"', { host: false }));
  assert.match(both, /<x-tag label=\{"it's \\"q\\""\}>/);
  assert.equal(compiler.compileJs('/x-page.zb', { '/x-page.zb': both, '/x-tag.zb': tag }).ok, true);
});

test('a layout by fmt keeps the file\'s line endings: lone CR, CRLF and LF', () => {
  const long = 'a very long title that will make the tag wrap over the print width of eighty characters';
  for (const eol of ['\r', '\r\n', '\n']) {
    const text = ['<x-a label="a">', '  <p>{label}</p>', '</x-a>', ''].join(eol);
    const doc = scan(text);
    const result = applyEdit(compiler, '/x.zb', text, insertAttribute(doc, doc.host, `title="${long}"`));
    assert.equal(result.formatted, true, JSON.stringify(eol));
    const breaks = result.text.match(/\r\n|\r|\n/g);
    assert.ok(breaks.every((b) => b === eol), `${JSON.stringify(eol)}: ${JSON.stringify([...new Set(breaks)])}`);
  }
});

test('undo of a file that can no longer be written drops its steps, so the rest of the history is reachable', async () => {
  const files = { '/a.zb': '<x-a label="a">\n  <b>{label}</b>\n</x-a>\n', '/b.zb': '<x-b label="b">\n  <b>{label}</b>\n</x-b>\n' };
  const held = new Map(Object.entries(files));
  const gone = new Set();
  // A folder where /a.zb is deleted behind the Builder's back after it was edited.
  const store = {
    async keys() { return [...held.keys()].filter((k) => !gone.has(k)); },
    async read(key) { if (gone.has(key)) throw Object.assign(new Error('gone'), { name: 'NotFoundError' }); return held.get(key); },
    async write(key, text, expected) { if (gone.has(key)) throw Object.assign(new Error('gone'), { name: 'NotFoundError' }); if (held.get(key) !== expected) throw new Error('conflict'); held.set(key, text); },
  };
  const workspace = new Workspace({ compiler, store });
  const label = (key) => (doc) => setAttributeEdit(doc, key);
  const setAttributeEdit = (doc, value) => ({ start: doc.host.tag.attrs[0].value.start, end: doc.host.tag.attrs[0].value.end, text: `"${value}"` });
  await workspace.edit('/b.zb', label('b2'));
  await workspace.edit('/a.zb', label('a2'));
  gone.add('/a.zb');
  await assert.rejects(workspace.undo(), (error) => error.key === '/a.zb');
  // The dead step is gone; the next undo reaches /b.zb's.
  assert.equal(workspace.canUndo, true);
  const step = await workspace.undo();
  assert.equal(step.key, '/b.zb');
  assert.equal(held.get('/b.zb'), files['/b.zb']);
});

test('the edit check covers the files that use the edited one, and says when it couldn\'t check', async () => {
  const { verifier } = await import('../src/app/commit.js');
  const { importersIn } = await import('../src/core/imports.js');
  const { resolveKey } = await import('../src/preview/build.js');
  const list = '<x-list items={[]}>\n  <b>{items.length}</b>\n</x-list>\n';
  const page = "<script>\n  import './x-list.zb'\n</script>\n<x-page>\n  <x-list items={[1, 2]}></x-list>\n</x-page>\n";
  const shell = "<script>\n  import './x-page.zb'\n</script>\n<x-shell>\n  <x-page></x-page>\n</x-shell>\n";
  const texts = { '/x-list.zb': list, '/x-page.zb': page, '/x-shell.zb': shell };
  assert.deepEqual(importersIn(texts, '/x-list.zb', resolveKey), ['/x-page.zb', '/x-shell.zb']);
  const filesFor = async (key) => {
    const files = {};
    const visit = (k) => { if (k in files || !(k in texts)) return; files[k] = texts[k]; for (const m of texts[k].matchAll(/import '\.\/([^']+)'/g)) visit(`/${m[1]}`); };
    visit(key);
    return files;
  };
  const verify = verifier(compiler, filesFor, async (key) => importersIn(texts, key, resolveKey));
  // The component's own default turned from a list to text: fine for it, but its user passes a list.
  await assert.rejects(verify('/x-list.zb', list, list.replace('items={[]}', 'items=""')), /stop \/x-page\.zb, which uses this file, compiling/);
  assert.equal(await verify('/x-list.zb', list, list.replace('items={[]}', 'items={[0]}')), null);
  // A file that already has an error: the edit goes through, with a note that it wasn't checked.
  const broken = page.replace('{[1, 2]}', '"text"');
  const note = await verifier(compiler, async () => ({ '/x-list.zb': list, '/x-page.zb': broken }))('/x-page.zb', broken, broken.replace('<x-page>', '<x-page data-x="1">'));
  assert.match(note, /couldn't check this edit/);
  // A byte-order mark doesn't hide an edit's error any more.
  const bom = `${String.fromCharCode(0xfeff)}${page}`;
  await assert.rejects(verifier(compiler, async () => ({ '/x-list.zb': list, '/x-page.zb': bom }))('/x-page.zb', bom, bom.replace('{[1, 2]}', '"three"')), /stop the file compiling/);
});
