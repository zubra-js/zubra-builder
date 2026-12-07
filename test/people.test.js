// Sign-in (src/core/people.js, plan/decisions/0009-people.md): the people module run for real
// (accounts, scrypt, the signed session cookie, who a request is), server.js wired, the pages and a
// guarded page with Remove compiled.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { compileErrors } from '../src/core/edit.js';
import { peopleFiles, peopleModule, resetLinkScript, signInPage, signUpPage, wireServer } from '../src/core/people.js';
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
  return { module, dir, data: join(dir, 'data', 'sign-in', 'people.json'), done: () => rmSync(dir, { recursive: true, force: true }) };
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
    const answer = await module.signedIn(person, request().request, '/inbox');
    assert.equal(answer.status, 303);
    assert.equal(answer.headers.get('location'), '/inbox');
    assert.match(answer.headers.get('set-cookie'), /^session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800$/);
    // Over https: __Host-session, Secure; only that name is read there (another subdomain can't set it).
    const secure = (await module.signedIn(person, request('', 'https://bakery.example/').request)).headers.get('set-cookie');
    assert.match(secure, /^__Host-session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure$/);
    const hosted = secure.split(';')[0];
    assert.deepEqual((await module.context(request(hosted, 'https://bakery.example/'))).person, person);
    assert.equal((await module.context(request(cookieOf(answer), 'https://bakery.example/'))).person, null, 'the plain name over https');
    assert.deepEqual((await module.context({ req: { headers: { cookie: hosted, 'x-forwarded-proto': 'https' } } })).person, person);
    const cookie = cookieOf(answer);
    assert.deepEqual((await module.context(request(cookie))).person, person);
    assert.equal((await module.context(request())).person, null);
    // id.session.at.mac: the account, its session number, when (ms), signed.
    const [id, session, at] = cookie.slice('session='.length).split('.');
    assert.equal(session, '0');
    const signed = (value, secret = SECRET) => `session=${value}.${createHmac('sha256', secret).update(value).digest('base64url')}`;
    assert.equal((await module.context(request(`session=${id}.${session}.${at}.AAAA`))).person, null, 'forged');
    assert.equal((await module.context(request(signed(`${id}.${session}.${Number(at) + 1}`).replace(/\.[^.]+$/, `.${cookie.split('.').at(-1)}`)))).person, null, 'altered');
    assert.equal((await module.context(request(signed(`${id}.${session}.${at}`, 'another app\'s secret, also long enough')))).person, null, 'another app');
    assert.equal((await module.context(request(signed(`${id}.${session}.${Date.now() - 8 * 24 * 3600 * 1000}`)))).person, null, 'over a week old');
    assert.equal((await module.context(request(signed(`${id}.${session}.${Date.now() + 3600 * 1000}`)))).person, null, 'from the future');
    assert.equal((await module.context(request(signed(`${id}.1.${at}`)))).person, null, 'a session number the account isn\'t at');
    assert.equal((await module.context(request(signed(`${id}.${at}`)))).person, null, 'the old shape');
    assert.deepEqual((await module.context(request(signed(`${id}.${session}.${at}`)))).person, person, 'signed with the right secret');
    assert.equal((await module.context(request(signed(`not-an-id.${session}.${at}`)))).person, null, 'no such account');
    await assert.rejects(module.signedIn({ id: 'not-an-id' }, request().request), /no such account/);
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

test('wrong passwords: after 5 for an email, it waits 15 minutes, account or not; a right one clears them', async (t) => {
  const { module, done } = await people();
  try {
    await module.signUp({ name: 'Ada', email: 'ada@example.com', password: 'correct horse' });
    const wrong = () => module.signIn({ email: 'ADA@example.com ', password: 'wrong horse' });
    // A right one clears the wrong ones before it.
    for (let i = 0; i < 4; i++) await wrong();
    assert.ok((await module.signIn({ email: 'ada@example.com', password: 'correct horse' })).person);
    for (let i = 0; i < 4; i++) assert.match((await wrong()).error, /don't match/);
    // Many at once can't all slip in: each counts before its password is checked.
    const burst = await Promise.all(Array.from({ length: 6 }, wrong));
    assert.equal(burst.filter((answer) => /don't match/.test(answer.error)).length, 1);
    assert.match((await module.signIn({ email: 'ada@example.com', password: 'correct horse' })).error, /Too many tries for that email: try again in 15 minutes/);
    // An email with no account waits the same, and others aren't held up.
    for (let i = 0; i < 5; i++) await module.signIn({ email: 'nobody@example.com', password: 'x' });
    assert.match((await module.signIn({ email: 'nobody@example.com', password: 'x' })).error, /Too many tries/);
    assert.ok((await module.signUp({ name: 'Grace', email: 'grace@example.com', password: 'longenough' })).person);
    assert.ok((await module.signIn({ email: 'grace@example.com', password: 'longenough' })).person);
    // 15 minutes on, Ada signs in.
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 15 * 60 * 1000 + 1 });
    assert.ok((await module.signIn({ email: 'ada@example.com', password: 'correct horse' })).person);
  } finally {
    t.mock.timers.reset();
    done();
  }
});

test('sessions end: Sign out everywhere, a new password; every cookie from before is nobody', async () => {
  const { module, done } = await people();
  try {
    const { person } = await module.signUp({ name: 'Ada', email: 'ada@example.com', password: 'correct horse' });
    const laptop = cookieOf(await module.signedIn(person, request().request));
    const phone = cookieOf(await module.signedIn(person, request().request));
    assert.deepEqual((await module.context(request(phone))).person, person);
    assert.deepEqual((await module.signOutEverywhere(person)).person, person);
    assert.equal((await module.context(request(laptop))).person, null, 'the laptop');
    assert.equal((await module.context(request(phone))).person, null, 'the phone');
    // Signed in again: a cookie at the new session number.
    const again = cookieOf(await module.signedIn((await module.signIn({ email: 'ada@example.com', password: 'correct horse' })).person, request().request));
    assert.deepEqual((await module.context(request(again))).person, person);
    // A new password: the password now first (wrong ones count as tries), then every session ends.
    assert.match((await module.changePassword(null, { current: 'correct horse', password: 'battery staple' })).error, /Sign in first/);
    assert.match((await module.changePassword(person, { current: 'wrong horse', password: 'battery staple' })).error, /isn't your password now/);
    assert.match((await module.changePassword(person, { current: 'correct horse', password: 'short' })).error, /8 characters or more/);
    assert.deepEqual((await module.changePassword(person, { current: 'correct horse', password: 'battery staple' })).person, person);
    assert.equal((await module.context(request(again))).person, null);
    assert.ok((await module.signIn({ email: 'ada@example.com', password: 'battery staple' })).person);
    assert.match((await module.signIn({ email: 'ada@example.com', password: 'correct horse' })).error, /don't match/);
    // A sign-in checked with the old password, then signed out everywhere before its cookie is made: no cookie.
    const checked = await module.signIn({ email: 'ada@example.com', password: 'battery staple' });
    await module.signOutEverywhere(person);
    const late = await module.signedIn(checked.person, request().request, '/inbox');
    assert.equal(late.headers.get('location'), '/sign-in');
    assert.equal(late.headers.get('set-cookie'), null);
    // A new password checked against the old one, while Sign out everywhere lands: refused, and the password stays.
    const changing = module.changePassword(person, { current: 'battery staple', password: 'undoing it' });
    await module.signOutEverywhere(person);
    assert.match((await changing).error, /changed while this was being checked/);
    assert.ok((await module.signIn({ email: 'ada@example.com', password: 'battery staple' })).person);
    // A person from context (not an answer) signs in at the number the account is at.
    assert.ok((await module.signedIn({ ...person }, request().request)).headers.get('set-cookie'));
    assert.match((await module.signOutEverywhere({ id: 'not-an-id' })).error, /gone/);
    assert.match((await module.signOutEverywhere(null)).error, /gone/);
  } finally {
    done();
  }
});

test('a link to set a new password: once, for an hour, only its hash kept; the newest for an account counts', async (t) => {
  const { module, dir, done } = await people();
  try {
    const { person } = await module.signUp({ name: 'Ada', email: 'ada@example.com', password: 'correct horse' });
    await module.signUp({ name: 'Grace', email: 'grace@example.com', password: 'longenough' });
    const kept = cookieOf(await module.signedIn(person, request().request));
    // Locked out by wrong tries: a link that works clears them.
    for (let i = 0; i < 5; i++) await module.signIn({ email: 'ada@example.com', password: 'guess' });
    assert.match((await module.signIn({ email: 'ada@example.com', password: 'correct horse' })).error, /Too many/);
    assert.match((await module.resetLink('nobody@example.com')).error, /no account with that email/);
    const first = await module.resetLink(' ADA@example.com', 'https://bakery.example');
    assert.match(first.link, /^https:\/\/bakery\.example\/reset\?token=[A-Za-z0-9_-]{43}$/);
    const second = await module.resetLink('ada@example.com');
    const token = (link) => new URL(link, 'http://x').searchParams.get('token');
    const resets = readFileSync(join(dir, 'data', 'sign-in', 'resets.json'), 'utf8');
    assert.ok(!resets.includes(token(second.link)), 'only the token\'s hash is kept');
    assert.equal(JSON.parse(resets).length, 1);
    // The older link is replaced by the newer.
    assert.match((await module.resetPassword({ token: token(first.link), password: 'battery staple' })).error, /used, or is over an hour old/);
    assert.match((await module.resetPassword({ token: token(second.link), password: 'short' })).error, /8 characters or more/);
    assert.match((await module.resetPassword({ token: '', password: 'battery staple' })).error, /used/);
    assert.deepEqual((await module.resetPassword({ token: token(second.link), password: 'battery staple' })).person, person);
    assert.ok((await module.signIn({ email: 'ada@example.com', password: 'battery staple' })).person);
    assert.equal((await module.context(request(kept))).person, null, 'signed out everywhere');
    // Once.
    assert.match((await module.resetPassword({ token: token(second.link), password: 'another one' })).error, /used/);
    // An hour.
    const late = await module.resetLink('grace@example.com');
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 60 * 60 * 1000 + 1 });
    assert.match((await module.resetPassword({ token: token(late.link), password: 'battery staple' })).error, /over an hour old/);
    t.mock.timers.reset();
    // The owner's link wins over the account's own changes: someone with the old password who keeps
    // changing it can't keep it from working. A change checked before the link was used is refused.
    const grace = (await module.signIn({ email: 'grace@example.com', password: 'longenough' })).person;
    const owners = await module.resetLink('grace@example.com');
    await module.changePassword(grace, { current: 'longenough', password: 'stolen one' });
    await module.signOutEverywhere(grace);
    const stolen = (await module.signIn({ email: 'grace@example.com', password: 'stolen one' })).person;
    const undoing = module.changePassword(stolen, { current: 'stolen one', password: 'keeping it' });
    assert.ok((await module.resetPassword({ token: token(owners.link), password: 'graces own' })).person);
    assert.match((await undoing).error, /changed while this was being checked/);
    assert.ok((await module.signIn({ email: 'grace@example.com', password: 'graces own' })).person);
    assert.match((await module.signIn({ email: 'grace@example.com', password: 'stolen one' })).error, /don't match/);
    // The site's address for a link: https when a proxy that ends TLS says so.
    assert.equal(module.origin(new Request('http://bakery.example:8080/_zb/action/x', { headers: { 'x-forwarded-proto': 'https' } })), 'https://bakery.example:8080');
    assert.equal(module.origin(new Request('http://localhost:3000/x')), 'http://localhost:3000');
    // Read as @zubra/actions reads it: the first of a list, any case.
    for (const said of ['https, http', 'HTTPS']) {
      assert.equal(module.origin(new Request('http://bakery.example/x', { headers: { 'x-forwarded-proto': said } })), 'https://bakery.example', said);
      assert.match((await module.signedIn((await module.signIn({ email: 'ada@example.com', password: 'battery staple' })).person, new Request('http://bakery.example/', { headers: { 'x-forwarded-proto': said } }))).headers.get('set-cookie'), /^__Host-session=.*Secure$/, said);
    }
    assert.equal(module.origin(new Request('http://bakery.example/x', { headers: { 'x-forwarded-proto': 'http, https' } })), 'http://bakery.example');
    // The owner's list: never a password's hash.
    const list = await module.everyone();
    assert.deepEqual(list.map((p) => [p.name, p.role]), [['Ada', 'owner'], ['Grace', 'member']]);
    assert.ok(list.every((p) => !('password' in p)));
  } finally {
    t.mock.timers.reset();
    done();
  }
});

test('node people/reset-link.js <email>: the link, made where the app keeps its data', async () => {
  const { module, dir, done } = await people();
  try {
    await module.signUp({ name: 'Ada', email: 'ada@example.com', password: 'correct horse' });
    mkdirSync(join(dir, 'people'));
    writeFileSync(join(dir, 'people', 'people.js'), peopleModule());
    writeFileSync(join(dir, 'people', 'reset-link.js'), resetLinkScript());
    writeFileSync(join(dir, 'package.json'), '{ "type": "module" }');
    const run = (...args) => spawnSync(process.execPath, [join('people', 'reset-link.js'), ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, DATA_DIR: join(dir, 'data') } });
    const made = run('ada@example.com', 'https://bakery.example/');
    assert.equal(made.status, 0, made.stderr);
    const link = made.stdout.trim();
    assert.match(link, /^https:\/\/bakery\.example\/reset\?token=/);
    assert.deepEqual((await module.resetPassword({ token: new URL(link).searchParams.get('token'), password: 'battery staple' })).person.name, 'Ada');
    assert.match(run('ada@example.com').stdout, /^\/reset\?token=\S+ {3}\(after the app's address\)/);
    const nobody = run('nobody@example.com');
    assert.equal(nobody.status, 1);
    assert.match(nobody.stderr, /no account/);
    assert.equal(run().status, 1);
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
    await assert.rejects(prod.module.signedIn(person, request().request), /SESSION_SECRET isn't set/);
    process.env.SESSION_SECRET = 'too short';
    await assert.rejects(prod.module.signedIn(person, request().request), /32 characters or more/);
  } finally {
    prod.done();
  }
  const dev = await people({ SESSION_SECRET: '', NODE_ENV: 'development' });
  try {
    const { person } = await dev.module.signUp({ name: 'Ada', email: 'ada@example.com', password: 'correct horse' });
    const cookie = cookieOf(await dev.module.signedIn(person, request().request));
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
  const files = { ...Object.fromEntries(peopleFiles().map((made) => [made.key, made.text])), '/components/inbox-page.zb': page.text, '/records/messages.js': recordsModule({ name: 'messages', fields: ['name'] }) };
  assert.deepEqual(Object.keys(files).filter((k) => k.endsWith('.zb')).length, 6);
  assert.equal(files['/components/sign-in-page.zb'], signInPage());
  assert.equal(files['/components/sign-up-page.zb'], signUpPage());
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
