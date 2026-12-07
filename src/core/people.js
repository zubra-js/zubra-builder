// Sign-in for an app (plan/decisions/0009-people.md, 0010-safer-sign-in.md): people with accounts,
// and pages and actions that know who is signed in. What it writes is plain JavaScript the person
// can read and change, on Node's own crypto: passwords hashed with scrypt, a session in a signed,
// HttpOnly cookie, wrong passwords limited, sessions that can be ended, and links to set a new
// password that the owner hands over (no email). Zubra gives the rest: `context` for pages and
// actions (createRouter, createActions), `redirect` in a load, and actions that refuse another
// site's posts. Pure: texts in, texts out.
import { componentFile } from './scaffold.js';

/** Where the people module goes. */
export const PEOPLE = '/people/people.js';
export const RESET_LINK = '/people/reset-link.js';
export const SIGN_IN = '/components/sign-in-page.zb';
export const SIGN_UP = '/components/sign-up-page.zb';
export const ACCOUNT = '/components/account-page.zb';
export const RESET = '/components/reset-page.zb';
export const PEOPLE_PAGE = '/components/people-page.zb';

/** Every file sign-in writes, new: `[{ key, text }]` (server.js, package.json and the menu are changed apart). */
export function peopleFiles() {
  return [
    { key: PEOPLE, text: peopleModule() },
    { key: RESET_LINK, text: resetLinkScript() },
    { key: SIGN_IN, text: signInPage() },
    { key: SIGN_UP, text: signUpPage() },
    { key: ACCOUNT, text: accountPage() },
    { key: RESET, text: resetPage() },
    { key: PEOPLE_PAGE, text: peoplePage() },
  ];
}

/** The people module: accounts, passwords, sessions, the request's person, a safe next address. */
export function peopleModule() {
  return `// People: who has an account, and who is signed in. Server code only (pages' load and forms'
// 'use server' functions import it; server.js gives \`context\` to both).
// - Accounts are kept in sign-in/people.json, in DATA_DIR (when the Builder runs the app, a copy)
//   or data/.
// - A password is never kept: its scrypt hash is, with a salt of its own.
// - The first account made is the app's owner (isOwner); every later one, a member. Anyone can
//   make an account, so signed in says who someone is; what they may do is the owner's alone.
// - Being signed in is a cookie: the account's id, its session number and when, signed with
//   SESSION_SECRET (HMAC), HttpOnly (page scripts can't read it), SameSite=Lax, for a week; over
//   https, __Host-session and Secure (only this site can set it).
// - Signing out everywhere, or a new password, moves the account's session number on: every
//   cookie made before is nobody.
// - Wrong passwords: after 5 for an email in 15 minutes, that email waits until the 15 are up.
// - A forgotten password: the owner makes a link to set a new one (resetLink), and hands it over;
//   for the owner's own, node people/reset-link.js, where the app runs. Once, for an hour.
// - SESSION_SECRET: 32 characters or more, set where the app runs. npm run dev makes one of its
//   own if it isn't set (everyone is signed out when it restarts); npm start refuses without one.
import { createHash, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const scrypted = promisify(scrypt);
const folder = process.env.DATA_DIR ?? 'data';
// In a folder of their own (sign-in/), where no records list can land (records are data/<name>.json).
const file = join(folder, 'sign-in', 'people.json');
// Links to set a new password: their tokens' hashes, whose account, until when.
const resetsFile = join(folder, 'sign-in', 'resets.json');
const WEEK = 7 * 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const TRIES = 5;
const WAIT = 15 * 60 * 1000;

let ownSecret = null;
/** Whether there is a secret to sign and check sessions with. */
const ready = () => (process.env.SESSION_SECRET ?? '').length >= 32 || process.env.NODE_ENV === 'development';

function secret() {
  const given = process.env.SESSION_SECRET ?? '';
  if (given.length >= 32) return given;
  if (process.env.NODE_ENV === 'development') {
    ownSecret ??= randomBytes(32).toString('base64url');
    return ownSecret;
  }
  throw new Error('SESSION_SECRET isn\\'t set (32 characters or more): set it where the app runs.');
}

async function listIn(path) {
  try {
    const list = JSON.parse((await readFile(path, 'utf8')).replace(/^\\uFEFF/, ''));
    if (!Array.isArray(list)) throw new Error(\`\${path} should hold a list: [ … ]\`);
    return list;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}
const accounts = () => listIn(file);

// One write at a time to each file; written beside, then put in place (on Windows, once no reader
// has it open). \`change\` changes the list it is given, and answers; an answer with an error
// writes nothing.
const writing = new Map();
function keepIn(path, change) {
  const done = (writing.get(path) ?? Promise.resolve()).then(async () => {
    const list = await listIn(path);
    const answer = await change(list);
    if (answer.error) return answer;
    await mkdir(dirname(path), { recursive: true });
    const next = \`\${path}.\${process.pid}.next\`;
    await writeFile(next, JSON.stringify(list, null, 2));
    for (let tries = 0; ; tries++) {
      try { await rename(next, path); break; } catch (error) {
        if (tries >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 10 * (tries + 1)));
      }
    }
    return answer;
  });
  writing.set(path, done.catch(() => {}));
  return done;
}

async function hash(password, salt = randomBytes(16)) {
  const key = await scrypted(password, salt, 64);
  return \`scrypt:\${salt.toString('base64')}:\${key.toString('base64')}\`;
}

async function matches(password, kept) {
  const [kind, salt, key] = String(kept ?? '').split(':');
  if (kind !== 'scrypt' || !salt || !key) return false;
  const given = Buffer.from((await hash(password, Buffer.from(salt, 'base64'))).split(':')[2], 'base64');
  const want = Buffer.from(key, 'base64');
  return given.length === want.length && timingSafeEqual(given, want);
}

/** What the browser and the pages see of an account: never its password's hash. */
const shown = (account) => ({ id: account.id, name: account.name, email: account.email, role: account.role === 'owner' ? 'owner' : 'member' });

/**
 * Whether a person is the app's owner: the first account made. Only the owner removes records,
 * and sees pages "for the owner". (Anyone can make an account: being signed in says who someone
 * is, not what they may do.) The role is read from people.json on the server, never from them.
 */
export const isOwner = (person) => person?.role === 'owner';
const tidyEmail = (email) => String(email ?? '').trim().toLowerCase();
const badPassword = (password) => password.length < 8 || password.length > 200;

/** Make an account. Returns { person } or { error } (in words, for the form). */
export function signUp({ name, email, password }) {
  name = String(name ?? '').trim();
  email = tidyEmail(email);
  password = String(password ?? '');
  if (!name || name.length > 100) return Promise.resolve({ error: 'Your name, please (100 characters at most).' });
  if (email.length > 200 || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) return Promise.resolve({ error: 'An email address, like ada@example.com.' });
  if (badPassword(password)) return Promise.resolve({ error: 'A password of 8 characters or more (200 at most).' });
  return keepIn(file, async (list) => {
    if (list.some((account) => account.email === email)) return { error: 'There is already an account with that email: sign in instead.' };
    // The first account is the app's owner; every later one, a member.
    const account = { id: randomUUID(), name, email, password: await hash(password), role: list.length === 0 ? 'owner' : 'member', session: 0, added: new Date().toISOString() };
    list.push(account);
    return answered(account);
  });
}

// Checked against when there is no such account, so a wrong email takes as long as a wrong password.
const NOBODY = 'scrypt:AAAAAAAAAAAAAAAAAAAAAA==:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

// Tries, by email, in this server's memory (a restart forgets them): after TRIES wrong ones within
// WAIT of the first, that email waits until WAIT is up. Counted before the password is checked, so
// many at once can't all slip in; a right one clears them. Any email counts the same, an account's
// or not, so the wait says nothing about who has one.
const tries = new Map();
function waitFor(email) {
  const tried = tries.get(email);
  if (tried && Date.now() - tried.since >= WAIT) tries.delete(email);
  const left = tries.get(email);
  return left && left.count >= TRIES ? Math.max(1, Math.ceil((left.since + WAIT - Date.now()) / 60000)) : 0;
}
function tried(email) {
  const known = tries.get(email) ?? { count: 0, since: Date.now() };
  known.count += 1;
  tries.set(email, known);
  // Kept small: the old go first.
  if (tries.size > 10000) for (const [key, value] of tries) if (Date.now() - value.since >= WAIT) tries.delete(key);
  while (tries.size > 10000) tries.delete(tries.keys().next().value);
}

/** Check an email and password. Returns { person } or { error } (the same words either way). */
export async function signIn({ email, password }) {
  email = tidyEmail(email).slice(0, 200);
  password = String(password ?? '');
  const minutes = waitFor(email);
  if (minutes) return { error: \`Too many tries for that email: try again in \${minutes} minute\${minutes === 1 ? '' : 's'}.\` };
  tried(email);
  const account = (await accounts()).find((a) => a.email === email);
  const right = await matches(password.length <= 200 ? password : '', account?.password ?? NOBODY);
  if (!account || !right) return { error: 'That email and password don\\'t match an account.' };
  tries.delete(email);
  return answered(account);
}

const sign = (value) => createHmac('sha256', secret()).update(value).digest('base64url');
// Over https: the request's own address, or a proxy that ends TLS saying so (X-Forwarded-Proto).
// Read as @zubra/actions reads it: the first of a list, any case.
const forwardedHttps = (value) => String(value ?? '').split(',')[0].trim().toLowerCase() === 'https';
const https = (request) => new URL(request.url).protocol === 'https:' || forwardedHttps(request.headers.get('x-forwarded-proto'));

/** This site's address, for a link to it: https when a proxy that ends TLS says so. */
export function origin(request) {
  const url = new URL(request.url);
  return \`\${https(request) ? 'https:' : url.protocol}//\${url.host}\`;
}
// Over https the cookie is __Host-session (Secure, Path=/, no Domain): only this site can set it.
const cookie = (value, request, age) => (https(request)
  ? \`__Host-session=\${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=\${age}; Secure\`
  : \`session=\${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=\${age}\`);

/** An address on this site to go back to (\`next\`), else '/': never another site. */
export function safeNext(next) {
  const to = String(next ?? '');
  return /^\\/(?![\\/\\\\])/.test(to) && !/[\\u0000-\\u001f\\u007f]/.test(to) ? to : '/';
}

// The session number each answer of signIn, signUp, changePassword and resetPassword saw, by its
// person: signedIn refuses one whose account has moved on since (signed out everywhere, or a new
// password, while a sign-in with the old one was being checked), so the old password can't slip
// a cookie past the change.
const seen = new WeakMap();
function answered(account) {
  const person = shown(account);
  seen.set(person, account.session ?? 0);
  return { person };
}

/** Signed in: the answer to a sign-in form, going to \`next\` with the session's cookie. */
export async function signedIn(person, request, next = '/') {
  const account = (await accounts()).find((a) => a.id === person?.id);
  if (!account) throw new Error('There is no such account to sign in.');
  const session = account.session ?? 0;
  // Signed out everywhere since the password was checked: no cookie; sign in again.
  if (seen.has(person) && seen.get(person) !== session) return new Response(null, { status: 303, headers: { location: '/sign-in' } });
  const value = \`\${account.id}.\${session}.\${Date.now()}\`;
  return new Response(null, { status: 303, headers: { location: safeNext(next), 'set-cookie': cookie(\`\${value}.\${sign(value)}\`, request, WEEK / 1000) } });
}

/** Signed out: the cookie gone, and home. */
export function signedOut(request) {
  return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': cookie('', request, 0) } });
}

// The account's session number moves on, its password too when given: every cookie made before is
// nobody. \`at\`: the number it must still be at (the one a password check saw), else the change is
// refused with \`refused\`.
function renew(id, password, at, refused) {
  return keepIn(file, (list) => {
    const account = list.find((a) => a.id === id);
    if (!account) return { error: 'That account is gone.' };
    if (at !== undefined && (account.session ?? 0) !== at) return { error: refused };
    if (password) account.password = password;
    account.session = (account.session ?? 0) + 1;
    return answered(account);
  });
}

/** Signs an account out everywhere: on every device, this one too. Returns { person } or { error }. */
export function signOutEverywhere(person) {
  return renew(String(person?.id ?? ''));
}

/**
 * A new password for the person signed in, given their password now (wrong ones count as tries).
 * Every other session ends: sign them in again (signedIn) to go on here. { person } or { error }.
 */
export async function changePassword(person, { current, password }) {
  if (!person) return { error: 'Sign in first.' };
  password = String(password ?? '');
  if (badPassword(password)) return { error: 'A new password of 8 characters or more (200 at most).' };
  const checked = await signIn({ email: person.email, password: current });
  if (checked.error) return { error: checked.error.startsWith('Too many') ? checked.error : 'That isn\\'t your password now.' };
  // Only if nothing moved the account on since its password was checked (another new password, a
  // link, Sign out everywhere): a change checked against the old password can't undo a newer one.
  return renew(person.id, await hash(password), seen.get(checked.person), 'Your password changed while this was being checked: sign in and try again.');
}

/** Everyone with an account, for the owner's page: never their passwords' hashes. */
export async function everyone() {
  return (await accounts()).map(shown);
}

const digest = (token) => createHash('sha256').update(String(token ?? '')).digest('hex');

/**
 * A link to set a new password, for the account with this email: { link } or { error }. It works
 * once, for an hour, and a newer one for the same account replaces it. There is no email here:
 * the owner gives it to them (from /people), or makes their own (node people/reset-link.js).
 * Only the token's hash is kept.
 */
export async function resetLink(email, origin = '') {
  const account = (await accounts()).find((a) => a.email === tidyEmail(email));
  if (!account) return { error: 'There is no account with that email.' };
  const token = randomBytes(32).toString('base64url');
  await keepIn(resetsFile, (list) => {
    const live = list.filter((reset) => reset.until > Date.now() && reset.id !== account.id);
    list.splice(0, list.length, ...live, { id: account.id, hash: digest(token), until: Date.now() + HOUR });
    return {};
  });
  return { link: \`\${origin}/reset?token=\${token}\` };
}

/** Set a new password with a link's token: once, within its hour. Every session ends. { person } or { error }. */
export async function resetPassword({ token, password }) {
  password = String(password ?? '');
  if (badPassword(password)) return { error: 'A password of 8 characters or more (200 at most).' };
  const want = digest(token);
  const used = await keepIn(resetsFile, (list) => {
    const at = list.findIndex((reset) => reset.hash === want && reset.until > Date.now());
    if (at < 0) return { error: 'That link has been used, or is over an hour old: ask for a new one.' };
    return { id: list.splice(at, 1)[0].id };
  });
  if (used.error) return used;
  // Whatever the account did since the link was made: someone who has the old password and keeps
  // changing it can't keep the owner's link from working. (A link handed to the wrong person is
  // ended by making a newer one.)
  const answer = await renew(used.id, await hash(password));
  // A link that worked is as good as a right password: the wrong tries before it are cleared.
  if (answer.person) tries.delete(answer.person.email);
  return answer;
}

/**
 * Who is signed in, for a request: server.js gives this to createRouter and createActions as
 * \`context\`, so every page's load and every form's 'use server' function gets { person } (null
 * when nobody is signed in, or the cookie isn't one this app signed, or it is over a week old, or
 * the account's sessions were ended since).
 */
export async function context({ request, req }) {
  const header = req?.headers?.cookie ?? request?.headers?.get?.('cookie') ?? '';
  // Over https, only __Host-session: a cookie of that name can't be set by another subdomain, or
  // over plain http. (Over http, the local app, the plain name.)
  const secure = request ? https(request) : (forwardedHttps(req?.headers?.['x-forwarded-proto']) || Boolean(req?.socket?.encrypted));
  const named = secure ? '__Host-session' : 'session';
  const value = new RegExp(\`(?:^|;\\\\s*)\${named}=([^;]*)\`).exec(header)?.[1] ?? '';
  const [id, session, at, mac] = value.split('.');
  if (!id || !/^\\d+$/.test(session ?? '') || !/^\\d+$/.test(at ?? '') || !mac) return { person: null };
  // No secret to check it with (npm start without SESSION_SECRET): nobody, not an error page.
  if (!ready()) return { person: null };
  const want = Buffer.from(sign(\`\${id}.\${session}.\${at}\`));
  const given = Buffer.from(mac);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return { person: null };
  const age = Date.now() - Number(at);
  if (!(age < WEEK && age > -60000)) return { person: null };
  const account = (await accounts()).find((a) => a.id === id);
  if (!account || Number(session) !== (account.session ?? 0)) return { person: null };
  return { person: shown(account) };
}
`;
}

/** people/reset-link.js: a link to set a new password, made where the app runs (the owner's too). */
export function resetLinkScript() {
  return `// A link to set a new password, for the account with this email (the owner's too), made where
// the app keeps its data. In the app's folder, with the app's DATA_DIR if it has one:
//   node people/reset-link.js ada@example.com https://your-app.example
// Give it to them yourself. It works once, for an hour, and signs that account out everywhere.
import { resetLink } from './people.js';

const [email, origin = ''] = process.argv.slice(2);
if (!email) {
  console.error('Whose? node people/reset-link.js <email> [the app\\'s address, like https://your-app.example]');
  process.exit(1);
}
const answer = await resetLink(email, origin.replace(/\\/+$/, ''));
if (answer.error) {
  console.error(answer.error);
  process.exit(1);
}
console.log(origin ? answer.link : \`\${answer.link}   (after the app's address)\`);
`;
}

/** The sign-in page: the form, or who is signed in and Sign out. */
export function signInPage() {
  return `<!--
  Sign in (people/people.js). Signed in already, it says who, with Sign out. Both forms post as
  plain forms: the server answers with the session's cookie, and goes on to \`next\`.
-->
<script>
  'use route /sign-in'
  import * as people from '../people/people.js'

  // Runs on the server for each request: who is signed in (context, from server.js), where to go
  // next, and what the last sign-in said (result, after it came back here).
  export async function load({ context, url, result }) {
    return {
      title: 'Sign in',
      person: context.person?.name ?? '',
      next: people.safeNext(url.searchParams.get('next')),
      said: result?.value?.error ?? '',
    }
  }

  export async function signIn(formData, { request }) {
    'use server'
    const answer = await people.signIn({ email: formData.get('email'), password: formData.get('password') })
    if (answer.error) return { error: answer.error }
    return people.signedIn(answer.person, request, formData.get('next'))
  }

  export async function signOut(formData, { request }) {
    'use server'
    return people.signedOut(request)
  }
</script>
<style>
  :host { display: block; }
  form { display: grid; gap: 0.75rem; max-width: 22rem; }
  label { display: grid; gap: 0.25rem; }
</style>
<sign-in-page title="Sign in" person="" next="/" said="">
  <h1>{title}</h1>
  <div zb-if={person}>
    <p>You're signed in as {person}. <a href="/account">Your account</a></p>
    <form action={signOut} data-zb-native>
      <button>Sign out</button>
    </form>
  </div>
  <div zb-else>
    <form action={signIn} data-zb-native>
      <input type="hidden" name="next" value={next}>
      <label>Email <input name="email" type="email" autocomplete="email" required></label>
      <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
      <button>Sign in</button>
    </form>
    <p role="status">{said}</p>
    <p>No account yet? <a href="/sign-up">Make one</a>.</p>
    <p>Forgot your password? Ask the app's owner for a link to set a new one.</p>
  </div>
</sign-in-page>
`;
}

/** The sign-up page: name, email, password; signed in once made. */
export function signUpPage() {
  return `<!--
  Make an account (people/people.js): name, email and a password of 8 characters or more. Once
  made, it is signed in, and goes home.
-->
<script>
  'use route /sign-up'
  import * as people from '../people/people.js'

  export async function load({ result }) {
    return { title: 'Make an account', said: result?.value?.error ?? '' }
  }

  export async function signUp(formData, { request }) {
    'use server'
    const answer = await people.signUp({ name: formData.get('name'), email: formData.get('email'), password: formData.get('password') })
    if (answer.error) return { error: answer.error }
    return people.signedIn(answer.person, request, '/')
  }
</script>
<style>
  :host { display: block; }
  form { display: grid; gap: 0.75rem; max-width: 22rem; }
  label { display: grid; gap: 0.25rem; }
</style>
<sign-up-page title="Make an account" said="">
  <h1>{title}</h1>
  <form action={signUp} data-zb-native>
    <label>Your name <input name="name" autocomplete="name" required></label>
    <label>Email <input name="email" type="email" autocomplete="email" required></label>
    <label>Password (8 characters or more) <input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
    <button>Make it</button>
  </form>
  <p role="status">{said}</p>
  <p>Have one? <a href="/sign-in">Sign in</a>.</p>
</sign-up-page>
`;
}

/** /account: who is signed in, a new password, and Sign out everywhere. */
export function accountPage() {
  return `<!--
  Your account (people/people.js), for the person signed in: a new password (which signs them out
  everywhere else), and Sign out everywhere. The owner gets a link to the people with accounts.
-->
<script>
  'use route /account'
  import { redirect } from '@zubra/router'
  import * as people from '../people/people.js'

  export async function load({ context, url, result }) {
    if (!context.person) return redirect(\`/sign-in?next=\${encodeURIComponent(url.pathname)}\`)
    return {
      title: 'Your account',
      name: context.person.name,
      email: context.person.email,
      owner: people.isOwner(context.person),
      said: result?.value?.error ?? (url.searchParams.has('changed') ? 'Your password is changed: you\\'re signed out everywhere else.' : ''),
    }
  }

  // Each checks who is signed in itself: a form's server function answers whoever posts to it.
  export async function changePassword(formData, { request, person }) {
    'use server'
    const answer = await people.changePassword(person, { current: formData.get('current'), password: formData.get('password') })
    if (answer.error) return { error: answer.error }
    // Every other session has ended; this one goes on, with a new cookie.
    return people.signedIn(answer.person, request, '/account?changed')
  }

  export async function signOutEverywhere(formData, { request, person }) {
    'use server'
    if (!person) return { error: 'Sign in first.' }
    await people.signOutEverywhere(person)
    return people.signedOut(request)
  }
</script>
<style>
  :host { display: block; }
  form { display: grid; gap: 0.75rem; max-width: 22rem; }
  label { display: grid; gap: 0.25rem; }
</style>
<account-page title="Your account" name="" email="" owner={false} said="">
  <h1>{title}</h1>
  <p>{name}, {email}</p>
  <p zb-if={owner}>You're this app's owner: <a href="/people">the people with accounts</a>.</p>
  <h2>A new password</h2>
  <form action={changePassword} data-zb-native>
    <label>Your password now <input name="current" type="password" autocomplete="current-password" required></label>
    <label>A new one (8 characters or more) <input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
    <button>Change it</button>
  </form>
  <p role="status">{said}</p>
  <h2>Signed in somewhere you shouldn't be?</h2>
  <form action={signOutEverywhere} data-zb-native>
    <button>Sign out everywhere</button>
  </form>
</account-page>
`;
}

/** /reset: a new password, with a link's token. */
export function resetPage() {
  return `<!--
  A new password (people/people.js), with a link the owner made (/people, or node
  people/reset-link.js). The link works once, for an hour; using it signs the account out
  everywhere, then in here.
-->
<script>
  'use route /reset'
  import * as people from '../people/people.js'

  export async function load({ url, result }) {
    return { title: 'A new password', token: url.searchParams.get('token') ?? '', said: result?.value?.error ?? '' }
  }

  export async function reset(formData, { request }) {
    'use server'
    const answer = await people.resetPassword({ token: formData.get('token'), password: formData.get('password') })
    if (answer.error) return { error: answer.error }
    return people.signedIn(answer.person, request, '/account?changed')
  }
</script>
<style>
  :host { display: block; }
  form { display: grid; gap: 0.75rem; max-width: 22rem; }
  label { display: grid; gap: 0.25rem; }
</style>
<reset-page title="A new password" token="" said="">
  <h1>{title}</h1>
  <form action={reset} data-zb-native>
    <input type="hidden" name="token" value={token}>
    <label>A new password (8 characters or more) <input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
    <button>Set it</button>
  </form>
  <p role="status">{said}</p>
  <p>The link works once, for an hour.</p>
</reset-page>
`;
}

/** /people: the owner's list of accounts, with a link to set a new password and Sign out everywhere. */
export function peoplePage() {
  return `<!--
  The people with accounts (people/people.js): the owner's page. Anyone else signed in finds
  nothing here. For each account: a link to set a new password, to give them yourself (there is
  no email), and Sign them out everywhere.
-->
<script>
  'use route /people'
  import { notFound, redirect } from '@zubra/router'
  import * as people from '../people/people.js'

  export async function load({ context, url, result }) {
    if (!context.person) return redirect(\`/sign-in?next=\${encodeURIComponent(url.pathname)}\`)
    if (!people.isOwner(context.person)) return notFound()
    return {
      title: 'People with accounts',
      everyone: await people.everyone(),
      said: result?.value?.error ?? result?.value?.message ?? '',
    }
  }

  // The owner's alone, checked here on the server, whatever the page showed. The link is shown on
  // a page of its own, never kept: not in a cookie (as a form's answer would be), not in the
  // browser's cache.
  export async function makeLink(formData, { request, person }) {
    'use server'
    if (!people.isOwner(person)) return { error: 'Only the owner of the app makes these links.' }
    const answer = await people.resetLink(formData.get('email'), people.origin(request))
    if (answer.error) return { error: answer.error }
    const safe = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
    const page = \`<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>A link to set a new password</title>
<h1>A link to set a new password</h1>
<p>For \${safe(formData.get('email'))}. Give it to them yourself: it works once, for an hour. Making another ends this one.</p>
<p><code style="overflow-wrap: anywhere">\${safe(answer.link)}</code></p>
<p><a href="/people">Back to the people with accounts</a></p>\`
    return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
  }

  export async function endSessions(formData, { person }) {
    'use server'
    if (!people.isOwner(person)) return { error: 'Only the owner of the app signs people out.' }
    const answer = await people.signOutEverywhere({ id: formData.get('id') })
    return answer.error ? { error: answer.error } : { message: \`\${answer.person.name} is signed out everywhere.\` }
  }
</script>
<style>
  :host { display: block; }
  ul { display: grid; gap: 0.75rem; padding: 0; list-style: none; }
  li form { display: inline; }
  code { overflow-wrap: anywhere; }
</style>
<people-page title="People with accounts" everyone={[]} said="">
  <h1>{title}</h1>
  <p>Forgot their password? Make them a link to set a new one, and give it to them yourself: it works once, for an hour.</p>
  <p role="status">{said}</p>
  <ul>
    <zb-each items={everyone} as="account" key={account.id}>
      <li>
        <strong>{account.name}</strong> <span>{account.email}</span> <small>{account.role}</small>
        <form action={makeLink} data-zb-native><input type="hidden" name="email" value={account.email}><button>A link to set a new password</button></form>
        <form action={endSessions} data-zb-native><input type="hidden" name="id" value={account.id}><button>Sign them out everywhere</button></form>
      </li>
    </zb-each>
  </ul>
</people-page>
`;
}

/**
 * server.js with `context` from the people module given to the actions and the router: three
 * insertions, each where its anchor is found exactly once (the starter's server.js has them all).
 * Returns `{ ok: true, text }`, or `{ ok: false, why }`: then the person wires it themselves.
 */
export function wireServer(text) {
  if (/from '\.\/people\/people\.js'/.test(text)) return { ok: false, why: 'it already imports people/people.js' };
  const steps = [
    // The import line itself, without its line ending: the new line goes after it, ending as it does.
    [/^import \{ createActions \} from '@zubra\/actions';/m, (line) => `${line}${eol(text)}import { context } from './people/people.js';`],
    [/createActions\(\{ components \}\)/, () => 'createActions({ components, context })'],
    [/createRouter\(\{ zubra, components, actions, head: actions\.script\(\) \}\)/, () => 'createRouter({ zubra, components, actions, context, head: actions.script() })'],
  ];
  let out = text;
  for (const [anchor, replace] of steps) {
    const all = out.match(new RegExp(anchor.source, `${anchor.flags.replace('g', '')}g`)) ?? [];
    if (all.length !== 1) return { ok: false, why: `it doesn't have ${anchor.source.replace(/\\/g, '')} exactly once` };
    out = out.replace(anchor, replace);
  }
  return { ok: true, text: out };
}
const eol = (text) => (text.includes('\r\n') ? '\r\n' : '\n');

/** A page only signed-in people see: its load sends anyone else to sign in, and back. */
export const guarded = (options) => componentFile({ ...options, guard: true });
