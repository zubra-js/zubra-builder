// Sign-in (src/core/people.js, plan/decisions/0009-people.md): the people module run for real
// (accounts, scrypt, the signed session cookie, who a request is), server.js wired, the pages and a
// guarded page with Remove compiled.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { compileErrors } from '../src/core/edit.js';
import { peopleModule, signInPage, signUpPage, wireServer } from '../src/core/people.js';
import { recordsModule, removesRecords } from '../src/core/records.js';
import { componentFile } from '../src/core/scaffold.js';
import { appPlan } from '../src/core/starter.js';
import { loadCompiler } from './helpers.js';

const compiler = loadCompiler();
const SECRET = 'a test secret of thirty-two characters or more';

/** The people module, written to a folder of its own and imported, with its settings. */
async function people(env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'zb-people-'));
  const path = join(dir, 'people.mjs');
  writeFileSync(path, peopleModule());
  Object.assign(process.env, { DATA_DIR: join(dir, 'data'), SESSION_SECRET: SECRET, NODE_ENV: '' }, env);
  const module = await import(`${pathToFileURL(path).href}?${Date.now()}${Math.random()}`);
  return { module, dir, data: join(dir, 'data', 'people.json'), done: () => rmSync(dir, { recursive: true, force: true }) };
}
const request = (cookie = '', url = 'http://localhost/') => ({ request: new Request(url, { headers: cookie ? { cookie } : {} }) });
const cookieOf = (response) => response.headers.get('set-cookie').split(';')[0];

test('an account: made with a hashed password, signed in by its email (any case) and password, never with the wrong one', async () => {
  const { module, data, done } = await people();
  try {
    assert.match((await module.signUp({ name: '', email: 'a@b.co', password: 'longenough' })).error, /Your name/);
    assert.match((await module.signUp({ name: 'Ada', email: 'nope', password: 'longenough' })).error, /An email address/);
    assert.match((await module.signUp({ name: 'Ada', email: 'a@b.co', password: 'short' })).error, /8 characters or more/);
    const made = await module.signUp({ name: ' Ada ', email: ' Ada@Example.com ', password: 'correct horse' });
    assert.deepEqual(Object.keys(made.person), ['id', 'name', 'email', 'role']);
    // The first account is the app's owner.
    assert.equal(made.person.role, 'owner');
    assert.equal(module.isOwner(made.person), true);
    assert.deepEqual([made.person.name, made.person.email], ['Ada', 'ada@example.com']);
    assert.match((await module.signUp({ name: 'Ada again', email: 'ada@example.com', password: 'correct horse' })).error, /already an account/);
    const kept = readFileSync(data, 'utf8');
    assert.ok(!kept.includes('correct horse'), 'the password is never kept');
    assert.match(JSON.parse(kept)[0].password, /^scrypt:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
    assert.equal((await module.signIn({ email: 'ADA@example.com', password: 'correct horse' })).person.id, made.person.id);
    const wrong = await module.signIn({ email: 'ada@example.com', password: 'wrong horse' });
    const nobody = await module.signIn({ email: 'nobody@example.com', password: 'correct horse' });
    assert.equal(wrong.error, nobody.error, 'the same words either way');
    // Two sign-ups at once: both kept.
    const both = await Promise.all([module.signUp({ name: 'B', email: 'b@b.co', password: 'longenough' }), module.signUp({ name: 'C', email: 'c@b.co', password: 'longenough' })]);
    assert.equal(JSON.parse(readFileSync(data, 'utf8')).length, 3);
    // Every later account is a member.
    assert.deepEqual(both.map((answer) => answer.person.role), ['member', 'member']);
    assert.equal(module.isOwner(both[0].person), false);
  } finally {
    done();
  }
});

test('the session: a signed, HttpOnly cookie; a forged, altered, expired or other app\'s one is nobody', async () => {
  const { module, done } = await people();
  try {
    const { person } = await module.signUp({ name: 'Ada', email: 'ada@example.com', password: 'correct horse' });
    const answer = module.signedIn(person, request().request, '/inbox');
    assert.equal(answer.status, 303);
    assert.equal(answer.headers.get('location'), '/inbox');
    assert.match(answer.headers.get('set-cookie'), /^session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800$/);
    // Over https: __Host-session, Secure; only that name is read there (another subdomain can't set it).
    const secure = module.signedIn(person, request('', 'https://bakery.example/').request).headers.get('set-cookie');
    assert.match(secure, /^__Host-session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure$/);
    const hosted = secure.split(';')[0];
    assert.deepEqual((await module.context(request(hosted, 'https://bakery.example/'))).person, person);
    assert.equal((await module.context(request(cookieOf(answer), 'https://bakery.example/'))).person, null, 'the plain name over https');
    assert.deepEqual((await module.context({ req: { headers: { cookie: hosted, 'x-forwarded-proto': 'https' } } })).person, person);
    const cookie = cookieOf(answer);
    assert.deepEqual((await module.context(request(cookie))).person, person);
    assert.equal((await module.context(request())).person, null);
    const [id, at] = cookie.slice('session='.length).split('.');
    const signed = (value, secret = SECRET) => `session=${value}.${createHmac('sha256', secret).update(value).digest('base64url')}`;
    assert.equal((await module.context(request(`session=${id}.${at}.AAAA`))).person, null, 'forged');
    assert.equal((await module.context(request(signed(`${id}.${Number(at) + 1}`).replace(/\.[^.]+$/, `.${cookie.split('.').at(-1)}`)))).person, null, 'altered');
    assert.equal((await module.context(request(signed(`${id}.${at}`, 'another app\'s secret, also long enough')))).person, null, 'another app');
    assert.equal((await module.context(request(signed(`${id}.${Math.floor(Date.now() / 1000) - 8 * 24 * 3600}`)))).person, null, 'over a week old');
    assert.deepEqual((await module.context(request(signed(`${id}.${at}`)))).person, person, 'signed with the right secret');
    assert.equal((await module.context(request(signed(`not-an-id.${at}`)))).person, null, 'no such account');
    // The node:http request (req) works as well as a fetch Request.
    assert.deepEqual((await module.context({ req: { headers: { cookie } } })).person, person);
    const out = module.signedOut(request().request);
    assert.match(out.headers.get('set-cookie'), /^session=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0$/);
  } finally {
    done();
  }
});

test('next is an address on this site, or home', async () => {
  const { module, done } = await people();
  try {
    for (const [given, want] of [['/inbox', '/inbox'], ['/a?b=1#c', '/a?b=1#c'], ['//evil.example', '/'], ['/\\evil.example', '/'], ['https://evil.example', '/'], ['javascript:alert(1)', '/'], ['/a\tb', '/'], ['', '/'], [null, '/'], ['inbox', '/']]) {
      assert.equal(module.safeNext(given), want, String(given));
    }
  } finally {
    done();
  }
});

test('without SESSION_SECRET, npm start refuses to sign anyone in; npm run dev makes its own', async () => {
  const prod = await people({ SESSION_SECRET: '', NODE_ENV: 'production' });
  try {
    const { person } = await prod.module.signUp({ name: 'Ada', email: 'ada@example.com', password: 'correct horse' });
    // A visitor carrying a cookie: nobody, not an error on every page.
    assert.deepEqual(await prod.module.context(request('session=a.b.c')), { person: null });
    assert.throws(() => prod.module.signedIn(person, request().request), /SESSION_SECRET isn't set/);
    process.env.SESSION_SECRET = 'too short';
    assert.throws(() => prod.module.signedIn(person, request().request), /32 characters or more/);
  } finally {
    prod.done();
  }
  const dev = await people({ SESSION_SECRET: '', NODE_ENV: 'development' });
  try {
    const { person } = await dev.module.signUp({ name: 'Ada', email: 'ada@example.com', password: 'correct horse' });
    const cookie = cookieOf(dev.module.signedIn(person, request().request));
    assert.deepEqual((await dev.module.context(request(cookie))).person, person);
  } finally {
    dev.done();
    process.env.NODE_ENV = '';
  }
});

test('server.js wired: context to the actions and the router; anything else is left to the person', () => {
  const server = appPlan({ name: 'A', pages: [{ title: 'Home', address: '/' }] }).files.find((f) => f.key === '/server.js').text;
  const wired = wireServer(server);
  assert.ok(wired.ok, wired.why);
  assert.match(wired.text, /import \{ createActions \} from '@zubra\/actions';\nimport \{ context \} from '\.\/people\/people\.js';/);
  assert.match(wired.text, /createActions\(\{ components, context \}\)/);
  assert.match(wired.text, /createRouter\(\{ zubra, components, actions, context, head: actions\.script\(\) \}\)/);
  assert.match(wireServer(wired.text).why, /already imports/);
  assert.match(wireServer(server.replace('createActions({ components })', 'createActions({ components, compress: true })')).why, /exactly once/);
  assert.ok(wireServer(server.replace(/\n/g, '\r\n')).text.includes("from '@zubra/actions';\r\nimport { context }"));
});

test('the sign-in and sign-up pages, and a page for signed-in people with Remove, compile; Remove is checked on the server', () => {
  const page = componentFile({ tag: 'inbox-page', route: '/inbox', title: 'Inbox', guard: true, shows: { name: 'messages', path: '../records/messages.js', fields: ['name'], remove: true } });
  assert.ok(page.ok, page.error);
  assert.match(page.text, /export async function load\(\{ params, context, url \}\) \{\n {4}if \(!context\.person\) return redirect\(`\/sign-in\?next=\$\{encodeURIComponent\(url\.pathname\)\}`\)/);
  // Remove: the owner's alone, checked on the server.
  assert.match(page.text, /export async function remove\(formData, \{ person \}\) \{\n {4}'use server'\n {4}if \(person\?\.role !== 'owner'\) return \{ error: 'Only the owner of the app removes records\.' \}/);
  assert.match(page.text, /canRemove: context\.person\?\.role === 'owner'/);
  assert.match(page.text, /<form zb-if=\{canRemove\} action=\{remove\} data-zb-native>/);
  const files = { '/components/sign-in-page.zb': signInPage(), '/components/sign-up-page.zb': signUpPage(), '/components/inbox-page.zb': page.text, '/records/messages.js': recordsModule({ name: 'messages', fields: ['name'] }) };
  for (const key of Object.keys(files).filter((k) => k.endsWith('.zb'))) {
    assert.deepEqual(compileErrors(compiler, key, files), [], key);
    // The browser's module: no people module, no records module, no password.
    const browser = compiler.request({ emit: 'js', path: key, files }).output;
    assert.doesNotMatch(browser, /import[^\n]*(people|records)\//, key);
  }
  assert.match(componentFile({ tag: 'inbox-card', guard: true }).error, /Only a page can be for signed-in people/);
  // The owner's page: anyone else signed in finds nothing.
  const owners = componentFile({ tag: 'admin-page', route: '/admin', guard: 'owner' });
  assert.match(owners.text, /import \{ notFound, redirect \} from '@zubra\/router'/);
  assert.match(owners.text, /if \(context\.person\.role !== 'owner'\) return notFound\(\)/);
  assert.deepEqual(compileErrors(compiler, '/components/admin-page.zb', { '/components/admin-page.zb': owners.text }), []);
  // A form's server function answers whoever posts: never on a page that keeps people out.
  assert.match(componentFile({ tag: 'inbox-page', route: '/inbox', guard: 'people', uses: [{ path: './contact-form.zb', tag: 'contact-form', answers: true }] }).error, /still take anyone's sends/);
  assert.equal(removesRecords(recordsModule({ name: 'm', fields: ['a'] })), true);
  assert.equal(removesRecords('export async function all() {}'), false);
});
