// Shared by the Node tests: the compiler (the same WebAssembly build the browser loads) and the
// corpus of `.zb` files in the sibling repositories.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compilerFrom } from '../src/core/compiler.js';

const require = createRequire(import.meta.url);
export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let compiler;
/** The Builder's compiler over `@zubra/compiler`'s zubra.wasm, made once. */
export function loadCompiler() {
  compiler ??= compilerFrom(new WebAssembly.Module(readFileSync(require.resolve('@zubra/compiler/zubra.wasm'))));
  return compiler;
}

/**
 * The repositories the corpus test reads, from the environment or beside this one. A missing
 * repository is reported, not failed: the kit is private.
 */
export const CORPORA = [
  { name: 'zubra', dir: process.env.ZUBRA_DIR ?? join(root, '..', 'zubra') },
  { name: 'zubra-ui', dir: process.env.ZUBRA_UI_DIR ?? join(root, '..', 'zubra-ui') },
  { name: 'kit', dir: process.env.KIT_DIR ?? join(root, '..', 'kit') },
];

const SKIP = new Set(['node_modules', 'target', 'dist', '.git']);

/** Every `.zb` file under `dir` (not `.zb.tsx` or `.zb.jsx`), sorted. */
export function zbFiles(dir) {
  const out = [];
  const walk = (at) => {
    for (const name of readdirSync(at)) {
      if (SKIP.has(name)) continue;
      const path = join(at, name);
      const stat = statSync(path);
      if (stat.isDirectory()) walk(path);
      else if (name.endsWith('.zb')) out.push(path);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort();
}

/** The compiler's key for a file: a POSIX path from the repository's root, with a leading `/`. */
export const keyOf = (dir, path) => `/${relative(dir, path).split(sep).join('/')}`;

const IMPORT = /\bimport\s+(?:[^'";]*?\sfrom\s+)?['"]([^'"]+\.zb)['"]/g;

/** The `files` a compile of `key` needs: the file and every `.zb` it imports, transitively. */
export function filesFor(dir, key, override = {}) {
  const files = {};
  const visit = (k) => {
    if (k in files) return;
    const path = join(dir, ...k.split('/'));
    const text = override[k] ?? (existsSync(path) ? readFileSync(path, 'utf8') : null);
    if (text === null) return;
    files[k] = text;
    for (const match of text.matchAll(IMPORT)) {
      const spec = match[1];
      if (spec.startsWith('.')) visit(posix.normalize(posix.join(posix.dirname(k), spec)));
    }
  };
  visit(key);
  return files;
}

const SCRIPT_IMPORT = /\b(?:import\s*|(?:import|export)\s[^;'"]*?\bfrom\s*)['"](\.{1,2}\/[^'"]+\.m?js)['"]/g;

/** The `.js` and `.mjs` files a set of components import, from disk, as the Builder gathers them. */
export function scriptsFor(dir, files) {
  const extras = {};
  const visit = (from, text) => {
    for (const match of text.matchAll(SCRIPT_IMPORT)) {
      const key = posix.normalize(posix.join(posix.dirname(from), match[1]));
      if (key in extras || key.replace(/\.js$/, '.zb') in files) continue;
      const path = join(dir, ...key.split('/'));
      if (!existsSync(path)) continue;
      extras[key] = readFileSync(path, 'utf8');
      visit(key, extras[key]);
    }
  };
  for (const [key, text] of Object.entries(files)) visit(key, text);
  return extras;
}

/**
 * A System mode reader over a folder on disk (src/core/system/reader.js's shape), for the tests:
 * the same skips and refusals as the browser's. `opened` records every key it read.
 */
export function folderReader(dir) {
  const opened = [];
  return {
    opened,
    async list() {
      const { isSecret, skipFolder } = await import('../src/core/system/reader.js');
      const out = [];
      const walk = (at, prefix) => {
        for (const name of readdirSync(at)) {
          const path = join(at, name);
          const key = `${prefix}${name}`;
          if (statSync(path).isDirectory()) { if (!skipFolder(name)) walk(path, `${key}/`); } else if (!isSecret(key)) out.push({ key, size: statSync(path).size });
        }
      };
      walk(dir, '/');
      return out.sort((a, b) => (a.key < b.key ? -1 : 1));
    },
    async read(key) {
      const { isSecret, MAX_BYTES } = await import('../src/core/system/reader.js');
      if (isSecret(key)) throw new Error(`${key} isn't read: it may hold a secret`);
      opened.push(key);
      const path = join(dir, ...key.split('/').filter(Boolean));
      if (statSync(path).size > MAX_BYTES) throw new Error(`${key} is over 2 MB`);
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
    },
  };
}
