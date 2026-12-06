// B1b and B1c, the parts that need no browser (e2e/spikes.spec.js has the rest).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { propEdit, propsOf } from '../src/core/props.js';
import { offsetOf, scan } from '../src/core/scanner.js';
import { memoryStore } from '../src/core/stores.js';
import { Workspace } from '../src/core/workspace.js';
import { compilePreview, SOURCE_ATTRIBUTE } from '../src/preview/build.js';
import { CORPORA, filesFor, keyOf, loadCompiler, root, scriptsFor, zbFiles } from './helpers.js';

const compiler = loadCompiler();
const AT = /\bat: \[(\d+), (\d+)\]/g;

test('B1b: what DevTools locates, and what the Builder\'s marks add', () => {
  const totals = {};
  for (const corpus of CORPORA) {
    const tally = { files: 0, elements: 0, byDevtools: 0, byMarks: 0, marksCompiled: 0, unmarked: [], missingScripts: [] };
    for (const path of zbFiles(corpus.dir)) {
      const key = keyOf(corpus.dir, path);
      const files = filesFor(corpus.dir, key);
      const plain = compiler.compileJs(key, files, { devtools: true });
      if (!plain.ok) continue;
      tally.files++;
      const src = files[key];
      const doc = scan(src);
      // Template elements: everything under the host tag except zb-* directives.
      const under = (element) => { for (let e = element.parent; e; e = e.parent) if (e === doc.host) return true; return false; };
      const elements = doc.elements.filter((element) => under(element) && !/^zb-/i.test(element.name));
      tally.elements += elements.length;
      // DevTools positions: an element counts as located if one falls on its open tag (its `<`,
      // or one of its attributes).
      const offsets = [...plain.output.matchAll(AT)].map(([, line, column]) => offsetOf(src, Number(line), Number(column)));
      tally.byDevtools += elements.filter((element) => offsets.some((offset) => offset >= element.start && offset < element.tag.end)).length;
      // The preview's marked copy: every element gets its offset, and it still compiles.
      const preview = compilePreview(compiler, files, key, scriptsFor(corpus.dir, files));
      // A component that imports a script the checkout doesn't have (a test fixture's virtual
      // module) can't be previewed, and the Builder says so; its marks are still counted.
      if (!preview.ok) {
        assert.ok(preview.diagnostics.every((d) => d.code === 'builder'), `${key}: ${JSON.stringify(preview.diagnostics)}`);
        tally.missingScripts.push(key);
      }
      if (preview.instrumented.includes(key)) {
        tally.marksCompiled++;
        const entry = preview.modules[0].code;
        tally.byMarks += elements.filter((element) => entry.includes(`${SOURCE_ATTRIBUTE}=\\"0:${element.start}\\"`) || entry.includes(`${SOURCE_ATTRIBUTE}="0:${element.start}"`)).length;
      } else tally.unmarked.push(key);
    }
    totals[corpus.name] = tally;
    console.log(corpus.name, JSON.stringify({ ...tally, unmarked: tally.unmarked.length, missingScripts: tally.missingScripts }));
    assert.deepEqual(tally.unmarked, [], 'every marked copy compiles');
    assert.equal(tally.byMarks, tally.elements, 'every template element is located by its mark');
  }
});

test('B1c: one prop edit through the workspace is a one-line diff, and fmt is idempotent on the result', async () => {
  const dir = join(root, 'node_modules', 'zubra-ui', 'components');
  const key = '/components/status-badge.zb';
  const source = readFileSync(join(dir, 'status-badge.zb'), 'utf8');
  // status-badge is one of Zubra UI's fmt-clean files: the edited lines are laid out by fmt.
  assert.equal(compiler.format(key, source), source);
  const store = memoryStore({ [key]: source });
  const workspace = new Workspace({ compiler, store });
  const declaration = compiler.manifest(key, { [key]: source }).declaration;
  const variant = propsOf(declaration).find((prop) => prop.name === 'variant');
  assert.deepEqual(variant.choices, ['neutral', 'primary', 'success', 'warning', 'danger', 'outline']);
  const result = await workspace.edit(key, (doc) => propEdit(doc, doc.host, variant, 'danger', { host: true }), 'variant');
  const before = source.split('\n');
  const after = result.after.split('\n');
  assert.equal(after.length, before.length);
  assert.deepEqual(before.flatMap((line, i) => (line === after[i] ? [] : [[line, after[i]]])), [['<status-badge variant="neutral" dot={false}>', '<status-badge variant="danger" dot={false}>']]);
  assert.equal(store.peek(key), result.after, 'written to the store');
  assert.equal(compiler.format(key, result.after), result.after, 'fmt changes nothing after the edit');
  assert.equal(compiler.format(key, compiler.format(key, result.after)), result.after, 'and formatting twice is the same');
  // The new default reaches the manifest.
  assert.equal(propsOf(compiler.manifest(key, { [key]: result.after }).declaration).find((prop) => prop.name === 'variant').default, '"danger"');
});
