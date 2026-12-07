// The Builder's own views (src/app/views/): a view's event never shares a name with an event of a
// view around it. Zubra stops an inner event with a component's own event's name at that component
// (@zubra/runtime element.js: "An event the component fires is its own"), so the controller would
// never hear it: the Code view's file list once fired `fileopen`, as <builder-app> does, and opened
// nothing.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { root } from './helpers.js';

const VIEWS = join(root, 'src', 'app', 'views');
const fired = (text) => new Set([...text.matchAll(/emit\('([a-z]+)'/g)].map((m) => m[1]));

test('no view fires an event that a view around it fires too', () => {
  const views = Object.fromEntries(readdirSync(VIEWS).filter((name) => name.endsWith('.zb')).map((name) => [name, readFileSync(join(VIEWS, name), 'utf8')]));
  const outer = views['builder-app.zb'];
  const own = fired(outer);
  const inner = [...outer.matchAll(/import '\.\/(builder-[a-z]+\.zb)'/g)].map((m) => m[1]);
  assert.ok(inner.length >= 4, 'builder-app mounts the other views');
  for (const name of inner) {
    const clashes = [...fired(views[name])].filter((event) => own.has(event));
    assert.deepEqual(clashes, [], `${name} fires ${clashes.join(', ')}, which builder-app fires too`);
  }
});
