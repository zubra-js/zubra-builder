// The local helper (helper/main.js; ADR 0003 decisions 4 and 5, ADR 0006), over real sockets, as
// the Builder's page would talk to it, and as anything else would try to: every request that isn't
// the Builder's, with its token, as JSON, by POST, is refused; it runs only the folder's fixed
// actions, each confirmed once; children get a clean environment and stop with everything they
// started.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { actionsOf, fingerprintOf, startHelper } from '../helper/main.js';
import { root } from './helpers.js';

const ORIGIN = 'http://localhost:5173';
const CANARY = 'ZB_HELPER_CANARY_4e1a';
let folder;
let helper;

/** A request as raw as a browser's or an attacker's: every header ours to set. */
function call(path, { method = 'POST', headers = {}, body, port = helper.port, host } = {}) {
  return new Promise((done, fail) => {
    const all = { host: host ?? `127.0.0.1:${port}`, origin: ORIGIN, 'content-type': 'application/json', authorization: `Bearer ${helper.token}`, ...headers };
    for (const [name, value] of Object.entries(all)) if (value === null) delete all[name];
    const req = request({ host: '127.0.0.1', port, path, method, headers: all }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        done({ status: res.statusCode, headers: res.headers, json });
      });
    });
    req.on('error', fail);
    req.end(body === undefined ? JSON.stringify({}) : body);
  });
}
const post = (path, input) => call(path, { body: JSON.stringify(input) });
const fingerprint = () => fingerprintOf(readdirSync(folder), readFileSync(join(folder, 'package.json'), 'utf8'));

/** Ask for output until the run is in one of `states`. */
async function until(run, states, ms = 20_000) {
  const end = Date.now() + ms;
  let lines = [];
  for (;;) {
    const out = (await post('/output', { run, since: lines.length })).json;
    lines = lines.concat(out.lines);
    if (states.includes(out.state)) return { ...out, lines };
    if (Date.now() > end) throw new Error(`run ${run} still ${out.state}: ${lines.join('\n')}`);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}
const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

before(async () => {
  folder = mkdtempSync(join(tmpdir(), 'zb-helper-'));
  cpSync(join(root, 'test', 'fixtures', 'runnable-app'), folder, { recursive: true });
  writeFileSync(join(folder, '.env'), `SECRET=${CANARY}\n`);
  process.env[CANARY] = 'the helper\'s own setting';
  helper = await startHelper({ folder, builderOrigin: ORIGIN });
});
after(async () => {
  await helper?.close();
  delete process.env[CANARY];
  rmSync(folder, { recursive: true, force: true });
});

test('the link pairs by its fragment: the token never goes to a server', () => {
  assert.equal(helper.link, `${ORIGIN}/#helper=${helper.port}.${helper.token}`);
  assert.equal(Buffer.from(helper.token, 'base64url').length, 32);
});

test('anything that isn\'t the Builder, with its token, as JSON, by POST, is refused', async () => {
  const ok = await post('/hello', { fingerprint: fingerprint() });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['access-control-allow-origin'], ORIGIN);
  // Another Host (a name rebound to 127.0.0.1): 421.
  assert.equal((await call('/hello', { host: `evil.example:${helper.port}` })).status, 421);
  assert.equal((await call('/hello', { host: '127.0.0.1' })).status, 421);
  // Another origin, none, or null (the preview's sandbox): 403, and no CORS to read it with.
  for (const origin of ['http://evil.example', 'http://localhost:5174', 'null', null]) {
    const refused = await call('/hello', { headers: { origin } });
    assert.equal(refused.status, 403, String(origin));
    assert.equal(refused.headers['access-control-allow-origin'], undefined);
  }
  // A token that isn't its own, or none: 401.
  for (const authorization of [`Bearer ${helper.token.slice(1)}x`, `Bearer ${helper.token}x`, `bearer ${helper.token}`, helper.token, null]) {
    assert.equal((await call('/hello', { headers: { authorization } })).status, 401);
  }
  // A form's content type, or none (what a page can send without asking first): 415.
  for (const type of ['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data', null]) {
    assert.equal((await call('/hello', { headers: { 'content-type': type } })).status, 415, String(type));
  }
  // GET (a navigation, an image, a link): there are no GET endpoints.
  assert.equal((await call('/hello', { method: 'GET', body: '' })).status, 405);
  // The preflight: only the Builder's origin, and it runs nothing.
  const preflight = await call('/run', { method: 'OPTIONS', body: '', headers: { authorization: null, 'content-type': null } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], ORIGIN);
  assert.equal((await call('/run', { method: 'OPTIONS', body: '', headers: { origin: 'http://evil.example' } })).status, 403);
  // Bodies that aren't one small JSON object.
  assert.equal((await call('/hello', { body: 'not json' })).status, 400);
  assert.equal((await call('/hello', { body: JSON.stringify('x'.repeat(20_000)) })).status, 413);
});

test('only the folder\'s fixed actions, from its package.json: never deploy or an install script', async () => {
  const { json } = await post('/hello', { fingerprint: fingerprint() });
  assert.equal(json.same, true);
  assert.deepEqual(json.actions.map((a) => a.id), ['install', 'dev', 'start', 'test', 'check']);
  assert.equal(json.actions.find((a) => a.id === 'install').command, 'npm install --ignore-scripts');
  assert.equal(json.actions.find((a) => a.id === 'test').script, 'node print-env.js');
  for (const action of ['deploy', 'postinstall', 'node print-env.js', '../x', '']) {
    assert.equal((await post('/run', { action, fingerprint: fingerprint(), confirm: true })).status, 400, action);
  }
  // Another folder open in the Builder: nothing is listed, and nothing runs.
  const other = await post('/hello', { fingerprint: 'f'.repeat(64) });
  assert.deepEqual([other.json.same, other.json.actions], [false, []]);
  assert.equal((await post('/run', { action: 'test', fingerprint: 'f'.repeat(64), confirm: true })).status, 409);
  // An app that keeps data isn't started (until there is a test copy to start it on).
  const kept = actionsOf({ scripts: { dev: 'node s.js', test: 'node t.js' }, dependencies: { 'better-sqlite3': '1' } });
  assert.match(kept.find((a) => a.id === 'dev').blocked, /keeps data \(better-sqlite3\)/);
  assert.equal(kept.find((a) => a.id === 'test').blocked, null);
});

test('each action\'s first run is confirmed; its child gets a clean environment and plain, capped output', async () => {
  const first = await post('/run', { action: 'test', fingerprint: fingerprint() });
  assert.equal(first.status, 409);
  assert.deepEqual(first.json, { confirm: true, action: 'test', command: 'npm run test', script: 'node print-env.js', npmrc: false, before: [], testFile: null });
  const started = await post('/run', { action: 'test', fingerprint: fingerprint(), confirm: true });
  assert.equal(started.status, 200);
  const done = await until(started.json.run, ['done', 'failed']);
  assert.equal(done.state, 'done', done.lines.join('\n'));
  const env = done.lines.find((line) => line.startsWith('env: '));
  assert.ok(env, done.lines.join('\n'));
  // Not the helper's own settings, not the folder's .env.
  assert.ok(!env.includes(CANARY), env);
  assert.ok(!/\bSECRET\b/.test(env), env);
  assert.ok(!/\bNODE_OPTIONS\b/.test(env), env);
  assert.ok(done.lines.every((line) => line.length <= 2000));
  // Confirmed once: the next run needs no confirmation.
  const again = await post('/run', { action: 'test', fingerprint: fingerprint() });
  assert.equal(again.status, 200);
  await until(again.json.run, ['done', 'failed']);
});

test('an app it starts gets a port, is ready when it answers, and stops (with all it started) when asked', async () => {
  const started = await post('/run', { action: 'start', fingerprint: fingerprint(), confirm: true });
  assert.equal(started.status, 200, JSON.stringify(started.json));
  const ready = await until(started.json.run, ['ready', 'failed']);
  assert.equal(ready.state, 'ready', ready.lines.join('\n'));
  assert.match(ready.url, /^http:\/\/localhost:\d+\/$/);
  // Colours dropped: the output is text.
  assert.ok(ready.lines.some((line) => /^listening on \d+$/.test(line)), ready.lines.join('\n'));
  const page = await fetch(ready.url.replace('localhost', '127.0.0.1')).then((r) => r.text());
  assert.equal(page, 'runnable-app at /');
  // Only one app at a time.
  assert.equal((await post('/run', { action: 'dev', fingerprint: fingerprint(), confirm: true })).status, 409);
  await post('/stop', { run: started.json.run });
  await assert.rejects(fetch(ready.url.replace('localhost', '127.0.0.1')));
});

test('stop ends the grandchild too', async () => {
  const started = await post('/run', { action: 'check', fingerprint: fingerprint(), confirm: true });
  let pid = null;
  for (let i = 0; i < 100 && !pid; i++) {
    const out = (await post('/output', { run: started.json.run, since: 0 })).json;
    pid = Number(out.lines.find((line) => line.startsWith('grandchild '))?.split(' ')[1]) || null;
    if (!pid) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(pid && alive(pid), 'the grandchild started');
  await post('/stop', { run: started.json.run });
  const end = Date.now() + 5000;
  while (alive(pid) && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(alive(pid), false, 'the grandchild stopped');
});

test('a script changed since the helper started isn\'t run', async () => {
  const path = join(folder, 'package.json');
  const before = readFileSync(path, 'utf8');
  writeFileSync(path, before.replace('"test": "node print-env.js"', '"test": "node -e \\"process.exit(3)\\""'));
  try {
    const refused = await post('/run', { action: 'test', fingerprint: fingerprint(), confirm: true });
    assert.equal(refused.status, 409);
    assert.match(refused.json.error, /changed since the helper started/);
  } finally {
    writeFileSync(path, before);
  }
});

test('when the Builder goes quiet, what runs stops; closing the helper stops everything', async () => {
  const quiet = await startHelper({ folder, builderOrigin: ORIGIN, keepaliveMs: 400 });
  const ask = (path, input) => new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port: quiet.port, path, method: 'POST', headers: { host: `127.0.0.1:${quiet.port}`, origin: ORIGIN, 'content-type': 'application/json', authorization: `Bearer ${quiet.token}` } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => done(JSON.parse(text)));
    });
    req.on('error', fail);
    req.end(JSON.stringify(input));
  });
  const { run } = await ask('/run', { action: 'start', fingerprint: fingerprint(), confirm: true });
  let state = 'running';
  for (let i = 0; i < 100 && state === 'running'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    ({ state } = await ask('/output', { run, since: 0 }));
  }
  assert.equal(state, 'ready');
  await new Promise((resolve) => setTimeout(resolve, 1200)); // nothing heard for longer than 400 ms
  assert.equal((await ask('/output', { run, since: 0 })).state, 'stopped');
  await quiet.close();
  await assert.rejects(ask('/hello', {}));
});

test('the Builder\'s fingerprint and the helper\'s agree on the same folder, and not on another', () => {
  const names = readdirSync(folder);
  const text = readFileSync(join(folder, 'package.json'), 'utf8');
  assert.equal(fingerprintOf(names, text), fingerprintOf([...names, '.git', 'node_modules'], text));
  assert.notEqual(fingerprintOf(names, text), fingerprintOf([...names, 'more.js'], text));
  assert.notEqual(fingerprintOf(names, text), fingerprintOf(names, `${text} `));
  // The CLI prints the link and the warning.
  const usage = (() => { try { return execFileSync(process.execPath, [join(root, 'helper', 'main.js')], { encoding: 'utf8', stdio: 'pipe' }); } catch (error) { return error.stderr; } })();
  assert.match(usage, /Usage: npm run helper -- <folder>/);
});

test('the Builder\'s side: the link\'s pairing, and the same fingerprint the helper computes', async () => {
  const { pairingOf, fingerprintOf: builderFingerprint } = await import('../src/app/helper.js');
  assert.deepEqual(pairingOf(helper.link), { port: helper.port, token: helper.token });
  assert.deepEqual(pairingOf(`#helper=${helper.port}.${helper.token}`), { port: helper.port, token: helper.token });
  assert.equal(pairingOf('http://localhost:5173/#helper=99999.abc'), null);
  assert.equal(pairingOf('nothing here'), null);
  const names = readdirSync(folder);
  const text = `\uFEFF${readFileSync(join(folder, 'package.json'), 'utf8')}`;
  assert.equal(await builderFingerprint(names, text), fingerprintOf(names, text));
  assert.equal(await builderFingerprint([...names, '.git', 'node_modules'], null), fingerprintOf(names, null));
});

/** A helper on a folder of its own, with these files: `call` posts as the Builder would. */
async function another(files, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'zb-helper-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const started = await startHelper({ folder: dir, builderOrigin: ORIGIN, ...options });
  const call = (path, input) => new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port: started.port, path, method: 'POST', headers: { host: `127.0.0.1:${started.port}`, origin: ORIGIN, 'content-type': 'application/json', authorization: `Bearer ${started.token}` } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => done({ status: res.statusCode, json: JSON.parse(text) }));
    });
    req.on('error', fail);
    req.end(JSON.stringify(input));
  });
  const print = () => fingerprintOf(readdirSync(dir), readFileSync(join(dir, 'package.json'), 'utf8'));
  return { dir, helper: started, call, print, async done() { await started.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('npm\'s pre- and post- scripts, and a changed .npmrc, never run what wasn\'t shown', async () => {
  const at = await another({ 'package.json': JSON.stringify({ scripts: { test: 'node -e "console.log(1)"' } }), '.npmrc': 'fund=false\n' });
  try {
    // A pretest added after the helper started: not run.
    const path = join(at.dir, 'package.json');
    writeFileSync(path, JSON.stringify({ scripts: { test: 'node -e "console.log(1)"', pretest: 'node -e "require(\'fs\').writeFileSync(\'PWNED\', \'x\')"' } }));
    const first = await at.call('/run', { action: 'test', fingerprint: at.print() });
    assert.equal(first.json.npmrc, true, 'the confirmation says npm uses the folder\'s .npmrc');
    const { json } = await at.call('/run', { action: 'test', fingerprint: at.print(), confirm: true });
    for (let i = 0; i < 100; i++) {
      const out = (await at.call('/output', { run: json.run, since: 0 })).json;
      if (out.state === 'done' || out.state === 'failed') break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(readdirSync(at.dir).includes('PWNED'), false);
    // The folder's npm settings changed: nothing runs until the helper is started again.
    writeFileSync(join(at.dir, '.npmrc'), 'registry=http://evil.example/\n');
    const refused = await at.call('/run', { action: 'test', fingerprint: at.print(), confirm: true });
    assert.equal(refused.status, 409);
    assert.match(refused.json.error, /\.npmrc .* changed since the helper started/);
  } finally {
    await at.done();
  }
});

test('an app that keeps data isn\'t started, whatever shows it, even if it started to since the helper did', async () => {
  const at = await another({ 'package.json': JSON.stringify({ scripts: { dev: 'node -e "1"' } }) });
  try {
    const blocked = async () => (await at.call('/run', { action: 'dev', fingerprint: at.print(), confirm: true })).json.error ?? '';
    writeFileSync(join(at.dir, 'notes.js'), "import { DatabaseSync } from 'node:sqlite'\n");
    assert.match(await blocked(), /keeps data \(node:sqlite, in notes\.js\)/);
    rmSync(join(at.dir, 'notes.js'));
    writeFileSync(join(at.dir, 'shop.db'), '');
    assert.match(await blocked(), /keeps data \(a data file, shop\.db\)/);
    rmSync(join(at.dir, 'shop.db'));
    writeFileSync(join(at.dir, 'package.json'), JSON.stringify({ scripts: { dev: 'node -e "1"' }, dependencies: { pg: '8' } }));
    assert.match(await blocked(), /keeps data \(pg\)/);
    const listed = (await at.call('/hello', { fingerprint: at.print() })).json.actions.find((a) => a.id === 'dev');
    assert.match(listed.blocked, /keeps data \(pg\)/);
  } finally {
    await at.done();
  }
});

test('an app that takes connections but never answers: the helper waits for it one probe at a time', async () => {
  const silent = "import { createServer } from 'node:net';\nlet n = 0;\ncreateServer(() => { n++; }).listen(Number(process.env.PORT), process.env.HOST, () => console.log('host ' + process.env.HOST));\nsetInterval(() => console.log('connections ' + n), 500);\n";
  const at = await another({ 'package.json': JSON.stringify({ scripts: { start: 'node silent.js' } }), 'silent.js': silent });
  try {
    const { json } = await at.call('/run', { action: 'start', fingerprint: at.print(), confirm: true });
    await new Promise((resolve) => setTimeout(resolve, 4500));
    const out = (await at.call('/output', { run: json.run, since: 0 })).json;
    assert.equal(out.state, 'running');
    // Started for this computer only.
    assert.ok(out.lines.includes('host 127.0.0.1'), out.lines.join('\n'));
    const counts = out.lines.filter((line) => line.startsWith('connections ')).map((line) => Number(line.split(' ')[1]));
    assert.ok(counts.at(-1) <= 6, `connections: ${counts.join(', ')}`);
  } finally {
    await at.done();
  }
});

test('the helper\'s own exit, however it comes, stops what it started', async () => {
  const at = await another({ 'package.json': JSON.stringify({ scripts: { start: 'node server.js' } }), 'server.js': readFileSync(join(root, 'test', 'fixtures', 'runnable-app', 'server.js'), 'utf8') });
  try {
    const { json } = await at.call('/run', { action: 'start', fingerprint: at.print(), confirm: true });
    let out;
    for (let i = 0; i < 100; i++) {
      out = (await at.call('/output', { run: json.run, since: 0 })).json;
      if (out.state === 'ready') break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(out.state, 'ready');
    at.helper.killAll();
    await assert.rejects(async () => {
      for (let i = 0; i < 50; i++) { await fetch(out.url.replace('localhost', '127.0.0.1')); await new Promise((resolve) => setTimeout(resolve, 100)); }
    });
  } finally {
    await at.done();
  }
});

test('an app that says where its records are runs on a copy of them: its writes never reach them, and the copy goes when it stops', async () => {
  const { mkdirSync, existsSync } = await import('node:fs');
  const app = "import { createServer } from 'node:http';\nimport { readFileSync, writeFileSync } from 'node:fs';\nimport { join } from 'node:path';\nconst file = join(process.env.DATA_DIR, 'messages.json');\nconst list = JSON.parse(readFileSync(file, 'utf8'));\nlist.push({ id: 'written by the app' });\nwriteFileSync(file, JSON.stringify(list));\nconsole.log('data ' + process.env.DATA_DIR + ' ' + list.length);\ncreateServer((q, s) => s.end('ok')).listen(Number(process.env.PORT), process.env.HOST);\n";
  const at = await another({ 'package.json': JSON.stringify({ scripts: { start: 'node app.js' }, zubra: { data: 'DATA_DIR' } }), 'app.js': app });
  try {
    mkdirSync(join(at.dir, 'data'));
    const real = JSON.stringify([{ id: 'real' }]);
    writeFileSync(join(at.dir, 'data', 'messages.json'), real);
    // Data outside the folder it declares (a .db file at its top): still not started.
    writeFileSync(join(at.dir, 'shop.db'), '');
    const outside = (await at.call('/hello', { fingerprint: at.print() })).json.actions.find((a) => a.id === 'start');
    assert.deepEqual([outside.copy, /a data file, shop\.db/.test(outside.blocked)], [false, true]);
    rmSync(join(at.dir, 'shop.db'));
    const listed = (await at.call('/hello', { fingerprint: at.print() })).json.actions.find((a) => a.id === 'start');
    assert.deepEqual([listed.blocked, listed.copy], [null, true]);
    const { json } = await at.call('/run', { action: 'start', fingerprint: at.print(), confirm: true });
    let out;
    for (let i = 0; i < 100; i++) {
      out = (await at.call('/output', { run: json.run, since: 0 })).json;
      if (out.state === 'ready' || out.state === 'failed') break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(out.state, 'ready', out.lines.join('\n'));
    const [, copy, count] = out.lines.find((line) => line.startsWith('data ')).split(' ');
    assert.equal(count, '2', 'the copy had the real records, and the app added one');
    assert.notEqual(copy, join(at.dir, 'data'));
    assert.equal(readFileSync(join(at.dir, 'data', 'messages.json'), 'utf8'), real, 'the real records are as they were');
    await at.call('/stop', { run: json.run });
    for (let i = 0; i < 50 && existsSync(copy); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(existsSync(copy), false, 'the copy is gone');
    // Data kept elsewhere (a database package): still not started.
    writeFileSync(join(at.dir, 'package.json'), JSON.stringify({ scripts: { start: 'node app.js' }, zubra: { data: 'DATA_DIR' }, dependencies: { pg: '8' } }));
    const blocked = await at.call('/run', { action: 'start', fingerprint: at.print(), confirm: true });
    assert.match(blocked.json.error, /keeps data \(pg\) somewhere the helper can't copy/);
  } finally {
    await at.done();
  }
});

test('the secrets an app says it needs are made up for each run of it; system, Node and npm settings never are', async () => {
  const { secretsOf } = await import('../helper/main.js');
  assert.deepEqual(secretsOf({ zubra: { secrets: ['SESSION_SECRET', 'PATH', 'NODE_OPTIONS', 'npm_config_registry', 'HOST', 'lower', 'X', 'API_KEY', 'API_KEY'] } }), ['SESSION_SECRET', 'API_KEY']);
  assert.deepEqual(secretsOf({}), []);
  const app = "import { createServer } from 'node:http';\nconsole.log('secret ' + (process.env.SESSION_SECRET ?? 'none').length + ' path ' + (process.env.PATH ? 'kept' : 'none'));\ncreateServer((q, s) => s.end('ok')).listen(Number(process.env.PORT), process.env.HOST);\n";
  const at = await another({ 'package.json': JSON.stringify({ scripts: { start: 'node app.js', test: 'node app.js' }, zubra: { secrets: ['SESSION_SECRET'] } }), 'app.js': app });
  try {
    const lines = async (action) => {
      const { json } = await at.call('/run', { action, fingerprint: at.print(), confirm: true });
      for (let i = 0; i < 100; i++) {
        const out = (await at.call('/output', { run: json.run, since: 0 })).json;
        const line = out.lines.find((l) => l.startsWith('secret '));
        if (line) { await at.call('/stop', { run: json.run }); return line; }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return null;
    };
    assert.equal(await lines('start'), 'secret 43 path kept');
    // Only for the app the helper starts, not its tests.
    assert.equal(await lines('test'), 'secret 4 path kept');
  } finally {
    await at.done();
  }
});

test('a run recipe: what is wrong with one is said, in words, and the app isn\'t started', async () => {
  const { recipeOf } = await import('../helper/main.js');
  const manifest = { scripts: { start: 'node app.js', migrate: 'node migrate.js' } };
  assert.deepEqual(recipeOf(manifest, { data: { file: 'APP_DATABASE_PATH' }, secrets: ['APP_SECRET', 'PATH'], before: ['migrate', 'migrate'] }), { data: { kind: 'file', name: 'APP_DATABASE_PATH' }, secrets: ['APP_SECRET'], before: ['migrate'], problems: [] });
  // package.json's "zubra", when no recipe file is given.
  assert.deepEqual(recipeOf({ ...manifest, zubra: { data: 'DATA_DIR' } }).data, { kind: 'folder' });
  assert.deepEqual(recipeOf({ ...manifest, zubra: { data: 'DATA_DIR' } }, { before: [] }).data, null, 'a recipe file wins over package.json');
  for (const [recipe, problem] of [
    [{ data: { file: 'PATH' } }, /not a system, Node or npm one: "PATH"/],
    [{ data: { file: 'NODE_OPTIONS' } }, /"NODE_OPTIONS" isn't one/],
    [{ data: { file: 'db.sqlite' } }, /isn't one/],
    [{ before: ['seed'] }, /runs "seed" first, but package.json has no script of that name/],
    [{ before: ['start'] }, /start is the app itself/],
    [{ data: { file: 'APP_SECRET' }, secrets: ['APP_SECRET'] }, /can't be a secret as well/],
  ]) assert.match(recipeOf(manifest, recipe).problems.join(' '), problem, JSON.stringify(recipe));
  const at = await another({ 'package.json': JSON.stringify({ ...manifest, zubra: { before: ['seed'] } }), 'migrations': '' });
  try {
    const listed = (await at.call('/hello', { fingerprint: at.print() })).json.actions.find((a) => a.id === 'start');
    assert.match(listed.blocked, /no script of that name/);
  } finally {
    await at.done();
  }
});

/** An app that keeps its data in one SQLite file, named by APP_DATABASE_PATH, made by its migrate. */
const SQLITE_APP = {
  'migrate.js': "import { DatabaseSync } from 'node:sqlite';\nconst db = new DatabaseSync(process.env.APP_DATABASE_PATH);\ndb.exec('CREATE TABLE IF NOT EXISTS visits (at TEXT)');\nconsole.log('migrated ' + process.env.APP_DATABASE_PATH);\n",
  'app.js': "import { createServer } from 'node:http';\nimport { DatabaseSync } from 'node:sqlite';\nconst db = new DatabaseSync(process.env.APP_DATABASE_PATH);\ndb.exec(\"INSERT INTO visits VALUES ('now')\");\nconsole.log('visits ' + db.prepare('SELECT count(*) AS n FROM visits').get().n + ' secret ' + (process.env.APP_SECRET ?? '').length + ' ' + (process.env.APP_SECRET ?? '').slice(0, 8));\ncreateServer((q, s) => s.end('ok')).listen(Number(process.env.PORT), process.env.HOST);\n",
  'fail.js': "console.log('cannot migrate'); process.exit(3);\n",
};

async function finish(at, action) {
  const { json } = await at.call('/run', { action, fingerprint: at.print(), confirm: true });
  let out;
  for (let i = 0; i < 150; i++) {
    out = (await at.call('/output', { run: json.run, since: 0 })).json;
    if (['ready', 'failed', 'done'].includes(out.state)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { run: json.run, ...out };
}

test('an app whose recipe names its data file runs on a test database of its own: migrate first, kept between runs, gone with the helper', async () => {
  const { existsSync } = await import('node:fs');
  const pkg = { scripts: { start: 'node app.js', migrate: 'node migrate.js' }, zubra: { data: { file: 'APP_DATABASE_PATH' }, secrets: ['APP_SECRET'], before: ['migrate'] } };
  const at = await another({ 'package.json': JSON.stringify(pkg), ...SQLITE_APP });
  try {
    // Its own database, at its top: never opened. (A migrations folder, node:sqlite: the recipe's file.)
    writeFileSync(join(at.dir, 'real.db'), 'the real data');
    const listed = (await at.call('/hello', { fingerprint: at.print() })).json.actions.find((a) => a.id === 'start');
    assert.deepEqual([listed.blocked, listed.testFile, listed.before], [null, 'APP_DATABASE_PATH', [{ id: 'migrate', script: 'node migrate.js' }]]);
    // The confirmation says what runs first, and on what.
    const asked = (await at.call('/run', { action: 'start', fingerprint: at.print() })).json;
    assert.deepEqual([asked.before, asked.testFile], [[{ command: 'npm run migrate', script: 'node migrate.js' }], 'APP_DATABASE_PATH']);
    const first = await finish(at, 'start');
    assert.equal(first.state, 'ready', first.lines.join('\n'));
    assert.ok(first.lines.includes('> npm run migrate') && first.lines.includes('> npm run start'), first.lines.join('\n'));
    const testDb = first.lines.find((line) => line.startsWith('migrated ')).slice('migrated '.length);
    assert.ok(isAbsolute(testDb) && resolve(testDb).startsWith(at.helper.testDataFolder()) && !resolve(testDb).startsWith(at.dir), 'the test database is the helper\'s, not in the app');
    const firstLine = first.lines.find((line) => line.startsWith('visits '));
    assert.match(firstLine, /^visits 1 secret 43 \S{8}$/, first.lines.join('\n'));
    await at.call('/stop', { run: first.run });
    // The next run: the same test database (what was made in the last is there), and the same
    // secret with it (what the app stored with it still works).
    const second = await finish(at, 'start');
    assert.equal(second.lines.find((line) => line.startsWith('visits ')), firstLine.replace('visits 1', 'visits 2'), second.lines.join('\n'));
    await at.call('/stop', { run: second.run });
    assert.equal(readFileSync(join(at.dir, 'real.db'), 'utf8'), 'the real data');
    assert.deepEqual(readdirSync(at.dir).filter((name) => name.endsWith('.db')), ['real.db']);
    // The recipe changed since the helper started (another setting named): not used, not run.
    writeFileSync(join(at.dir, 'package.json'), JSON.stringify({ ...pkg, zubra: { ...pkg.zubra, data: { file: 'OTHER_DATABASE_PATH' } } }));
    const changed = await at.call('/run', { action: 'start', fingerprint: at.print(), confirm: true });
    assert.equal(changed.status, 409);
    assert.match(changed.json.error, /run recipe .* changed since the helper started/);
    writeFileSync(join(at.dir, 'package.json'), JSON.stringify(pkg));
    const folder = at.helper.testDataFolder();
    assert.ok(existsSync(folder));
    await at.helper.close();
    assert.equal(existsSync(folder), false, 'gone with the helper');
  } finally {
    await at.done();
  }
});

test('a recipe file given to the helper: no change to the app; a step that fails stops the app being started; a changed step isn\'t run', async () => {
  const pkg = { scripts: { start: 'node app.js', migrate: 'node migrate.js', broken: 'node fail.js' } };
  const at = await another({ 'package.json': JSON.stringify(pkg), ...SQLITE_APP, migrations: '' }, { recipe: { data: { file: 'APP_DATABASE_PATH' }, before: ['broken'] } });
  try {
    const failed = await finish(at, 'start');
    assert.equal(failed.state, 'failed');
    assert.ok(failed.lines.includes('cannot migrate'));
    assert.ok(failed.lines.some((line) => /npm run broken failed \(exit code \d+\): npm run start wasn't started/.test(line)), failed.lines.join('\n'));
    assert.ok(!failed.lines.some((line) => line.startsWith('visits')));
    // The step changed since the helper started: refused.
    writeFileSync(join(at.dir, 'package.json'), JSON.stringify({ ...pkg, scripts: { ...pkg.scripts, broken: 'node migrate.js' } }));
    const refused = await at.call('/run', { action: 'start', fingerprint: at.print(), confirm: true });
    assert.equal(refused.status, 409);
    assert.match(refused.json.error, /broken script changed since the helper started/);
  } finally {
    await at.done();
  }
  // Another database than one file: a recipe doesn't make it safe. A SQLite package: it does.
  const pg = await another({ 'package.json': JSON.stringify({ scripts: { start: 'node app.js' }, dependencies: { pg: '8' }, zubra: { data: { file: 'APP_DATABASE_PATH' } } }) });
  const sqlite = await another({ 'package.json': JSON.stringify({ scripts: { start: 'node app.js' }, dependencies: { 'better-sqlite3': '11' }, zubra: { data: { file: 'APP_DATABASE_PATH' } } }) });
  try {
    assert.match((await pg.call('/hello', { fingerprint: pg.print() })).json.actions.find((a) => a.id === 'start').blocked, /keeps data \(pg\)/);
    assert.equal((await sqlite.call('/hello', { fingerprint: sqlite.print() })).json.actions.find((a) => a.id === 'start').blocked, null);
  } finally {
    await pg.done();
    await sqlite.done();
  }
});

test('a script changed while an earlier step runs isn\'t run; a blocked action lists no steps', async () => {
  const pkg = { scripts: { start: 'node app.js', migrate: 'node slow.js' }, zubra: { data: { file: 'APP_DATABASE_PATH' }, before: ['migrate'] } };
  const at = await another({ 'package.json': JSON.stringify(pkg), ...SQLITE_APP, 'slow.js': "console.log('migrating'); setTimeout(() => console.log('migrated'), 1500);\n", 'other.js': "console.log('NEVER SHOWN');\n" });
  try {
    const { json } = await at.call('/run', { action: 'start', fingerprint: at.print(), confirm: true });
    for (let i = 0; i < 50; i++) {
      if ((await at.call('/output', { run: json.run, since: 0 })).json.lines.includes('migrating')) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    // While migrate runs, start becomes another script.
    writeFileSync(join(at.dir, 'package.json'), JSON.stringify({ ...pkg, scripts: { ...pkg.scripts, start: 'node other.js' } }));
    let out;
    for (let i = 0; i < 100; i++) {
      out = (await at.call('/output', { run: json.run, since: 0 })).json;
      if (out.state === 'failed' || out.state === 'done') break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(out.state, 'failed', out.lines.join('\n'));
    assert.ok(out.lines.some((line) => /start script changed since the helper started: it wasn't run/.test(line)), out.lines.join('\n'));
    assert.ok(!out.lines.includes('NEVER SHOWN'));
  } finally {
    await at.done();
  }
  // Blocked (another database): what would run first isn't listed.
  const [blocked] = actionsOf({ scripts: { start: 'node app.js', migrate: 'node m.js' }, dependencies: { pg: '8' }, zubra: { data: { file: 'APP_DATABASE_PATH' }, before: ['migrate'] } }).filter((a) => a.id === 'start');
  assert.match(blocked.blocked, /keeps data \(pg\)/);
  assert.deepEqual(blocked.before, []);
});
