// A whole app from scratch (src/core/starter.js, plan/decisions/0005-guided-start.md): the files
// it plans compile, Zubra's router accepts them, and the Map reads them as an app with its own
// server. Also the one change it makes to a person's own frame (a link to a new page), and the
// Workspace's multi-file change that writes them all as one undo step.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildTable } from '@zubra/router/table';
import { compileErrors } from '../src/core/edit.js';
import { appPlan, COMPONENTS, linkInFrame, pageTag, suggestedAddress, ZUBRA_VERSION } from '../src/core/starter.js';
import { memoryStore } from '../src/core/stores.js';
import { mapSystem, memoryReader } from '../src/core/system/index.js';
import { Workspace } from '../src/core/workspace.js';
import { loadCompiler, root } from './helpers.js';

const compiler = loadCompiler();
const ANSWERS = { name: 'Corner Bakery', pages: [{ title: 'Home', address: '/' }, { title: 'Our menu', address: '/menu' }, { title: 'An order', address: '/orders/:id' }] };
const filesOf = (plan) => Object.fromEntries(plan.files.map((file) => [file.key, file.text]));

/** What the app's own router would build from these files: as createRouter does (its names, then buildTable). */
function routerTable(files) {
  const entries = [];
  for (const key of Object.keys(files).filter((k) => k.startsWith(`${COMPONENTS}/`) && k.endsWith('.zb'))) {
    const described = compiler.request({ emit: 'interface', path: key, files });
    assert.ok(described.ok, `${key} describes: ${described.error}`);
    const info = JSON.parse(described.output);
    const name = key.slice(COMPONENTS.length + 1).replace(/\.zb$/, '');
    if (!info.route && name !== 'app') continue;
    entries.push({ name, file: key, props: info.props.map((p) => p.name), slots: info.slots, route: info.route });
  }
  return buildTable(entries);
}

test('a new app: every component compiles, the router accepts it, and the Map reads it as an app with its own server', async () => {
  const plan = appPlan(ANSWERS);
  assert.ok(plan.ok, plan.error);
  assert.deepEqual(plan.files.map((file) => file.key), [
    '/components/app.zb', '/components/home-page.zb', '/components/our-menu-page.zb', '/components/an-order-page.zb',
    '/components/error.zb', '/server.js', '/package.json', '/records/README.md', '/README.md', '/.gitignore',
  ]);
  assert.ok(plan.files.every((file) => file.why.length > 20), 'each file says what it is for');
  const files = filesOf(plan);
  for (const key of Object.keys(files).filter((k) => k.endsWith('.zb'))) assert.deepEqual(compileErrors(compiler, key, files), [], key);
  // Zubra's router: three pages, each inside the app's frame; no RouteError.
  const table = routerTable(files);
  assert.deepEqual(table.pages.map((page) => page.pattern).sort(), ['/', '/menu', '/orders/:id']);
  assert.deepEqual(table.layouts.map((layout) => layout.name), ['app']);
  assert.ok(table.pages.every((page) => page.layouts.includes('app')));
  // The Map: an app with a server, its frame, its pages and its error page, and nothing it doubts.
  const map = await mapSystem({ reader: memoryReader(files), compiler });
  assert.equal(map.kind, 'app');
  assert.equal(map.name, 'corner-bakery');
  assert.equal(map.componentsRoot.key, COMPONENTS);
  assert.deepEqual(map.pages.map((page) => page.address).sort(), ['/', '/menu', '/orders/[an order]']);
  assert.deepEqual(map.pages.find((page) => page.pattern === '/menu').title, 'Our menu');
  assert.equal(map.errorPage.key, '/components/error.zb');
  assert.deepEqual(map.problems, []);
});

test('the frame links to each page it can (not one whose address has a :param); the server and package are Zubra\'s', () => {
  const files = filesOf(appPlan(ANSWERS));
  const shell = files['/components/app.zb'];
  assert.match(shell, /<a href="\/" aria-current=\{route\.path === '\/' \? 'page' : null\}>Home<\/a>/);
  assert.match(shell, /<a href="\/menu" [^>]*>Our menu<\/a>/);
  assert.doesNotMatch(shell, /orders/);
  assert.match(shell, /<zb-slot><\/zb-slot>/);
  // The server: Zubra's server, then its router, then the error page for any other address.
  const server = files['/server.js'];
  assert.match(server, /import \{ createZubra \} from '@zubra\/server'/);
  assert.match(server, /import \{ createRouter \} from '@zubra\/router'/);
  assert.ok(server.indexOf('zubra.handle') < server.indexOf('router.handle') && server.indexOf('router.handle') < server.indexOf('router.notFound'));
  // Forms: the actions first (as create-zubra's server does), their script on every page.
  assert.match(server, /import \{ createActions \} from '@zubra\/actions'/);
  assert.ok(server.indexOf('await actions.handle') < server.indexOf('zubra.handle(req'));
  assert.match(server, /createRouter\(\{ zubra, components, actions, head: actions\.script\(\) \}\)/);
  // This computer only, unless HOST says otherwise.
  assert.match(server, /const host = process\.env\.HOST \?\? '127\.0\.0\.1'/);
  assert.match(server, /server\.listen\(port, host, /);
  assert.match(server, /^\/\/ Corner Bakery's server/);
  const pkg = JSON.parse(files['/package.json']);
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.scripts.start, 'node server.js');
  assert.match(pkg.scripts.dev, /--dev$/);
  assert.deepEqual(Object.keys(pkg.dependencies), ['@zubra/actions', '@zubra/compiler', '@zubra/router', '@zubra/runtime', '@zubra/server']);
  // The version the Builder's own compiler and router are.
  const builder = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(ZUBRA_VERSION, builder.dependencies['@zubra/compiler']);
  assert.equal(ZUBRA_VERSION, builder.dependencies['@zubra/router']);
  assert.ok(Object.values(pkg.dependencies).every((range) => range === `^${ZUBRA_VERSION}`));
  // A page: its address, its load (on the server), its title, and a first line to change.
  const page = files['/components/an-order-page.zb'];
  assert.match(page, /'use route \/orders\/:id'/);
  assert.match(page, /export async function load\(\{ params \}\) \{\n {4}return \{ title: 'An order', id: params\.id \}/);
  // Its title is also its prop's default: what the Builder's preview shows (it doesn't run load).
  assert.match(page, /<an-order-page title="An order" id="">/);
  assert.match(files['/README.md'], /npm install\nnpm run dev/);
  assert.match(files['/README.md'], /- `components\/app\.zb`: The app's frame/);
});

test('names are written as plain words: nothing in them is read as markup, an expression or a quote', () => {
  const plan = appPlan({ name: 'Tom & Jerry\'s <Bakery> {now}', pages: [{ title: 'Home "sweet" {home}', address: '/' }, { title: 'Prices $5', address: '/prices' }] });
  assert.ok(plan.ok, plan.error);
  const files = filesOf(plan);
  for (const key of Object.keys(files).filter((k) => k.endsWith('.zb'))) assert.deepEqual(compileErrors(compiler, key, files), [], key);
  assert.match(files['/components/app.zb'], /<a class="brand" href="\/">Tom Jerrys Bakery now<\/a>/);
  assert.match(files['/server.js'], /^\/\/ Tom Jerrys Bakery now's server/);
  assert.equal(JSON.parse(files['/package.json']).name, 'tom-jerrys-bakery-now');
  assert.ok(files['/components/home-sweet-home-page.zb']);
});

test('answers that can\'t make an app say why, in words', () => {
  const error = (answers) => appPlan(answers).error;
  assert.match(error({ name: '', pages: [{ title: 'Home', address: '/' }] }), /Give the app a name/);
  assert.match(error({ name: 'A', pages: [] }), /at least one page/);
  assert.match(error({ name: 'A', pages: [{ title: 'Menu', address: '/menu' }] }), /One page has the address \//);
  assert.match(error({ name: 'A', pages: [{ title: 'Home', address: '/' }, { title: 'Menu', address: '/' }] }), /both have the address \//);
  assert.match(error({ name: 'A', pages: [{ title: 'Home', address: '/' }, { title: 'home', address: '/home' }] }), /would both be <home-page>/);
  assert.match(error({ name: 'A', pages: [{ title: 'Home', address: '/' }, { title: 'Menu', address: 'menu' }] }), /starts with \//);
  assert.match(error({ name: 'A', pages: [{ title: 'Home', address: '/' }, { title: 'Menu', address: '/menu/' }] }), /starts with \//);
  assert.match(error({ name: 'A', pages: [{ title: 'Home', address: '/' }, { title: 'Menu', address: '/a b' }] }), /isn't a word an address can have/);
  assert.match(error({ name: 'A', pages: [{ title: '', address: '/' }] }), /Page 1 needs a name/);
  assert.match(error({ name: 'A', pages: [{ title: 'Home', address: '/' }, { title: 'Error', address: '/error' }] }), /<error-page>, which the app's frame or error page has/);
  assert.equal(pageTag('About us'), 'about-us-page');
  assert.equal(pageTag('Home page'), 'home-page');
  assert.equal(pageTag('2024 prices'), 'page-2024-prices-page');
  assert.equal(suggestedAddress('Our menu', false), '/our-menu');
  assert.equal(suggestedAddress('Home', true), '/');
});

test('a new page\'s link goes in the frame\'s one menu, indented like its neighbours; anything else is left to the person', () => {
  const shell = filesOf(appPlan(ANSWERS))['/components/app.zb'];
  const linked = linkInFrame(shell, { address: '/visit', title: 'Visit us' });
  assert.ok(linked.ok, linked.why);
  assert.match(linked.text, /\n {6}<a href="\/menu" [^\n]*\n {6}<a href="\/visit" aria-current=\{route\.path === '\/visit' \? 'page' : null\}>Visit us<\/a>\n {4}<\/nav>/);
  assert.deepEqual(compileErrors(compiler, '/components/app.zb', { '/components/app.zb': linked.text }), []);
  // A frame without a route prop gets a plain link; CRLF is kept.
  const plain = '<x-frame>\r\n  <nav>\r\n  </nav>\r\n  <zb-slot></zb-slot>\r\n</x-frame>\r\n';
  assert.equal(linkInFrame(plain, { address: '/a', title: 'A' }).text, '<x-frame>\r\n  <nav>\r\n    <a href="/a">A</a>\r\n  </nav>\r\n  <zb-slot></zb-slot>\r\n</x-frame>\r\n');
  assert.match(linkInFrame('<x-frame><zb-slot></zb-slot></x-frame>', { address: '/a', title: 'A' }).why, /no menu/);
  assert.match(linkInFrame('<x-frame><nav>\n</nav><nav>\n</nav></x-frame>', { address: '/a', title: 'A' }).why, /more than one menu/);
  assert.match(linkInFrame('<x-frame><nav><a href="/a">A</a></nav></x-frame>', { address: '/a', title: 'A' }).why, /already links to \/a/);
  assert.match(linkInFrame('<x-frame><nav><a href="/">H</a></nav></x-frame>', { address: '/b', title: 'B' }).why, /isn't on a line of its own/);
  assert.match(linkInFrame(shell, { address: '/orders/:id', title: 'Order' }).why, /no one address/);
});

test('workspace.change: several files as one undo step, all or nothing', async () => {
  const store = memoryStore({ '/components/app.zb': '<x-app></x-app>\n', '/taken.zb': 'mine\n' });
  const workspace = new Workspace({ compiler, store });
  await workspace.replace('/components/app.zb', '<x-app>\n</x-app>\n'); // an earlier step, kept apart
  const result = await workspace.change([
    { key: '/components/a.zb', text: '<x-a></x-a>\n', create: true },
    { key: '/package.json', text: '{}\n', create: true },
    { key: '/components/app.zb', text: '<x-app>\n  <x-a></x-a>\n</x-app>\n' },
  ], 'new app');
  assert.deepEqual(result, { changed: true, keys: ['/components/a.zb', '/package.json', '/components/app.zb'] });
  // One undo puts every file back; the step before stays.
  const undone = await workspace.undo();
  assert.equal(undone.label, 'new app');
  assert.deepEqual([...undone.keys].sort(), ['/components/a.zb', '/components/app.zb', '/package.json']);
  assert.equal(store.peek('/components/a.zb'), undefined);
  assert.equal(store.peek('/package.json'), undefined);
  assert.equal(store.peek('/components/app.zb'), '<x-app>\n</x-app>\n');
  assert.equal(workspace.held('/components/a.zb'), undefined);
  // One redo makes them all again.
  assert.deepEqual((await workspace.redo()).keys, ['/components/a.zb', '/package.json', '/components/app.zb']);
  assert.equal(store.peek('/components/app.zb'), '<x-app>\n  <x-a></x-a>\n</x-app>\n');
  assert.equal(store.peek('/package.json'), '{}\n');
  await workspace.undo();
  await workspace.undo();
  assert.equal(store.peek('/components/app.zb'), '<x-app></x-app>\n');
  assert.equal(workspace.canUndo, false);
  // A file that is already there: nothing is written, nothing goes on the history.
  await workspace.redo();
  await assert.rejects(workspace.change([
    { key: '/b.zb', text: 'b\n', create: true },
    { key: '/taken.zb', text: 'theirs\n', create: true },
  ], 'two'), (error) => error.key === '/taken.zb');
  assert.equal(store.peek('/b.zb'), undefined);
  assert.equal(store.peek('/taken.zb'), 'mine\n');
  assert.equal((await workspace.undo()).label, 'save');
});

test('an undo that can\'t be finished (another editor changed one of the files) leaves the change whole', async () => {
  const store = memoryStore({});
  const workspace = new Workspace({ compiler, store });
  await workspace.change([{ key: '/a.zb', text: 'a\n', create: true }, { key: '/b.zb', text: 'b\n', create: true }], 'two');
  await store.write('/a.zb', 'a, changed elsewhere\n', 'a\n'); // the first written, so the last undone
  await assert.rejects(workspace.undo(), (error) => error.key === '/a.zb');
  // b was put back too: both files as they were before the undo.
  assert.equal(store.peek('/b.zb'), 'b\n');
  assert.equal(store.peek('/a.zb'), 'a, changed elsewhere\n');
});

test('an address names its parts as the compiler and the router need: every one accepted compiles; the rest say why', () => {
  const page = (address) => appPlan({ name: 'A', pages: [{ title: 'Home', address: '/' }, { title: 'Order', address }] });
  for (const address of ['/orders/:id', '/orders/:orderId/items/:item2', '/a-b/c.d/e_f/~g', '/menu']) {
    const plan = page(address);
    assert.ok(plan.ok, `${address}: ${plan.error}`);
    const files = filesOf(plan);
    assert.deepEqual(compileErrors(compiler, '/components/order-page.zb', files), [], address);
    assert.doesNotThrow(() => routerTable(files), address);
  }
  const refused = {
    '/orders/:Id': /start with a lower-case letter/,
    '/a/:user_id': /start with a lower-case letter/,
    '/a/:_x': /start with a lower-case letter/,
    '/a/:id/b/:id': /in the address twice/,
    '/a/:new': /JavaScript, the page's title or the router/,
    '/a/:typeof': /JavaScript/,
    '/a/:title': /page's title/,
    '/a/:route': /router/,
    '/..': /isn't a word an address can have/,
    '/a/./b': /isn't a word/,
    '/a b': /isn't a word/,
    '/menu/': /starts with \//,
    'menu': /starts with \//,
  };
  for (const [address, why] of Object.entries(refused)) assert.match(page(address).error ?? 'accepted', why, address);
  // Two pages that answer the same addresses: one could never be shown.
  assert.match(appPlan({ name: 'A', pages: [{ title: 'Home', address: '/' }, { title: 'Order', address: '/a/:id' }, { title: 'Slug', address: '/a/:slug' }] }).error, /answer the same addresses/);
});

test('the menu is the one the scanner reads: a <nav> in a comment, a script or a style isn\'t one', () => {
  const frame = '<x-frame>\n  <!-- <nav></nav> -->\n  <nav>\n    <a href="/">Home</a>\n  </nav>\n  <zb-slot></zb-slot>\n</x-frame>\n';
  const linked = linkInFrame(frame, { address: '/a', title: 'A' });
  assert.ok(linked.ok, linked.why);
  assert.equal(linked.text, '<x-frame>\n  <!-- <nav></nav> -->\n  <nav>\n    <a href="/">Home</a>\n    <a href="/a">A</a>\n  </nav>\n  <zb-slot></zb-slot>\n</x-frame>\n');
  assert.match(linkInFrame('<x-frame>\n  <!-- <nav>\n  </nav> -->\n  <zb-slot></zb-slot>\n</x-frame>\n', { address: '/a', title: 'A' }).why, /no menu/);
  // A link elsewhere in the file (not in the menu) isn't the menu's.
  assert.ok(linkInFrame('<x-frame>\n  <a href="/a">A</a>\n  <nav>\n  </nav>\n</x-frame>\n', { address: '/a', title: 'A' }).ok);
});

test('workspace.change: a file changed since its new text was made is a Conflict, and nothing is written', async () => {
  const store = memoryStore({ '/app.zb': 'old\n' });
  const workspace = new Workspace({ compiler, store });
  await workspace.read('/app.zb');
  await workspace.replace('/app.zb', 'saved since\n');
  await assert.rejects(workspace.change([
    { key: '/page.zb', text: 'page\n', create: true },
    { key: '/app.zb', text: 'old\nlinked\n', from: 'old\n' },
  ], 'new page'), (error) => error.key === '/app.zb');
  assert.equal(store.peek('/page.zb'), undefined);
  assert.equal(store.peek('/app.zb'), 'saved since\n');
  assert.equal((await workspace.undo()).label, 'save');
});
