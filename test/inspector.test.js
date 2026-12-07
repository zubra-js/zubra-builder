// The inspector's rows (src/app/inspector.js): what each prop shows, and what it says it is.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { propsOf } from '../src/core/props.js';
import { scan } from '../src/core/scanner.js';
import { inspectorRows } from '../src/app/inspector.js';
import { loadCompiler } from './helpers.js';

const compiler = loadCompiler();

test('rows: controls, values, defaults and states, on a host tag and on a tag that uses it', () => {
  const child = '<script lang="ts">\n  declare const tone: "plain" | "loud"\n</script>\n<x-badge label="" tone="plain" urgent={false} count={0} tags={[]} name>\n  <b>{label}</b>\n</x-badge>\n';
  const files = { '/x-badge.zb': child };
  const props = propsOf(compiler.manifest('/x-badge.zb', files).declaration);
  const host = scan(child);
  const rows = Object.fromEntries(inspectorRows(host, host.host, props, true).map((row) => [row.name, row]));
  assert.deepEqual(rows.tone.choices.map((c) => c.value), ['plain', 'loud']);
  assert.equal(rows.tone.value, 'plain');
  assert.equal(rows.urgent.value, false);
  assert.equal(rows.count.inputType, 'number');
  assert.equal(rows.tags.control, 'literal');
  assert.equal(rows.tags.value, '[]');
  assert.equal(rows.label.state, 'default');
  assert.match(rows.label.description, /^string · default$/);
  // A required prop has no default: the row doesn't say it has one.
  assert.equal(rows.name.state, 'read-only');
  assert.equal(rows.name.editable, false);
  assert.doesNotMatch(rows.name.description, /· default ·|· default$/);
  assert.match(rows.name.description, /required/);

  const page = scan('<x-page>\n  <x-badge urgent={true}></x-badge>\n</x-page>\n');
  const use = Object.fromEntries(inspectorRows(page, page.elements[1], props, false).map((row) => [row.name, row]));
  assert.equal(use.urgent.state, 'set');
  assert.equal(use.urgent.resettable, true);
  assert.equal(use.label.state, 'unset');
  assert.equal(use.label.description, 'string · not set · default ""');
  assert.equal(use.label.resettable, false);
});

test('rows: a choice written with a value outside its type shows that value, marked', () => {
  const src = '<script lang="ts">\n  declare const tone: "plain" | "loud"\n</script>\n<x-badge tone="weird">\n  <b>{tone}</b>\n</x-badge>\n';
  const props = propsOf(compiler.manifest('/x-badge.zb', { '/x-badge.zb': src }).declaration);
  const doc = scan(src);
  const tone = inspectorRows(doc, doc.host, props, true).find((row) => row.name === 'tone');
  assert.equal(tone.value, 'weird');
  assert.deepEqual(tone.choices, [{ value: 'weird', label: 'weird (not one of its values)' }, { value: 'plain', label: 'plain' }, { value: 'loud', label: 'loud' }]);
});

test('rows: a refused value shows its message on its row only', () => {
  const src = '<x-a count={1} label="">\n  <b>{count}</b>\n</x-a>\n';
  const props = propsOf(compiler.manifest('/x-a.zb', { '/x-a.zb': src }).declaration);
  const doc = scan(src);
  const rows = inspectorRows(doc, doc.host, props, true, { count: 'Expected a finite number' });
  assert.equal(rows.find((r) => r.name === 'count').error, 'Expected a finite number');
  assert.equal(rows.find((r) => r.name === 'label').error, '');
});
