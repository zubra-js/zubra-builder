// The Builder's scanner against the compiler's parser: every position the compiler reports under
// `--devtools` (a part's `at`, a definition's `source.at`) must land where the scanner has
// something: an element's `<`, an attribute's name, or a `{`. Positions inside a `{…}` that holds
// markup (`{ok && <p/>}`) land inside a token the Builder keeps opaque, and are counted as such.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { offsetOf, scan } from '../src/core/scanner.js';
import { CORPORA, filesFor, keyOf, loadCompiler, zbFiles } from './helpers.js';

const compiler = loadCompiler();
const AT = /\bat: \[(\d+), (\d+)\]/g;

for (const corpus of CORPORA) {
  const files = zbFiles(corpus.dir);
  test(`scanner agrees with the compiler's positions: ${corpus.name}`, { skip: files.length === 0 && `no ${corpus.name} checkout` }, () => {
    const tally = { files: 0, positions: 0, exact: 0, insideOpaque: 0, misses: [] };
    for (const path of files) {
      const key = keyOf(corpus.dir, path);
      const src = readFileSync(path, 'utf8');
      const response = compiler.compileJs(key, filesFor(corpus.dir, key), { devtools: true });
      if (!response.ok) continue;
      tally.files++;
      const doc = scan(src);
      const starts = new Set();
      for (const element of doc.elements) {
        starts.add(element.start);
        for (const attr of element.tag.attrs) {
          starts.add(attr.start);
          if (attr.value) for (let i = attr.value.start; i < attr.value.end; i++) if (src[i] === '{') starts.add(i);
        }
      }
      const opaque = doc.tokens.filter((token) => token.kind === 'expr');
      for (const token of opaque) starts.add(token.start);
      for (const [, line, column] of response.output.matchAll(AT)) {
        tally.positions++;
        const offset = offsetOf(src, Number(line), Number(column));
        if (starts.has(offset)) tally.exact++;
        else if (opaque.some((token) => offset > token.start && offset < token.end)) tally.insideOpaque++;
        else tally.misses.push(`${key}:${line}:${column} ${JSON.stringify(src.slice(offset, offset + 30))}`);
      }
    }
    console.log(corpus.name, JSON.stringify({ ...tally, misses: tally.misses.length }));
    assert.deepEqual(tally.misses, []);
  });
}
