#!/usr/bin/env node
// The Builder's local helper (plan/decisions/0003-system-mode.md, decisions 4 and 5; ADR 0006):
// the one thing that can run a project's code. A separate Node process with no dependencies,
// started by the person in a terminal on one folder:
//
//   npm run helper -- <folder>
//
// It listens on 127.0.0.1 only, on a random port, and answers only the Builder's own page: the
// right Host, the Builder's exact Origin, its token (made here, shown once in the terminal), JSON,
// POST. It runs only fixed actions, read from the folder's own package.json and pinned when it
// starts: installing its packages (no install scripts) and its dev, start, test, check, typecheck
// and lint scripts. The browser names an action; it never sends a command. Each action's first run
// is confirmed by the person. Children get a clean environment (never the helper's own secrets,
// never .env), their output is plain text, capped, and they stop with the helper, or when the
// Builder hasn't been heard from for two minutes.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer, request } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The scripts the helper may run, in the order the Builder shows them. */
const SCRIPTS = [
  { id: 'dev', label: 'Run it while you work', serves: true },
  { id: 'start', label: 'Run it as it would run for real', serves: true },
  { id: 'test', label: 'Run its tests' },
  { id: 'check', label: 'Run its checks' },
  { id: 'typecheck', label: 'Check its types' },
  { id: 'lint', label: 'Lint it' },
];
/** Packages that mean the app keeps data: it isn't started until it can be on a test copy. */
const DATABASES = ['better-sqlite3', 'sqlite3', 'sqlite', 'pg', 'postgres', 'mysql', 'mysql2', 'mongodb', 'mongoose', 'redis', 'ioredis', '@prisma/client', 'prisma', 'drizzle-orm', 'knex', 'sequelize', 'typeorm', '@zubra/sync', '@libsql/client', 'kysely'];
/** The system settings a child gets; nothing else of the helper's environment. */
const ENVIRONMENT = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'CommonProgramFiles', 'ComSpec', 'HOMEDRIVE', 'HOMEPATH', 'LANG', 'LC_ALL', 'USER', 'USERNAME', 'LOGNAME', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS'];
const MAX_LINES = 1000;
const MAX_LINE = 2000;
const MAX_BODY = 16 * 1024;

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/**
 * A folder's fingerprint, as the Builder computes it from the folder it has open (src/app/helper.js):
 * its package.json's text and the names at its top (not dot-names, not node_modules). The Builder
 * and the helper must be looking at the same folder.
 */
export function fingerprintOf(names, packageText) {
  const listed = names.filter((name) => !name.startsWith('.') && name !== 'node_modules').sort();
  return sha256(`${packageText ?? ''}\n${listed.join('\n')}`);
}

const folderFingerprint = (folder) => {
  const path = join(folder, 'package.json');
  return fingerprintOf(readdirSync(folder), existsSync(path) ? readFileSync(path, 'utf8') : null);
};

/**
 * Whether a folder keeps data, from what is in it (beside its package.json): a data file at its
 * top, a migrations folder, or code that opens Node's own SQLite. What it found, or null.
 */
export function dataIn(folder) {
  const top = readdirSync(folder);
  const file = top.find((name) => /\.(?:db|sqlite3?|db3)$/i.test(name));
  if (file) return `a data file, ${file}`;
  if (top.some((name) => /^migrations?$/i.test(name) && statSync(join(folder, name)).isDirectory())) return 'a migrations folder';
  let seen = 0;
  const walk = (dir, depth) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.') || name === 'node_modules' || ++seen > 2000) continue;
      const path = join(dir, name);
      const stat = statSync(path);
      if (stat.isDirectory()) { if (depth < 4) { const found = walk(path, depth + 1); if (found) return found; } continue; }
      if (/\.(?:[cm]?js|[cm]?ts|zb)$/.test(name) && stat.size < 1_000_000 && /['"]node:sqlite['"]/.test(readFileSync(path, 'utf8'))) return `node:sqlite, in ${name}`;
    }
    return null;
  };
  return walk(folder, 0);
}

/**
 * What the helper may run in a folder: from its package.json. `keepsData` (dataIn's answer)
 * blocks starting the app, as a database package or a migrate script does.
 */
export function actionsOf(manifest, keepsData = null) {
  if (!manifest) return [];
  const scripts = manifest.scripts && typeof manifest.scripts === 'object' ? manifest.scripts : {};
  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  // An app that says where it keeps its data (`"zubra": { "data": "DATA_DIR" }`, as the Builder's
  // do) runs on a copy of that folder: its data files are no reason to stop it. A database
  // package or a migrate script still is (its data lives elsewhere).
  const copies = manifest.zubra?.data === 'DATA_DIR';
  // What dataIn finds (a .db file at the top, a migrations folder, node:sqlite) is data outside
  // the declared folder: it still stops the app, declared or not.
  const database = DATABASES.find((name) => name in deps) ?? (typeof scripts.migrate === 'string' ? 'a migrate script' : null) ?? keepsData;
  const actions = [{ id: 'install', label: 'Install its packages', command: 'npm install --ignore-scripts', serves: false }];
  for (const { id, label, serves } of SCRIPTS) {
    if (typeof scripts[id] !== 'string') continue;
    const blocked = serves && database ? `It keeps data (${database}) somewhere the helper can't copy: it starts an app only on a test copy of its data.` : null;
    actions.push({ id, label, command: `npm run ${id}`, script: scripts[id], serves: Boolean(serves), blocked, copy: Boolean(serves && copies && !blocked) });
  }
  return actions;
}

/** Settings an app can't ask to be made up: the system's, Node's and npm's, and the helper's own. */
const NOT_SECRETS = new Set([...ENVIRONMENT.map((name) => name.toUpperCase()), 'PORT', 'HOST', 'DATA_DIR', 'NODE_ENV', 'NODE_OPTIONS', 'NODE_PATH', 'NODE_EXTRA_CA_CERTS', 'NODE_TLS_REJECT_UNAUTHORIZED']);

/**
 * The secret settings an app says it needs (`"zubra": { "secrets": ["SESSION_SECRET"] }`), which
 * the helper makes up for each run of the app: upper-case names, not a system, Node or npm setting.
 */
export function secretsOf(manifest) {
  const names = Array.isArray(manifest?.zubra?.secrets) ? manifest.zubra.secrets : [];
  return [...new Set(names.filter((name) => typeof name === 'string' && /^[A-Z][A-Z0-9_]{2,63}$/.test(name) && !NOT_SECRETS.has(name) && !/^(?:NODE|NPM|npm)_/i.test(name)))];
}

/** npm's own script, run with this Node: no shell, nothing on PATH that could stand in for it. */
function npmCli() {
  const candidates = [
    process.env.npm_execpath,
    join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].filter(Boolean);
  return candidates.find((path) => /npm-cli\.js$/.test(path) && existsSync(path)) ?? null;
}

/** A free port on 127.0.0.1, for an app the helper starts. */
const freePort = () => new Promise((done, fail) => {
  const probe = createNetServer();
  probe.once('error', fail);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => done(port));
  });
});

/** Output as plain text: terminal colours and controls dropped. */
// eslint-disable-next-line no-control-regex
const plain = (text) => text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');

/**
 * Start the helper on `folder`. `builderOrigin` is the Builder's page (only it is answered).
 * Returns `{ port, token, link, close }`; `link` is the Builder's address with the pairing in its
 * fragment (never sent to a server).
 */
export async function startHelper({ folder, builderOrigin = 'http://localhost:5173', port: wanted = 0, keepaliveMs = 120_000, log = () => {} }) {
  const root = resolve(folder);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`no folder at ${root}`);
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(`Bearer ${token}`).digest();
  // The scripts as they are now: a changed one isn't run until the helper is started again.
  const manifestText = existsSync(join(root, 'package.json')) ? readFileSync(join(root, 'package.json'), 'utf8') : null;
  let manifest = null;
  try { manifest = manifestText ? JSON.parse(manifestText) : null; } catch { manifest = null; }
  const pinned = actionsOf(manifest);
  // The folder's npm settings, as they are now: npm reads them for every action.
  const npmrcAt = join(root, '.npmrc');
  const npmrc = existsSync(npmrcAt) ? readFileSync(npmrcAt, 'utf8') : null;
  /** The actions as pinned, each blocked as the folder is now (it may keep data since). */
  const current = () => {
    let now = null;
    try { now = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); } catch { now = null; }
    const fresh = actionsOf(now ?? manifest, dataIn(root));
    // The scripts as pinned; whether one is blocked, or runs on a copy, as the folder is now.
    return pinned.map((action) => {
      const now = fresh.find((a) => a.id === action.id);
      const blocked = now?.blocked ?? null;
      return { ...action, blocked, copy: Boolean(now?.copy && !blocked) };
    });
  };
  const confirmed = new Set();
  const runs = new Map();
  let nextRun = 1;
  let lastHeard = Date.now();

  const server = createServer((req, res) => handle(req, res).catch((error) => {
    log(`helper: ${error.message}`);
    if (!res.headersSent) answer(res, 500, { error: 'the helper failed' });
  }));
  await new Promise((done, fail) => { server.once('error', fail); server.listen(wanted, '127.0.0.1', done); });
  const port = server.address().port;

  function answer(res, status, body, headers = {}) {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  }

  async function handle(req, res) {
    // The Host is this helper's (a page elsewhere, rebinding a name to 127.0.0.1, has another).
    if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) return answer(res, 421, { error: 'not this helper' });
    // Only the Builder's page: a missing, null or other origin is refused, with no CORS headers.
    if (req.headers.origin !== builderOrigin) return answer(res, 403, { error: 'not the Builder' });
    const cors = { 'access-control-allow-origin': builderOrigin, vary: 'Origin' };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '600' });
      return res.end();
    }
    if (req.method !== 'POST') return answer(res, 405, { error: 'POST only' }, cors);
    if (!/^application\/json(?:;|$)/.test(req.headers['content-type'] ?? '')) return answer(res, 415, { error: 'JSON only' }, cors);
    const given = createHash('sha256').update(String(req.headers.authorization ?? '')).digest();
    if (!timingSafeEqual(given, tokenHash)) return answer(res, 401, { error: 'not paired' }, cors);
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > MAX_BODY) return answer(res, 413, { error: 'too long' }, cors);
    }
    let input;
    try { input = JSON.parse(body || '{}'); } catch { return answer(res, 400, { error: 'not JSON' }, cors); }
    if (!input || typeof input !== 'object') return answer(res, 400, { error: 'not an object' }, cors);
    lastHeard = Date.now();
    const route = new URL(req.url, 'http://helper').pathname;
    if (route === '/hello') return answer(res, 200, hello(input), cors);
    if (route === '/run') {
      const result = await run(input);
      return answer(res, result.status ?? 200, result.body, cors);
    }
    if (route === '/output') {
      const found = runs.get(input.run);
      if (!found) return answer(res, 400, { error: 'no such run' }, cors);
      const since = Number.isInteger(input.since) && input.since >= 0 ? input.since : 0;
      const first = found.total - found.lines.length;
      return answer(res, 200, { lines: found.lines.slice(Math.max(0, since - first)), next: found.total, state: found.state, code: found.code, url: found.url }, cors);
    }
    if (route === '/stop') {
      const found = runs.get(input.run);
      if (!found) return answer(res, 400, { error: 'no such run' }, cors);
      await stop(found);
      return answer(res, 200, { state: found.state }, cors);
    }
    return answer(res, 404, { error: 'no such endpoint' }, cors);
  }

  function hello({ fingerprint }) {
    const same = typeof fingerprint === 'string' && fingerprint === folderFingerprint(root);
    return {
      folder: basename(root),
      same,
      actions: same ? current().map(({ id, label, command, script, serves, blocked, copy }) => ({ id, label, command, script: script ?? null, serves, blocked, copy: Boolean(copy), confirmed: confirmed.has(id) })) : [],
      runs: same ? [...runs.values()].map(({ id, action, state, url }) => ({ id, action, state, url })) : [],
    };
  }

  async function run({ action, fingerprint, confirm }) {
    if (typeof fingerprint !== 'string' || fingerprint !== folderFingerprint(root)) return { status: 409, body: { error: 'The folder open in the Builder isn\'t the folder the helper was started on.' } };
    const chosen = current().find((a) => a.id === action);
    if (!chosen) return { status: 400, body: { error: 'not an action the helper runs' } };
    if (chosen.blocked) return { status: 409, body: { error: chosen.blocked } };
    if ((existsSync(npmrcAt) ? readFileSync(npmrcAt, 'utf8') : null) !== npmrc) return { status: 409, body: { error: 'The folder\'s .npmrc (npm\'s settings) changed since the helper started: start the helper again.' } };
    // The script as it was when the helper started: changed since, it isn't run.
    if (chosen.script !== undefined) {
      let now = null;
      try { now = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts?.[chosen.id]; } catch { now = null; }
      if (now !== chosen.script) return { status: 409, body: { error: `package.json's ${chosen.id} script changed since the helper started: start the helper again to run the new one.` } };
    }
    if (!confirmed.has(chosen.id)) {
      if (confirm !== true) return { status: 409, body: { confirm: true, action: chosen.id, command: chosen.command, script: chosen.script ?? null, npmrc: npmrc !== null } };
      confirmed.add(chosen.id);
    }
    for (const other of runs.values()) {
      if (other.state !== 'running' && other.state !== 'ready') continue;
      if (other.action === chosen.id || (chosen.serves && pinned.find((a) => a.id === other.action)?.serves)) return { status: 409, body: { error: `${other.action} is running: stop it first.`, run: other.id } };
    }
    const cli = npmCli();
    if (!cli) return { status: 500, body: { error: 'npm wasn\'t found beside this Node' } };
    const env = Object.fromEntries(ENVIRONMENT.filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]));
    Object.assign(env, { NO_UPDATE_NOTIFIER: '1', npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false', FORCE_COLOR: '0', NO_COLOR: '1' });
    let appPort = null;
    if (chosen.serves) {
      appPort = await freePort();
      env.PORT = String(appPort);
      // This computer only: an app that reads HOST (the Builder's do) doesn't answer the network.
      env.HOST = '127.0.0.1';
    }
    // The test copy: the app's data folder copied for this run, its own data never touched; the
    // copy is thrown away when the run ends.
    // The secrets the app says it needs: made up for this run (a signed-in session lasts until it
    // stops). Never one of the person's own: those are where they set them, never read here.
    if (chosen.serves) {
      let now = null;
      try { now = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); } catch { now = null; }
      for (const name of secretsOf(now)) env[name] = randomBytes(32).toString('base64url');
    }
    let scratch = null;
    if (chosen.copy) {
      scratch = mkdtempSync(join(tmpdir(), 'zb-data-'));
      const data = join(root, 'data');
      try {
        // The files themselves, never links (a link in data/ would point the copy back at real data).
        if (existsSync(data)) cpSync(data, scratch, { recursive: true, dereference: true });
      } catch (error) {
        rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        return { status: 500, body: { error: `The helper couldn't copy data/ to run it on (${error.code ?? error.message}): nothing was started.` } };
      }
      env.DATA_DIR = scratch;
    }
    // --ignore-scripts: npm runs the named script only, not a pre- or post- script beside it (code
    // that was never shown or confirmed); for install, no package's install script.
    const args = chosen.id === 'install' ? [cli, 'install', '--ignore-scripts'] : [cli, 'run', chosen.id, '--ignore-scripts'];
    const child = spawn(process.execPath, args, { cwd: root, env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    const record = { id: `r${nextRun++}`, action: chosen.id, child, state: 'running', code: null, lines: [], total: 0, partial: '', url: null, scratch };
    runs.set(record.id, record);
    // Finished runs kept: the last twenty.
    const finished = [...runs.values()].filter((r) => r.state !== 'running' && r.state !== 'ready');
    for (const old of finished.slice(0, Math.max(0, finished.length - 20))) runs.delete(old.id);
    const take = (chunk) => {
      const text = record.partial + plain(chunk.toString('utf8'));
      const parts = text.split(/\r?\n/);
      record.partial = parts.pop().slice(0, MAX_LINE);
      for (const line of parts) {
        record.lines.push(line.slice(0, MAX_LINE));
        record.total++;
        if (record.lines.length > MAX_LINES) record.lines.shift();
      }
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (error) => { take(Buffer.from(`\n${error.message}\n`)); record.state = 'failed'; throwAway(record); });
    child.on('exit', (code) => {
      // npm is done: nothing it left behind in its group keeps running (POSIX; Windows: stop's taskkill).
      if (process.platform !== 'win32') { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* none left */ } }
      if (record.partial) take(Buffer.from('\n'));
      record.code = code;
      if (record.state !== 'stopped') record.state = code === 0 ? 'done' : 'failed';
      throwAway(record);
    });
    // An app the helper started: ready when it answers on its port.
    if (appPort) waitForApp(record, appPort);
    log(`helper: ${chosen.command} (${record.id})`);
    return { body: { run: record.id } };
  }

  function waitForApp(record, appPort) {
    const until = Date.now() + 60_000;
    const poke = () => {
      if (record.state !== 'running' || Date.now() > until) return;
      const probe = request({ host: '127.0.0.1', port: appPort, path: '/', method: 'HEAD', timeout: 1000 }, (res) => {
        res.resume();
        if (record.state === 'running') {
          record.state = 'ready';
          record.url = `http://localhost:${appPort}/`;
        }
      });
      // One retry per probe: a timeout destroys the probe, which then errors (one path, not two).
      let retried = false;
      probe.on('error', () => { if (!retried) { retried = true; setTimeout(poke, 300); } });
      probe.on('timeout', () => probe.destroy());
      probe.end();
    };
    poke();
  }

  /** Stop a run and everything it started (npm, its shell, the app). */
  function stop(record) {
    if (record.state !== 'running' && record.state !== 'ready') return Promise.resolve();
    record.state = 'stopped';
    const { pid } = record.child;
    return new Promise((done) => {
      if (record.child.exitCode !== null || pid === undefined) return done();
      const finished = setTimeout(done, 5000);
      record.child.once('exit', () => { clearTimeout(finished); done(); });
      if (process.platform === 'win32') execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
      else {
        try { process.kill(-pid, 'SIGTERM'); } catch { /* already gone */ }
        setTimeout(() => { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }, 2000).unref();
      }
    });
  }

  /** A run's test copy of the data, gone (a file the app still had open is tried again). */
  function throwAway(record) {
    if (!record.scratch) return;
    try { rmSync(record.scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); record.scratch = null; } catch { /* left in the temp folder */ }
  }

  // Not heard from the Builder for a while (its tab closed): what runs stops.
  const watch = setInterval(() => {
    if (Date.now() - lastHeard < keepaliveMs) return;
    for (const record of runs.values()) if (record.state === 'running' || record.state === 'ready') { log(`helper: the Builder went quiet, so ${record.action} was stopped`); stop(record); }
  }, Math.min(10_000, keepaliveMs / 4));
  watch.unref();

  const link = `${builderOrigin}/#helper=${port}.${token}`;
  return {
    port,
    token,
    link,
    /** Stop every run's tree now, synchronously: for the helper's own exit, however it comes. */
    killAll() {
      for (const record of runs.values()) {
        if (record.state !== 'running' && record.state !== 'ready') continue;
        record.state = 'stopped';
        const { pid } = record.child;
        if (pid === undefined) continue;
        try {
          if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          else process.kill(-pid, 'SIGKILL');
        } catch { /* already gone */ }
        throwAway(record);
      }
    },
    async close() {
      clearInterval(watch);
      await Promise.all([...runs.values()].map(stop));
      await new Promise((done) => server.close(done));
    },
  };
}

// From a terminal: npm run helper -- <folder> [--builder http://localhost:5173]
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--builder');
  const builderOrigin = at >= 0 ? args[at + 1] : 'http://localhost:5173';
  const folder = args.find((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--builder');
  if (!folder) {
    console.error('Usage: npm run helper -- <folder> [--builder http://localhost:5173]');
    process.exit(2);
  }
  const helper = await startHelper({ folder, builderOrigin, log: (line) => console.log(line) });
  console.log([
    '',
    `The Builder's helper is running for ${resolve(folder)}`,
    '',
    'It runs this folder\'s own code when you ask it to, in the Builder: installing its packages, and',
    'its dev, start, test, check, typecheck and lint scripts. Only start it on a folder you trust.',
    '',
    'To connect the Builder, open this link (or paste it into the Builder\'s Run view):',
    '',
    `  ${helper.link}`,
    '',
    'Anyone with that link can run those scripts while the helper runs. Ctrl+C stops it, and everything it started.',
    '',
  ].join('\n'));
  const quit = async () => { await helper.close(); process.exit(0); };
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  // The terminal closed (SIGHUP; on Windows too, when its console window closes), or any other
  // exit, an error included: what the helper started stops with it.
  process.on('SIGHUP', () => { helper.killAll(); process.exit(0); });
  process.on('exit', () => helper.killAll());
}
