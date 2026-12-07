// Records (src/core/records.js, plan/decisions/0007-records.md): a records module, run for real
// against a folder; a form that keeps what is sent and a page that shows it, compiled; the browser
// never gets the module.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { compileErrors } from '../src/core/edit.js';
import { fieldsOfModule, recordsKey, recordsModule, recordsNameProblem } from '../src/core/records.js';
import { componentFile, fieldsOf, formFile } from '../src/core/scaffold.js';
import { appPlan } from '../src/core/starter.js';
import { loadCompiler } from './helpers.js';

const compiler = loadCompiler();
const FIELDS = ['name', 'email', 'message'];

/** A records module, written to a folder of its own and imported, with DATA_DIR set to `data`. */
async function load(name, fields, data) {
  const dir = mkdtempSync(join(tmpdir(), 'zb-records-'));
  const path = join(dir, `${name}.mjs`);
  writeFileSync(path, recordsModule({ name, fields }));
  const before = process.env.DATA_DIR;
  process.env.DATA_DIR = data;
  try {
    return { module: await import(`${pathToFileURL(path).href}?${Date.now()}`), dir };
  } finally {
    if (before === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = before;
  }
}

test('a records module keeps each record, with its fields, an id and when; adds at once all keep theirs', async () => {
  const data = mkdtempSync(join(tmpdir(), 'zb-data-'));
  const { module, dir } = await load('messages', FIELDS, data);
  try {
    assert.deepEqual(await module.all(), []);
    assert.deepEqual(module.fields, FIELDS);
    const kept = await module.add({ name: 'Ada', email: 'ada@example.com', message: 'Hi', extra: 'not a field' });
    assert.match(kept.id, /^[0-9a-f-]{36}$/);
    assert.ok(!Number.isNaN(Date.parse(kept.added)));
    assert.deepEqual(Object.keys(kept), [...FIELDS, 'id', 'added']);
    // Ten at once: ten kept, in a file that is always whole JSON.
    await Promise.all(Array.from({ length: 10 }, (_, i) => module.add({ name: `n${i}`, email: '', message: '' })));
    const all = await module.all();
    assert.equal(all.length, 11);
    assert.deepEqual(JSON.parse(readFileSync(join(data, 'messages.json'), 'utf8')).length, 11);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
});

test('the module says its fields; a bad name says why', () => {
  assert.deepEqual(fieldsOfModule(recordsModule({ name: 'orders', fields: ['loaves', 'note'] })), ['loaves', 'note']);
  assert.equal(fieldsOfModule('export const nothing = 1'), null);
  assert.equal(recordsKey('messages'), '/records/messages.js');
  assert.equal(recordsNameProblem('messages'), null);
  assert.match(recordsNameProblem('My messages'), /named like a variable/);
});

test('a form that keeps what is sent, and a page that shows it: both compile; the browser gets neither the module nor its records', () => {
  const form = formFile({ tag: 'contact-form', fields: fieldsOf('name, email: email, message: long text'), keep: { name: 'messages', path: '../records/messages.js' } });
  assert.ok(form.ok, form.error);
  assert.match(form.text, /import \* as messages from '\.\.\/records\/messages\.js'/);
  assert.match(form.text, /await messages\.add\(\{ name, email, message \}\)/);
  const page = componentFile({ tag: 'messages-page', route: '/messages', title: 'Messages', shows: { name: 'messages', path: '../records/messages.js', fields: FIELDS } });
  assert.ok(page.ok, page.error);
  assert.match(page.text, /return \{ title: 'Messages', records: await messages\.all\(\) \}/);
  assert.match(page.text, /<zb-each items=\{records\.toReversed\(\)\} as="record" key=\{record\.id\}>/);
  assert.match(page.text, /<li><strong>\{record\.name\}<\/strong> <span>\{record\.email\}<\/span> <span>\{record\.message\}<\/span>/);
  const files = { '/components/contact-form.zb': form.text, '/components/messages-page.zb': page.text, '/records/messages.js': recordsModule({ name: 'messages', fields: FIELDS }) };
  for (const key of ['/components/contact-form.zb', '/components/messages-page.zb']) {
    assert.deepEqual(compileErrors(compiler, key, files), [], key);
    const browser = compiler.request({ emit: 'js', path: key, files });
    assert.doesNotMatch(browser.output, /import[^\n]*records\/messages/, key);
    assert.doesNotMatch(browser.output, /\.all\(\)|\.add\(/, key);
  }
  // The server halves have them.
  assert.match(compiler.request({ emit: 'server', path: '/components/contact-form.zb', files }).output, /records\/messages\.js/);
  assert.match(compiler.request({ emit: 'server', path: '/components/messages-page.zb', files }).output, /records\/messages\.js/);
});

test('names that would clash are refused', () => {
  assert.match(formFile({ tag: 'contact-form', fields: fieldsOf('messages, name'), keep: { name: 'messages', path: '../records/messages.js' } }).error, /field's name too/);
  assert.match(formFile({ tag: 'contact-form', fields: fieldsOf('name'), keep: { name: 'send', path: '../records/send.js' } }).error, /can't name the records/);
  assert.match(componentFile({ tag: 'list-page', route: '/list', shows: { name: 'records', path: '../records/records.js', fields: ['a'] } }).error, /Only a page can show records/);
  assert.match(componentFile({ tag: 'list-card', shows: { name: 'messages', path: '../records/messages.js', fields: ['a'] } }).error, /Only a page can show records/);
});

test('a new app says where it keeps its records, and git leaves them out', () => {
  const plan = appPlan({ name: 'Corner Bakery', pages: [{ title: 'Home', address: '/' }] });
  const pkg = JSON.parse(plan.files.find((f) => f.key === '/package.json').text);
  assert.deepEqual(pkg.zubra, { data: 'DATA_DIR' });
  assert.equal(plan.files.find((f) => f.key === '/.gitignore').text, 'node_modules\ndata\n');
});

test('a form that keeps records posts as a plain form (the page comes back listing the new one); id and added are the records\' own', () => {
  const keep = { name: 'messages', path: '../records/messages.js' };
  assert.match(formFile({ tag: 'contact-form', fields: fieldsOf('name'), keep }).text, /<form action=\{send\} onaction=\{answered\} data-zb-native>/);
  assert.doesNotMatch(formFile({ tag: 'contact-form', fields: fieldsOf('name') }).text, /data-zb-native/);
  assert.match(formFile({ tag: 'order-form', fields: fieldsOf('id, loaves: number'), keep: { name: 'orders', path: '../records/orders.js' } }).error, /keeps an "id"/);
  assert.match(formFile({ tag: 'order-form', fields: fieldsOf('added'), keep: { name: 'orders', path: '../records/orders.js' } }).error, /when it was "added"/);
});

test('a records file that isn\'t a list says which file; one with a byte-order mark is read', async () => {
  const data = mkdtempSync(join(tmpdir(), 'zb-data-'));
  const { module, dir } = await load('orders', ['loaves'], data);
  try {
    writeFileSync(join(data, 'orders.json'), '\uFEFF[{"loaves":2}]');
    assert.deepEqual(await module.all(), [{ loaves: 2 }]);
    writeFileSync(join(data, 'orders.json'), '{}');
    await assert.rejects(module.all(), /orders\.json should hold a list of records/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
});

test('adds while pages read: none lost (on Windows, a reader holding the file makes the rename wait)', async () => {
  const data = mkdtempSync(join(tmpdir(), 'zb-data-'));
  const { module, dir } = await load('visits', ['n'], data);
  try {
    let reading = true;
    const readers = [0, 1].map(async () => { while (reading) await module.all(); });
    for (let i = 0; i < 120; i++) await module.add({ n: i });
    reading = false;
    await Promise.all(readers);
    assert.equal((await module.all()).length, 120);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
});
