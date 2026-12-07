// The app's other files, in the Code view (plan/decisions/0008-other-files.md): the ones a person
// changes by hand beside the components: its server, package.json, records modules, README, its
// own JavaScript, CSS and JSON. Which are listed, what each is for in plain words, and what is
// wrong with a JSON file. Pure.
import { fieldsOfModule } from './records.js';
import { isSecret } from './system/reader.js';

/** A text file a person writes: by its name. */
const TEXT = /\.(?:[cm]?js|ts|json|md|css|html|txt)$/i;
/** Dot-files listed (at the app's top): what they hold is the app's own, and no secret. */
const DOTFILES = new Set(['.gitignore', '.npmrc', '.nvmrc', '.editorconfig']);
/** Folders that aren't the app's own writing: installed, built, or its kept data. */
const SKIP = new Set(['node_modules', 'dist', 'build', 'target', 'coverage', 'test-results', 'playwright-report', 'data']);
/** Whether a folder's files are never listed (any case: Windows folders are named either way). */
export const skippedFolder = (name) => name.startsWith('.') || SKIP.has(name.toLowerCase());

/**
 * Whether the Code view lists `key` (`/server.js`), besides the components: a text file the
 * person writes, not a secret (.env, keys: never read), not in a folder of installed or built
 * files or kept data, not the lock file (npm writes it), and not a component.
 */
export function listedFile(key) {
  const parts = key.split('/').slice(1);
  const name = parts.at(-1);
  if (!name || /\.zb(?:\.[jt]sx)?$/.test(name) || name === 'package-lock.json') return false;
  if (parts.slice(0, -1).some(skippedFolder)) return false;
  if (isSecret(key) || name === '.npmrc') return false;
  return DOTFILES.has(name) ? parts.length === 1 : TEXT.test(name) && !name.startsWith('.');
}

/** The editor's language for a file. */
export function languageOf(key) {
  const name = key.split('/').at(-1).toLowerCase();
  if (/\.[cm]?js$/.test(name)) return 'javascript';
  if (name.endsWith('.ts')) return 'typescript';
  if (name.endsWith('.json')) return 'json';
  if (name.endsWith('.css')) return 'css';
  if (name.endsWith('.html')) return 'html';
  return 'text';
}

/** What a file is for, in words, for the Code view's side panel. */
export function aboutFile(key, text = '') {
  const name = key.split('/').at(-1);
  if (key === '/server.js') return 'The app\'s server: Node\'s http module. Zubra\'s server compiles the components and sends them to the browser, its router sends each address to its page, and its actions run what forms send. Change it to add your own routes, or a setting. It runs when the app runs (Run, or npm run dev).';
  if (key === '/package.json') return 'What npm installs (dependencies), and the commands (scripts: npm run dev, npm start). "zubra": { "data": "DATA_DIR" } says where the app keeps its records. A change here takes effect when the helper is started again, and packages are installed again (Run, Install its packages).';
  if (/^\/records\/[^/]+\.js$/.test(key)) {
    const fields = fieldsOfModule(text);
    return `Records: ${name.replace(/\.js$/, '')}, a list kept in a JSON file in data/ (a copy of it when the Builder runs the app).${fields ? ` Each record holds ${fields.join(', ')}, an id, and when it was added.` : ''} Forms add to it (add), pages read it (all), and signed-in people's Remove takes one away (remove). It runs on the server only. Add what you need: an update, say, or a database instead.`;
  }
  if (name === 'README.md') return 'Notes for people reading the app: how to run it, what each part is. The app doesn\'t read it.';
  if (name === '.gitignore') return 'What git leaves out: what npm installs (node_modules), and the records the app keeps (data).';
  if (name.endsWith('.json')) return 'JSON: data or settings the app (or a tool) reads. The Builder says if it isn\'t valid JSON.';
  if (name.endsWith('.css')) return 'A stylesheet. A component\'s own <style> is scoped to it; a file like this applies where a page links it.';
  if (/\.[cm]?[jt]s$/.test(name)) return 'A JavaScript module of the app. Imported by a component\'s \'use server\' function or load, or by server.js, it runs on the server; imported by a component\'s script, it runs in the browser too. The Builder doesn\'t check JavaScript: run the app (Run) to see its errors.';
  return 'A file of the app.';
}

/** What is wrong with a JSON file, as editor problems (`[{ line, column, message }]`), or none. */
export function problemsOf(key, text) {
  if (!key.endsWith('.json')) return [];
  const source = text.replace(/^﻿/, '');
  try {
    JSON.parse(source);
    return [];
  } catch {
    // Engines don't always say where: find the first place that isn't JSON.
    const { at, expected } = firstError(source);
    const before = source.slice(0, at).split('\n');
    const found = at >= source.length ? 'the end of the file' : JSON.stringify(source[at]);
    return [{ line: before.length, column: before.at(-1).length + 1, message: `Not valid JSON: ${expected} expected, ${found} found.` }];
  }
}

/** Where a text stops being JSON, and what was expected there: a small reader of JSON's grammar. */
function firstError(text) {
  let i = 0;
  const fail = (expected) => { throw Object.assign(new Error('json'), { at: i, expected }); };
  const space = () => { while (i < text.length && /[ \t\n\r]/.test(text[i])) i++; };
  const literal = (word) => { if (text.startsWith(word, i)) i += word.length; else fail(`"${word}"`); };
  const string = () => {
    if (text[i] !== '"') fail('a "string"');
    i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\\') {
        i++;
        if (text[i] === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 1, i + 5))) { i++; fail('4 hex digits after \\u'); }
          i += 4;
        } else if (!'"\\/bfnrt'.includes(text[i] ?? '')) fail('an escape (\\" \\\\ \\/ \\b \\f \\n \\r \\t or \\u)');
      } else if (text.charCodeAt(i) < 0x20) fail('a closing "');
      i++;
    }
    if (i >= text.length) fail('a closing "');
    i++;
  };
  const value = () => {
    space();
    const c = text[i];
    if (c === '{') {
      i++; space();
      if (text[i] === '}') { i++; return; }
      for (;;) {
        space(); string(); space();
        if (text[i] !== ':') fail('":"');
        i++; value(); space();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return; }
        fail('"," or "}"');
      }
    }
    if (c === '[') {
      i++; space();
      if (text[i] === ']') { i++; return; }
      for (;;) {
        value(); space();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; return; }
        fail('"," or "]"');
      }
    }
    if (c === '"') return string();
    if (c === 't') return literal('true');
    if (c === 'f') return literal('false');
    if (c === 'n') return literal('null');
    const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i));
    if (number) { i += number[0].length; return; }
    fail('a value');
  };
  try {
    value(); space();
    if (i < text.length) fail('the end of the file');
    return { at: text.length, expected: 'something else' };
  } catch (error) {
    // Nested deeper than the reader can follow: said where it gave up.
    if (error instanceof RangeError) return { at: i, expected: 'less deeply nested JSON' };
    if (error.message !== 'json') throw error;
    return { at: error.at, expected: error.expected };
  }
}
