// Sign-in for an app (plan/decisions/0009-people.md): people with accounts, and pages and actions
// that know who is signed in. What it writes is plain JavaScript the person can read and change,
// on Node's own crypto: passwords hashed with scrypt, a session in a signed, HttpOnly cookie.
// Zubra gives the rest: `context` for pages and actions (createRouter, createActions), `redirect`
// in a load, and actions that refuse another site's posts. Pure: texts in, texts out.
import { componentFile } from './scaffold.js';

/** Where the people module goes. */
export const PEOPLE = '/people/people.js';
export const SIGN_IN = '/components/sign-in-page.zb';
export const SIGN_UP = '/components/sign-up-page.zb';

/** The people module: accounts, passwords, sessions, the request's person, a safe next address. */
export function peopleModule() {
  return `// People: who has an account, and who is signed in. Server code only (pages' load and forms'
// 'use server' functions import it; server.js gives \`context\` to both).
// - Accounts are kept in people.json, in DATA_DIR (when the Builder runs the app, a copy) or data/.
// - A password is never kept: its scrypt hash is, with a salt of its own.
// - The first account made is the app's owner (isOwner); every later one, a member. Anyone can
//   make an account, so signed in says who someone is; what they may do is the owner's alone.
// - Being signed in is a cookie: the account's id and when, signed with SESSION_SECRET (HMAC),
//   HttpOnly (page scripts can't read it), SameSite=Lax, for a week; over https, __Host-session
//   and Secure (only this site can set it).
// - SESSION_SECRET: 32 characters or more, set where the app runs. npm run dev makes one of its
//   own if it isn't set (everyone is signed out when it restarts); npm start refuses without one.
import { createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const hashed = promisify(scrypt);
const folder = process.env.DATA_DIR ?? 'data';
const file = join(folder, 'people.json');
const WEEK = 7 * 24 * 60 * 60;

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

async function accounts() {
  try {
    const list = JSON.parse((await readFile(file, 'utf8')).replace(/^\\uFEFF/, ''));
    if (!Array.isArray(list)) throw new Error(\`\${file} should hold a list of accounts: [ … ]\`);
    return list;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

// One write at a time; written beside, then put in place (on Windows, once no reader has it open).
let writing = Promise.resolve();
function keep(change) {
  const done = writing.then(async () => {
    const list = await accounts();
    const answer = await change(list);
    if (answer.error) return answer;
    await mkdir(folder, { recursive: true });
    const next = \`\${file}.\${process.pid}.next\`;
    await writeFile(next, JSON.stringify(list, null, 2));
    for (let tries = 0; ; tries++) {
      try { await rename(next, file); break; } catch (error) {
        if (tries >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 10 * (tries + 1)));
      }
    }
    return answer;
  });
  writing = done.catch(() => {});
  return done;
}

async function hash(password, salt = randomBytes(16)) {
  const key = await hashed(password, salt, 64);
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

/** Make an account. Returns { person } or { error } (in words, for the form). */
export function signUp({ name, email, password }) {
  name = String(name ?? '').trim();
  email = tidyEmail(email);
  password = String(password ?? '');
  if (!name || name.length > 100) return Promise.resolve({ error: 'Your name, please (100 characters at most).' });
  if (email.length > 200 || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) return Promise.resolve({ error: 'An email address, like ada@example.com.' });
  if (password.length < 8 || password.length > 200) return Promise.resolve({ error: 'A password of 8 characters or more.' });
  return keep(async (list) => {
    if (list.some((account) => account.email === email)) return { error: 'There is already an account with that email: sign in instead.' };
    // The first account is the app's owner; every later one, a member.
    const account = { id: randomUUID(), name, email, password: await hash(password), role: list.length === 0 ? 'owner' : 'member', added: new Date().toISOString() };
    list.push(account);
    return { person: shown(account) };
  });
}

// Checked against when there is no such account, so a wrong email takes as long as a wrong password.
const NOBODY = 'scrypt:AAAAAAAAAAAAAAAAAAAAAA==:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

/** Check an email and password. Returns { person } or { error } (the same words either way). */
export async function signIn({ email, password }) {
  const account = (await accounts()).find((a) => a.email === tidyEmail(email));
  const right = await matches(String(password ?? ''), account?.password ?? NOBODY);
  return account && right ? { person: shown(account) } : { error: 'That email and password don\\'t match an account.' };
}

const sign = (value) => createHmac('sha256', secret()).update(value).digest('base64url');
const https = (request) => new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
// Over https the cookie is __Host-session (Secure, Path=/, no Domain): only this site can set it.
const cookie = (value, request, age) => (https(request)
  ? \`__Host-session=\${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=\${age}; Secure\`
  : \`session=\${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=\${age}\`);

/** An address on this site to go back to (\`next\`), else '/': never another site. */
export function safeNext(next) {
  const to = String(next ?? '');
  return /^\\/(?![\\/\\\\])/.test(to) && !/[\\u0000-\\u001f\\u007f]/.test(to) ? to : '/';
}

/** Signed in: the answer to a sign-in form, going to \`next\` with the session's cookie. */
export function signedIn(person, request, next = '/') {
  const value = \`\${person.id}.\${Math.floor(Date.now() / 1000)}\`;
  return new Response(null, { status: 303, headers: { location: safeNext(next), 'set-cookie': cookie(\`\${value}.\${sign(value)}\`, request, WEEK) } });
}

/** Signed out: the cookie gone, and home. */
export function signedOut(request) {
  return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': cookie('', request, 0) } });
}

/**
 * Who is signed in, for a request: server.js gives this to createRouter and createActions as
 * \`context\`, so every page's load and every form's 'use server' function gets { person } (null
 * when nobody is signed in, or the cookie isn't one this app signed, or it is over a week old).
 */
export async function context({ request, req }) {
  const header = req?.headers?.cookie ?? request?.headers?.get?.('cookie') ?? '';
  // Over https, only __Host-session: a cookie of that name can't be set by another subdomain, or
  // over plain http. (Over http, the local app, the plain name.)
  const secure = request ? https(request) : (req?.headers?.['x-forwarded-proto'] === 'https' || Boolean(req?.socket?.encrypted));
  const named = secure ? '__Host-session' : 'session';
  const value = new RegExp(\`(?:^|;\\\\s*)\${named}=([^;]*)\`).exec(header)?.[1] ?? '';
  const [id, at, mac] = value.split('.');
  if (!id || !at || !mac) return { person: null };
  // No secret to check it with (npm start without SESSION_SECRET): nobody, not an error page.
  if (!ready()) return { person: null };
  const want = Buffer.from(sign(\`\${id}.\${at}\`));
  const given = Buffer.from(mac);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return { person: null };
  if (!(Date.now() / 1000 - Number(at) < WEEK)) return { person: null };
  const account = (await accounts()).find((a) => a.id === id);
  return { person: account ? shown(account) : null };
}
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
    <p>You're signed in as {person}.</p>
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
