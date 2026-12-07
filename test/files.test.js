// The app's other files in the Code view (src/core/files.js, plan/decisions/0008-other-files.md):
// which are listed (never a secret, an installed or built file, or kept data), their language,
// what each is for, what is wrong with a JSON file; and the stores' listing of every file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aboutFile, languageOf, listedFile, problemsOf } from '../src/core/files.js';
import { recordsModule } from '../src/core/records.js';
import { memoryStore } from '../src/core/stores.js';

test('listed: what a person writes beside the components; never a secret, installed or built files, kept data or the lock file', () => {
  const listed = ['/server.js', '/package.json', '/README.md', '/.gitignore', '/records/messages.js', '/records/README.md', '/src/style.css', '/lib/prices.mjs', '/config/site.json', '/public/index.html', '/notes.txt', '/types/app.ts'];
  const never = [
    '/components/home-page.zb', '/components/card.zb.tsx', '/package-lock.json',
    '/.env', '/.env.local', '/config/.env.production', '/keys/server.pem', '/id_rsa', '/secrets/token.json', '/shop.db', '/.npmrc',
    '/node_modules/x/index.js', '/dist/app.js', '/build/a.css', '/data/messages.json', '/.git/config', '/.github/workflows/ci.json', '/src/.cache/x.js',
    '/assets/logo.png', '/sub/.gitignore', '/.secret.js',
  ];
  for (const key of listed) assert.equal(listedFile(key), true, key);
  for (const key of never) assert.equal(listedFile(key), false, key);
});

test('each file\'s language, and what it is for in words', () => {
  assert.deepEqual(['/server.js', '/x.mjs', '/t.ts', '/package.json', '/a.css', '/p.html', '/README.md', '/.gitignore'].map(languageOf), ['javascript', 'javascript', 'typescript', 'json', 'css', 'html', 'text', 'text']);
  assert.match(aboutFile('/server.js'), /The app's server/);
  assert.match(aboutFile('/package.json'), /"zubra": \{ "data": "DATA_DIR" \}/);
  assert.match(aboutFile('/records/messages.js', recordsModule({ name: 'messages', fields: ['name', 'message'] })), /Each record holds name, message, an id, and when it was added/);
  assert.match(aboutFile('/lib/prices.js'), /doesn't check JavaScript/);
});

test('a JSON file that isn\'t valid says where, as an editor problem', () => {
  assert.deepEqual(problemsOf('/package.json', '{ "name": "x" }\n'), []);
  assert.deepEqual(problemsOf('/package.json', '﻿{}'), []);
  const [problem] = problemsOf('/package.json', '{\n  "name": "x",\n  "private": tru\n}\n');
  assert.equal(problem.line, 3);
  assert.match(problem.message, /^Not valid JSON/);
  assert.deepEqual(problemsOf('/server.js', 'not json at all'), []);
});

test('the stores list every file, not only components', async () => {
  const store = memoryStore({ '/components/a.zb': '<x-a></x-a>', '/server.js': '', '/package.json': '{}' });
  assert.deepEqual(await store.keys(), ['/components/a.zb']);
  assert.deepEqual(await store.files(), ['/components/a.zb', '/package.json', '/server.js']);
});

test('the first place a JSON file goes wrong, whatever it is', () => {
  const at = (text) => { const [p] = problemsOf('/a.json', text); return p && [p.line, p.column]; };
  assert.deepEqual(at('{ "a": 1, }'), [1, 11]);
  assert.deepEqual(at('{\n  "a": 1\n  "b": 2\n}'), [3, 3]);
  assert.deepEqual(at('[1, 2'), [1, 6]);
  assert.deepEqual(at('{ a: 1 }'), [1, 3]);
  assert.deepEqual(at('{"a": "x\n"}'), [1, 9]);
  assert.deepEqual(at('{} x'), [1, 4]);
  assert.match(problemsOf('/a.json', '{ "a": 1, }')[0].message, /a "string" expected, "}" found/);
});

test('JSON escapes are checked; JSON nested too deep to follow is still a problem, not a crash; folders skipped in any case', () => {
  const at = (text) => { const [p] = problemsOf('/a.json', text); return p && [p.line, p.column, p.message]; };
  // A Windows path written as is: \U isn't an escape in JSON.
  assert.deepEqual(at(String.raw`{"path": "C:\Users"}`).slice(0, 2), [1, 14]); // at the U
  assert.match(at(String.raw`{"path": "C:\Users"}`)[2], /an escape .* expected/);
  assert.match(at(String.raw`{"a": "\u12"}`)[2], /4 hex digits after \\u expected/);
  assert.deepEqual(problemsOf('/a.json', String.raw`{"a": "\u00e9 \n \" \\ \/ \t"}`), []);
  assert.equal(problemsOf('/deep.json', '['.repeat(200_000)).length, 1);
  assert.equal(listedFile('/Data/messages.json'), false);
  assert.equal(listedFile('/NODE_MODULES/x/index.js'), false);
  assert.equal(listedFile('/Dist/app.js'), false);
});
