// A form (src/core/scaffold.js formFile, plan/decisions/0005-guided-start.md decision 8): a component
// whose <form> posts to a 'use server' function. It compiles; the server HTML posts to the
// action's address; the function is on the server only; Explain and the outputs say so.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileErrors } from '../src/core/edit.js';
import { explain, serverFunctions } from '../src/core/explain.js';
import { outputsOf } from '../src/core/outputs.js';
import { componentFile, fieldsOf, formFile } from '../src/core/scaffold.js';
import { loadCompiler } from './helpers.js';

const compiler = loadCompiler();
const KEY = '/components/contact-form.zb';
const FIELDS = 'name, email: email, guests?: number, message: long text, subscribe: yes/no';

test('the fields as typed: name, kind (text when left out), ? for optional', () => {
  assert.deepEqual(fieldsOf(FIELDS), [
    { name: 'name', kind: 'text', optional: false },
    { name: 'email', kind: 'email', optional: false },
    { name: 'guests', kind: 'number', optional: true },
    { name: 'message', kind: 'long text', optional: false },
    { name: 'subscribe', kind: 'yes/no', optional: false },
  ]);
  assert.deepEqual(fieldsOf(' , '), []);
});

test('a form compiles; it posts to its server function, which never reaches the browser', () => {
  const made = formFile({ tag: 'contact-form', fields: fieldsOf(FIELDS) });
  assert.ok(made.ok, made.error);
  const files = { [KEY]: made.text };
  assert.deepEqual(compileErrors(compiler, KEY, files), []);
  const html = compiler.request({ emit: 'html', path: KEY, files });
  assert.match(html.output, /<form action="\/_zb\/action\/contact-form\/send" method="post">/);
  assert.match(html.output, /<input name="email" type="email" required>/);
  assert.match(html.output, /<label>Guests \(optional\) <input name="guests" type="number"><\/label>/);
  assert.match(html.output, /<input name="subscribe" type="checkbox">/);
  // The browser's module: the function is its address, its checks are gone.
  const browser = compiler.request({ emit: 'js', path: KEY, files });
  assert.ok(browser.ok);
  assert.doesNotMatch(browser.output, /Fill in email/);
  // The server half has them.
  const outputs = outputsOf(compiler, KEY, files);
  const server = outputs.find((o) => o.id === 'server');
  assert.ok(server.ok, server.note ?? JSON.stringify(server.problems));
  assert.match(server.text, /Fill in email/);
  // Required fields are checked on the server too (a browser without JavaScript skips nothing).
  assert.match(made.text, /if \(!email\) return \{ error: 'Fill in email\.' \}/);
  assert.doesNotMatch(made.text, /if \(!guests/);
});

test('Explain says what the server function and the form do', () => {
  const { text } = formFile({ tag: 'contact-form', fields: fieldsOf('name') });
  const info = JSON.parse(compiler.request({ emit: 'interface', path: KEY, files: { [KEY]: text } }).output);
  const notes = explain(text, { interface: info }).filter((note) => note.kind === 'action');
  assert.deepEqual(notes.map((note) => note.title), ['send(): runs on the server', '<form action={send}>']);
  assert.match(notes[0].text, /never reach the browser/);
  assert.match(notes[0].text, /formData holds what was typed/);
  assert.match(notes[1].text, /onaction=\{\(event\) => …\} gets the answer/);
  assert.equal(notes[0].line, text.slice(0, text.indexOf('export async function send')).split('\n').length);
});

test('a form that can\'t be made says why', () => {
  assert.match(formFile({ tag: 'Contact', fields: fieldsOf('name') }).error, /lower case with at least one dash/);
  assert.match(formFile({ tag: 'contact-form', fields: [] }).error, /at least one field/);
  assert.match(formFile({ tag: 'contact-form', fields: fieldsOf('Name') }).error, /can't be a field's name/);
  assert.match(formFile({ tag: 'contact-form', fields: fieldsOf('when: date') }).error, /"date" isn't a kind of field/);
  assert.match(formFile({ tag: 'contact-form', fields: fieldsOf('name, name') }).error, /in the form twice/);
});

test('a field can\'t be named like JavaScript\'s words or the form\'s own code', () => {
  for (const name of ['formData', 'let', 'static', 'yield', 'send', 'said', 'shown', 'event']) {
    assert.match(formFile({ tag: 'contact-form', fields: fieldsOf(name) }).error ?? 'accepted', /already uses that word/, name);
  }
});

test('numbers: left empty or not sent is null, never 0; an optional one is still checked when given', async () => {
  const { text } = formFile({ tag: 'order-form', fields: fieldsOf('loaves: number, tip?: number') });
  const server = compiler.request({ emit: 'server', path: '/components/order-form.zb', files: { '/components/order-form.zb': text } });
  assert.ok(server.ok, server.error);
  // Run the server half's function, as @zubra/actions would.
  const module = await import(`data:text/javascript,${encodeURIComponent(server.output)}`);
  const send = module.send ?? Object.values(module.actions ?? {})[0];
  assert.equal(typeof send, 'function');
  const post = (fields) => send(new URLSearchParams(fields));
  assert.deepEqual(await post({}), { error: 'Loaves needs a number.' });
  assert.deepEqual(await post({ loaves: ' ' }), { error: 'Loaves needs a number.' });
  assert.deepEqual(await post({ loaves: '2', tip: 'lots' }), { error: 'Tip needs a number.' });
  assert.deepEqual(await post({ loaves: '2', tip: '' }), { message: 'Thank you: it was sent.' });
  assert.deepEqual(await post({ loaves: '2' }), { message: 'Thank you: it was sent.' });
});

test('without JavaScript, the answer comes back through the page: its load passes result on as the form\'s said', () => {
  const form = formFile({ tag: 'contact-form', fields: fieldsOf('name') }).text;
  assert.match(form, /<contact-form said="">/);
  assert.match(form, /\{shown \|\| said\}/);
  const page = componentFile({ tag: 'contact-page', route: '/contact', title: 'Contact', uses: [{ path: './contact-form.zb', tag: 'contact-form', answers: true }] });
  assert.ok(page.ok, page.error);
  assert.match(page.text, /export async function load\(\{ params, result \}\) \{\n {4}return \{ title: 'Contact', said: result\?\.value\?\.error \?\? result\?\.value\?\.message \?\? '' \}/);
  assert.match(page.text, /<contact-form said=\{said\}><\/contact-form>/);
  assert.doesNotMatch(page.text, /<p>said:/);
  const files = { '/components/contact-form.zb': form, '/components/contact-page.zb': page.text };
  assert.deepEqual(compileErrors(compiler, '/components/contact-page.zb', files), []);
});

test('server functions are found however they are written; text that only mentions \'use server\' isn\'t one', () => {
  const script = (body) => `<script>\n${body}\n</script>\n<x-a>\n  <form action={save}></form>\n</x-a>\n`;
  assert.deepEqual(serverFunctions(script("  export async function save(data = new FormData(), { strict } = {}) {\n    // first, the directive\n    /* yes */ 'use server'\n    return {}\n  }")).map((f) => [f.name, f.params]), [['save', 'data = new FormData(), { strict } = {}']]);
  assert.deepEqual(serverFunctions(script("  // 'use server' isn't in a function here\n  export async function save(data) {\n    return 'use server'\n  }")), []);
  const commented = script("  // export async function save(data) { 'use server' }\n  const save = '/x'");
  assert.deepEqual(serverFunctions(commented), []);
  assert.equal(outputsOf(compiler, '/a.zb', { '/a.zb': commented }).find((o) => o.id === 'server').ok, false);
  // The form's note only for an action that is one of its server functions.
  assert.equal(explain(commented).filter((n) => n.kind === 'action').length, 0);
});
