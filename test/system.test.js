// System mode's map (src/core/system, plan/decisions/0003-system-mode.md), tested through its
// interface: mapSystem over the invented fixtures in test/fixtures/, and the Map view's props
// (src/app/map-view.js mapViewOf) for the map it returns.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { buildTable } from '@zubra/router/table';
import { mapViewOf } from '../src/app/map-view.js';
import { mapSystem, memoryReader } from '../src/core/system/index.js';
import { folderReader, loadCompiler, root } from './helpers.js';

const compiler = loadCompiler();
const fixture = (name) => join(root, 'test', 'fixtures', name);
const SENTINEL = 'ZB_CANARY_SECRET_7d1f';

/**
 * The oracle: what the app's own router would build, independently of the Builder's reader. Every
 * `.zb` under the components folder, described by the compiler straight from disk, named as
 * createRouter names it, then `buildTable`. (A component the compiler can't describe is left out:
 * the real router would refuse to start on it.)
 */
function routerTable(dir, components) {
  const base = join(dir, components);
  const files = [];
  const walk = (at) => { for (const name of readdirSync(at)) { const path = join(at, name); statSync(path).isDirectory() ? walk(path) : /\.zb$/.test(name) && files.push(path); } };
  walk(base);
  const entries = [];
  for (const path of files) {
    const key = `/${relative(dir, path).split(sep).join('/')}`;
    const all = Object.fromEntries(files.map((p) => [`/${relative(dir, p).split(sep).join('/')}`, readFileSync(p, 'utf8')]));
    const described = compiler.request({ emit: 'interface', path: key, files: all });
    if (!described.ok) continue;
    const info = JSON.parse(described.output);
    const name = relative(base, path).split(sep).join('/').replace(/\.zb$/, '');
    if (!info.route && name !== 'app') continue;
    entries.push({ name, file: key, props: info.props.map((p) => p.name), slots: info.slots, route: info.route });
  }
  const { pages, layouts } = buildTable(entries);
  return { pages: pages.map((p) => p.pattern).sort(), layouts: layouts.map((l) => `${l.pattern}${l.root ? ' root' : ''}`).sort() };
}

test('corner-bakery: a layered app, its pages and frames exactly as its router would build them', async () => {
  const reader = folderReader(fixture('corner-bakery'));
  const map = await mapSystem({ reader, compiler });
  assert.equal(map.kind, 'layered-app');
  assert.deepEqual(map.componentsRoot, { key: '/src', basis: 'convention' });
  const oracle = routerTable(fixture('corner-bakery'), 'src');
  assert.deepEqual(map.pages.map((p) => p.pattern).sort(), oracle.pages);
  assert.deepEqual(map.layouts.map((l) => `${l.pattern}${l.root ? ' root' : ''}`).sort(), oracle.layouts);
  assert.deepEqual(oracle.pages, ['/accounts/sign-in', '/customers', '/customers/:id', '/kitchen', '/orders', '/orders/:id', '/reports', '/shop', '/shop/:slug', '/shop/cart', '/shop/thanks']);
  assert.deepEqual(oracle.layouts, ['/', '/shop root']);
  assert.equal(map.errorPage?.key, '/src/error.zb');
  assert.equal(map.lenses.pages.state, 'found');
  // A route written in a comment and in a string is no page.
  assert.ok(!map.pages.some((p) => p.key.endsWith('/empty-note.zb')));
  // A lint fixture outside the components folder, and a block the compiler can't read, are set aside with a reason.
  const aside = Object.fromEntries(map.unrecognised.map((u) => [u.key, u.what]));
  assert.match(aside['/tools/lint-fixtures/broken.zb'], /outside the app's components folder/);
  assert.match(aside['/src/catalog/ui/seasonal-banner.zb'], /building block the compiler can't read/);
  // A CRLF page is a page like any other.
  assert.ok(map.pages.some((p) => p.key === '/src/customers/ui/customers-page.zb'));
});

test('corner-bakery: never opens a secret, and the planted canary is nowhere in the map', async () => {
  const reader = folderReader(fixture('corner-bakery'));
  const map = await mapSystem({ reader, compiler });
  const listed = (await reader.list()).map((file) => file.key);
  for (const secret of ['/.env', '/secrets/key.pem']) {
    assert.ok(!listed.includes(secret), `${secret} listed`);
    assert.ok(!reader.opened.includes(secret), `${secret} opened`);
  }
  assert.ok(!JSON.stringify(map).includes(SENTINEL));
  assert.ok(!JSON.stringify(mapViewOf(map, map.pages[0].key)).includes(SENTINEL));
});

test('site-routes: pages and frames from the routes/ folder convention', async () => {
  const map = await mapSystem({ reader: folderReader(fixture('site-routes')), compiler });
  assert.equal(map.componentsRoot.key, '/components');
  const oracle = routerTable(fixture('site-routes'), 'components');
  assert.deepEqual(map.pages.map((p) => p.pattern).sort(), oracle.pages);
  assert.deepEqual(oracle.pages, ['/', '/about', '/menu', '/menu/:item', '/visit']);
  assert.deepEqual(map.layouts.map((l) => l.pattern).sort(), ['/', '/visit']);
});

test('two pages for one address: the router\'s refusal in words, and the rest of the map', async () => {
  const dir = fixture('corner-bakery');
  const reader = folderReader(dir);
  const files = {};
  for (const { key } of await reader.list()) if (/\.(zb|json)$/.test(key)) { try { files[key] = await reader.read(key); } catch { /* unreadable: left out */ } }
  files['/src/kitchen/ui/kitchen-copy-page.zb'] = "<script>\n  'use route /kitchen'\n</script>\n<kitchen-copy>\n  <h1>Kitchen</h1>\n</kitchen-copy>\n";
  const map = await mapSystem({ reader: memoryReader(files), compiler });
  const refusal = map.problems.find((p) => p.kind === 'route');
  assert.ok(refusal, JSON.stringify(map.problems));
  assert.match(refusal.message, /both routes for \/kitchen/);
  assert.equal(refusal.files.length, 2);
  assert.equal(map.pages.length, 11);
  assert.equal(map.lenses.pages.state, 'partial');
});

test('a library of building blocks says it has no pages, and what it looked for (never "0 pages")', async () => {
  const dir = join(root, 'node_modules', 'zubra-ui', 'components');
  const files = Object.fromEntries(readdirSync(dir).filter((n) => n.endsWith('.zb')).map((n) => [`/components/${n}`, readFileSync(join(dir, n), 'utf8')]));
  const map = await mapSystem({ reader: memoryReader(files), compiler });
  assert.equal(map.kind, 'library');
  assert.equal(map.lenses.pages.state, 'not-found');
  assert.match(map.lenses.pages.lookedFor, /use route/);
  const lane = mapViewOf(map).lanes.find((l) => l.id === 'people-see');
  assert.match(lane.text, /^No pages found\. Looked for/);
  assert.doesNotMatch(lane.text, /\b0 pages\b/);
});

test('the Map view: pages grouped by the frame they open in, in plain words', async () => {
  const map = await mapSystem({ reader: folderReader(fixture('corner-bakery')), compiler });
  const view = mapViewOf(map, '/src/orders/ui/order-page.zb');
  assert.match(view.heading, /^An app in features/);
  const groups = Object.fromEntries(view.groups.map((g) => [g.id, g]));
  assert.equal(groups['/src/catalog/ui/shop-layout.zb'].own, true);
  assert.deepEqual(groups['/src/catalog/ui/shop-layout.zb'].pages.map((p) => p.address), ['/shop', '/shop/[a shop]', '/shop/cart', '/shop/thanks']);
  const order = groups['/src/app.zb'].pages.find((p) => p.address === '/orders/[an order]');
  assert.ok(order?.selected);
  // Its load lets signed-in people in (guard); can.editOrders only says whether to show the controls.
  assert.equal(order.who, 'Signed-in people');
  assert.equal(view.about.key, '/src/orders/ui/order-page.zb');
  assert.ok(view.about.lines.includes('People reach it at /orders/[an order].'));
  assert.ok(view.about.lines.some((line) => /opens inside The app's frame/.test(line)));
  // Nothing picked: the panel says so.
  assert.equal(mapViewOf(map).about.key, '');
});
