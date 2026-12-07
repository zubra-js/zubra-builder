// The Workbench (write a component's code, see what it becomes, read what each part does),
// tested through its modules' interfaces: outputsOf (src/core/outputs.js), explain
// (src/core/explain.js), componentFile (src/core/scaffold.js), and Workspace's replace and create.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explain } from '../src/core/explain.js';
import { outputsOf } from '../src/core/outputs.js';
import { componentFile } from '../src/core/scaffold.js';
import { memoryStore } from '../src/core/stores.js';
import { Workspace } from '../src/core/workspace.js';
import { loadCompiler } from './helpers.js';

const compiler = loadCompiler();

const PAGE = [
  '<script>',
  "  'use route /orders/:id'",
  "  import { emit } from '@zubra/runtime'",
  "  import './order-line.zb'",
  '  export async function load({ params }) { return { title: `Order ${params.id}` } }',
  '  let open = false',
  '  const toggle = () => { open = !open; emit(\'toggled\', open) }',
  '</script>',
  '<style>',
  '  h1 { color: teal; }',
  '</style>',
  '<order-page title="" items={[]}>',
  '  <h1>{title}</h1>',
  '  <zb-each items={items} as="item" key={item.id}><order-line item={item}></order-line></zb-each>',
  '  <p zb-if={open}>Open</p>',
  '  <zb-slot name="actions"></zb-slot>',
  '  <button onclick={toggle}>Toggle</button>',
  '</order-page>',
  '',
].join('\n');
const LINE = '<order-line item={{}}>\n  <span>{item.name}</span>\n</order-line>\n';
const FILES = { '/order-page.zb': PAGE, '/order-line.zb': LINE };

test('outputs: every way the compiler can make a component, each saying what it is for', () => {
  const outputs = outputsOf(compiler, '/order-page.zb', FILES);
  assert.deepEqual(outputs.map((o) => o.id), ['html', 'js', 'element', 'css', 'dts', 'server', 'interface', 'manifest', 'html-data', 'tsx']);
  for (const output of outputs) {
    assert.equal(output.ok, true, `${output.id}: ${JSON.stringify(output.problems)}`);
    assert.ok(output.about.length > 20, output.id);
  }
  const byId = Object.fromEntries(outputs.map((o) => [o.id, o]));
  assert.match(byId.html.text, /<order-page\b/);
  assert.match(byId.js.text, /@zubra\/runtime/);
  assert.match(byId.css.text, /teal/);
  assert.match(byId.server.text, /load/);
  assert.equal(JSON.parse(byId.interface.text).route.pattern, '/orders/:id');
  // A component that isn't a page has no server half, and says why.
  const line = Object.fromEntries(outputsOf(compiler, '/order-line.zb', FILES).map((o) => [o.id, o]));
  assert.equal(line.server.ok, false);
  assert.match(line.server.note, /Only pages/);
  // Code that doesn't compile: each output says why, with the line, and nothing throws.
  const broken = outputsOf(compiler, '/order-page.zb', { ...FILES, '/order-page.zb': PAGE.replace('<h1>{title}</h1>', '<h1>{title}</h2>') });
  const js = broken.find((o) => o.id === 'js');
  assert.equal(js.ok, false);
  assert.ok(js.problems[0].line > 0, JSON.stringify(js.problems));
});

test('explain: each part of a component, in JavaScript terms, at its line', () => {
  const info = JSON.parse(compiler.request({ emit: 'interface', path: '/order-page.zb', files: FILES }).output);
  const notes = explain(PAGE, { interface: info });
  const kinds = new Set(notes.map((n) => n.kind));
  for (const kind of ['page', 'runtime', 'import', 'load', 'state', 'function', 'style', 'component', 'prop', 'expression', 'directive', 'slot', 'event', 'handler']) assert.ok(kinds.has(kind), `no ${kind} note: ${[...kinds]}`);
  const line = (kind, title) => notes.find((n) => n.kind === kind && (!title || n.title.includes(title)))?.line;
  assert.equal(line('page'), 2);
  assert.equal(line('load'), 5);
  assert.equal(line('state', 'open'), 6);
  assert.equal(line('component'), 12);
  assert.equal(line('prop', 'items'), 12);
  assert.equal(line('directive', 'zb-each'), 14);
  assert.equal(line('directive', 'zb-if'), 15);
  assert.equal(line('handler'), 17);
  assert.match(notes.find((n) => n.kind === 'event').text, /ontoggled=\{/);
  assert.match(notes.find((n) => n.kind === 'prop' && n.title.includes('items')).text, /unknown\[\]/);
  // In file order, so the panel reads top to bottom.
  assert.deepEqual(notes.map((n) => n.start), [...notes.map((n) => n.start)].sort((a, b) => a - b));
  // A file with no root element yet: what a component needs, not an error.
  assert.match(explain('<script>\n  let x = 1\n</script>\n')[0].text, /one root element/);
});

test('scaffold: a component, a page and a frame from a few answers, each compiling', () => {
  const card = componentFile({ tag: 'order-card', props: [{ name: 'title', kind: 'text', start: 'An "order" & more' }, { name: 'total', kind: 'number' }, { name: 'paid', kind: 'yes/no' }, { name: 'lines', kind: 'list' }], slot: true });
  const page = componentFile({ tag: 'order-page', route: '/orders/:id', uses: [{ path: './order-card.zb', tag: 'order-card' }] });
  const frame = componentFile({ tag: 'shop-frame', layout: '/shop', root: true });
  const shell = componentFile({ tag: 'app-shell', layout: '/' });
  const files = { '/order-card.zb': card.text, '/order-page.zb': page.text, '/shop-frame.zb': frame.text, '/app-shell.zb': shell.text };
  for (const key of Object.keys(files)) {
    const compiled = compiler.compileJs(key, files);
    assert.equal(compiled.ok, true, `${key}: ${JSON.stringify(compiled.diagnostics)}\n${files[key]}`);
  }
  const route = JSON.parse(compiler.request({ emit: 'interface', path: '/order-page.zb', files }).output).route;
  assert.deepEqual([route.kind, route.pattern, route.load], ['page', '/orders/:id', true]);
  assert.equal(JSON.parse(compiler.request({ emit: 'interface', path: '/shop-frame.zb', files }).output).route.root, true);
  assert.equal(JSON.parse(compiler.request({ emit: 'interface', path: '/order-card.zb', files }).output).props.find((p) => p.name === 'title').default, 'An "order" & more');
  // Refused in words.
  assert.match(componentFile({ tag: 'Order' }).error, /lower case with at least one dash/);
  assert.match(componentFile({ tag: 'order-card', props: [{ name: 'Total', kind: 'number' }] }).error, /can't be a prop name/);
  assert.match(componentFile({ tag: 'order-page', route: 'orders' }).error, /starts with \//);
});

test('workspace: the code editor\'s save and a new file, each one undo step, never over another editor\'s change', async () => {
  const store = memoryStore({ '/a.zb': '<x-a>\n  <p>a</p>\n</x-a>\n' });
  const workspace = new Workspace({ compiler, store });
  // A save of text that doesn't compile is written (the person is writing); undo gives it back.
  const typed = '<x-a>\n  <p>a</p\n</x-a>\n';
  assert.equal((await workspace.replace('/a.zb', typed)).changed, true);
  assert.equal(store.peek('/a.zb'), typed);
  await workspace.undo();
  assert.equal(store.peek('/a.zb'), '<x-a>\n  <p>a</p>\n</x-a>\n');
  await workspace.redo();
  assert.equal(store.peek('/a.zb'), typed);
  // A new file: undo removes it, redo makes it again.
  await workspace.create('/b.zb', '<x-b></x-b>\n');
  assert.equal(store.peek('/b.zb'), '<x-b></x-b>\n');
  await workspace.undo();
  assert.equal(store.peek('/b.zb'), undefined);
  await workspace.redo();
  assert.equal(store.peek('/b.zb'), '<x-b></x-b>\n');
  // Never over a file that is already there, or one changed by another editor.
  await assert.rejects(workspace.create('/b.zb', 'again'), /changed outside the Builder/);
  await store.write('/a.zb', 'changed elsewhere', typed);
  await assert.rejects(workspace.replace('/a.zb', 'mine'), /changed outside the Builder/);
  assert.equal(store.peek('/a.zb'), 'changed elsewhere');
});
