// B1a: the round-trip over every `.zb` file in zubra, zubra-ui and the kit.
//
// For each file:
// 1. The scanner's tokens join back to the file exactly.
// 2. A no-op: setting every readable attribute of every element to the value it already has
//    makes no edit.
// 3. Edit and revert: every readable attribute value is changed through the Builder's edit
//    pipeline (formatRange included), then changed back. The file must come back byte for byte,
//    and the forward edit must leave every line outside the edited tag untouched.
// 4. Insert and remove: a probe attribute is added to every element and removed again, with the
//    same two checks.
// 5. The file's element module (`emit: 'js'`) is the same before and after all of it.
//
// Run: `ZUBRA_DIR=../zubra ZUBRA_UI_DIR=../zubra-ui KIT_DIR=../kit npm run test:corpus`. The
// counts are written to test-results/corpus.json.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyEdit, EditRefused, findAttribute, insertAttribute, removeAttribute, setAttribute } from '../src/core/edit.js';
import { assertLossless, scan } from '../src/core/scanner.js';
import { readValue } from '../src/core/values.js';
import { CORPORA, filesFor, keyOf, loadCompiler, root, zbFiles } from './helpers.js';

const compiler = loadCompiler();
const results = { date: new Date().toISOString(), corpora: [] };

/** A different value of the same kind, for the edit-and-revert pass. */
function another(value) {
  if (typeof value === 'string') return `${value}x`;
  if (typeof value === 'boolean') return !value;
  if (typeof value === 'number') return value + 1;
  if (value === null || value === undefined) return 'x';
  if (Array.isArray(value)) return [...value, 0];
  return { ...value, builderProbe: 1 };
}

/** Lines outside `[start, end)` widened to whole lines are the same in `a` and `b`. */
function onlyTouched(a, b, start, end) {
  const lineStart = Math.max(a.lastIndexOf('\n', start - 1) + 1, 0);
  const nl = a.indexOf('\n', end);
  const lineEnd = nl < 0 ? a.length : nl;
  const tail = a.length - lineEnd;
  return b.slice(0, lineStart) === a.slice(0, lineStart) && b.slice(b.length - tail) === a.slice(lineEnd);
}

function roundTripFile(dir, path, tally) {
  const key = keyOf(dir, path);
  const original = readFileSync(path, 'utf8');
  const failures = [];
  const fail = (what) => failures.push(`${key}: ${what}`);

  // 1. Lossless scan.
  let doc = scan(original);
  try { assertLossless(original, doc.tokens); } catch (error) { fail(`scan: ${error.message}`); return failures; }
  tally.elements += doc.elements.length;

  // 2. No-op edits.
  for (const element of doc.elements) {
    for (const attr of element.tag.attrs) {
      if (attr.spread) continue;
      tally.attributes++;
      const name = original.slice(attr.name.start, attr.name.end);
      const current = readValue(original, attr);
      if (current.kind === 'expression') { tally.readOnly++; continue; }
      if (current.kind === 'none') { tally.valueless++; continue; }
      const { edit } = setAttribute(doc, element, name, current.value);
      if (edit) fail(`no-op on ${element.name}[${name}] made an edit ${JSON.stringify(edit)}`);
      else tally.noOps++;
    }
  }

  // 3. Edit and revert, and 4. insert and remove, each element by its id (ids are stable: no
  // edit here adds or removes an element).
  let text = original;
  const edited = (edit, label) => {
    const before = text;
    let result;
    try {
      result = applyEdit(compiler, key, text, edit);
    } catch (error) {
      if (error instanceof EditRefused) {
        tally.refused++;
        const reason = `${label.split(' ')[0]} → ${error.diagnostics[0]?.code ?? '?'} ${error.diagnostics[0]?.message ?? error.message}`.slice(0, 140);
        tally.refusedBy[reason] = (tally.refusedBy[reason] ?? 0) + 1;
        return false;
      }
      fail(`${label}: ${error.message}`);
      return false;
    }
    const region = edit.region;
    if (!onlyTouched(before, result.text, region.start, region.end)) fail(`${label}: changed lines outside the tag`);
    try { assertLossless(result.text, scan(result.text).tokens); } catch (error) { fail(`${label}: rescan: ${error.message}`); }
    if (result.formatted) tally.formatted++;
    text = result.text;
    doc = scan(text);
    return true;
  };
  for (let id = 0; id < doc.elements.length; id++) {
    const names = doc.elements[id].tag.attrs.filter((attr) => !attr.spread).map((attr) => text.slice(attr.name.start, attr.name.end));
    for (const name of names) {
      const element = doc.elements[id];
      const attr = findAttribute(text, element, name);
      const current = readValue(text, attr);
      if (current.kind !== 'text' && current.kind !== 'literal') continue;
      const start = text;
      const forward = setAttribute(doc, element, name, another(current.value)).edit;
      if (!edited(forward, `edit ${element.name}[${name}]`)) continue;
      const back = setAttribute(doc, doc.elements[id], name, current.value).edit;
      if (!back || !edited(back, `revert ${element.name}[${name}]`)) { fail(`revert ${element.name}[${name}] made no edit`); text = start; doc = scan(text); continue; }
      if (text !== start) { fail(`edit+revert of ${element.name}[${name}] changed the file`); text = start; doc = scan(text); continue; }
      tally.editReverts++;
    }
    const element = doc.elements[id];
    if (findAttribute(text, element, 'data-builder-probe')) continue;
    const start = text;
    if (!edited(insertAttribute(doc, element, 'data-builder-probe="1"'), `insert on ${element.name}`)) continue;
    const remove = removeAttribute(doc, doc.elements[id], 'data-builder-probe');
    if (!remove || !edited(remove, `remove on ${element.name}`)) { fail(`remove on ${element.name} made no edit`); text = start; doc = scan(text); continue; }
    if (text !== start) { fail(`insert+remove on ${element.name} changed the file`); text = start; doc = scan(text); continue; }
    tally.insertRemoves++;
  }

  // The file, byte for byte.
  if (text !== original) fail('the file changed');

  // 5. Same element module before and after.
  const before = compiler.compileJs(key, filesFor(dir, key));
  const after = compiler.compileJs(key, filesFor(dir, key, { [key]: text }));
  if (before.ok !== after.ok || before.output !== after.output || JSON.stringify(before.diagnostics) !== JSON.stringify(after.diagnostics)) fail('compile output changed');
  if (before.ok) tally.compiled++;
  else { tally.compileErrors++; tally.compileErrorFiles.push(`${key}: ${before.diagnostics?.[0]?.code} ${before.diagnostics?.[0]?.message}`); }
  return failures;
}

for (const corpus of CORPORA) {
  const files = zbFiles(corpus.dir);
  test(`B1a round-trip: ${corpus.name} (${files.length} files)`, { skip: files.length === 0 && `no ${corpus.name} checkout at ${corpus.dir}` }, () => {
    const tally = { files: files.length, passed: 0, elements: 0, attributes: 0, noOps: 0, readOnly: 0, valueless: 0, editReverts: 0, insertRemoves: 0, refused: 0, refusedBy: {}, formatted: 0, compiled: 0, compileErrors: 0, compileErrorFiles: [] };
    const failures = [];
    for (const path of files) {
      const found = roundTripFile(corpus.dir, path, tally);
      if (found.length === 0) tally.passed++;
      failures.push(...found);
    }
    results.corpora.push({ name: corpus.name, dir: corpus.dir, ...tally, failures });
    writeResults();
    const { refusedBy, compileErrorFiles, ...counts } = tally;
    console.log(`${corpus.name}: ${tally.passed}/${tally.files} files byte-identical`, JSON.stringify(counts));
    assert.deepEqual(failures, [], `${failures.length} failures`);
  });
}

function writeResults() {
  mkdirSync(join(root, 'test-results'), { recursive: true });
  writeFileSync(join(root, 'test-results', 'corpus.json'), `${JSON.stringify(results, null, 2)}\n`);
}
