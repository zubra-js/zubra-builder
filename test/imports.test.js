// Imports found by reading the code, not by a regex over its text (src/core/imports.js): comments,
// strings, templates and regular expressions aren't imports. And the preview built from them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importSpecifiers, zbImports } from '../src/core/imports.js';
import { compilePreview, instrument } from '../src/preview/build.js';
import { removeAttribute } from '../src/core/edit.js';
import { scan } from '../src/core/scanner.js';
import { loadCompiler } from './helpers.js';

const compiler = loadCompiler();

test('importSpecifiers: static imports and re-exports, nothing in comments, strings, templates or regexes', () => {
  const code = [
    "// import './gone.zb'",
    "/* import './old.css' */",
    "import './a.zb'",
    'import x, { y } from "./b.js"',
    "export { z } from './c.js'",
    "export * from './d.js'",
    `const doc = "import './x.js'"`,
    "const t = `import './t.js' ${\"import './u.js'\"}`",
    "const r = /import '.\\/r.js'/",
    'const m = import.meta.url',
    "const dyn = import('./dyn.js')",
    "import {\n  q,\n} from './e.js'",
    "const ok = a / b / c; import './f.js'",
  ].join('\n');
  assert.deepEqual(importSpecifiers(code).map((found) => found.spec), ['./a.zb', './b.js', './c.js', './d.js', './e.js', './f.js']);
  // Ranges cover the string, quotes included.
  const [first] = importSpecifiers("import './a.zb'");
  assert.equal("import './a.zb'".slice(first.start, first.end), "'./a.zb'");
});

test('zbImports: only the <script> blocks, never the markup', () => {
  const text = "<script>\n  // import './gone.zb'\n  import './a.zb'\n</script>\n<x-a>\n  <p>don't import './no.zb'</p>\n</x-a>\n";
  assert.deepEqual(zbImports(text).map((found) => found.spec), ['./a.zb']);
});

test('the preview: a commented-out import, or one in a string, doesn\'t stop it', () => {
  for (const line of ["// import { helper } from './util.js'", "/* import './old.js' */", 'const doc = "import \'./x.js\'"']) {
    const page = `<script>\n  ${line}\n</script>\n<x-page>\n  <p>hi</p>\n</x-page>\n`;
    const result = compilePreview(compiler, { '/x-page.zb': page }, '/x-page.zb');
    assert.equal(result.ok, true, `${line}: ${JSON.stringify(result.diagnostics)}`);
  }
  // A real import of a file that isn't there is still reported.
  const missing = compilePreview(compiler, { '/x-page.zb': "<script>\n  import { helper } from './util.js'\n</script>\n<x-page>\n  <p>{helper}</p>\n</x-page>\n" }, '/x-page.zb');
  assert.equal(missing.ok, false);
  assert.match(missing.diagnostics[0].message, /\.\/util\.js/);
});

test('no marks inside a textarea (its content is text in HTML)', () => {
  const text = '<x-a>\n  <textarea><b>hi</b></textarea>\n  <p>x</p>\n</x-a>\n';
  const marked = instrument(text, 0);
  assert.match(marked, /<textarea data-zb-at="0:\d+"><b>hi<\/b><\/textarea>/);
  assert.match(marked, /<p data-zb-at=/);
});

test('removing an attribute with no space after it keeps the next one apart', () => {
  const text = '<x-page>\n  <x-a label="1"tone="2"></x-a>\n</x-page>\n';
  const doc = scan(text);
  const edit = removeAttribute(doc, doc.elements.find((e) => e.name === 'x-a'), 'label');
  const after = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  assert.match(after, /<x-a tone="2"><\/x-a>/);
  assert.equal(compiler.parses('/x.zb', after).ok, true);
  // With a space after it, nothing extra is left.
  const spaced = '<x-page>\n  <x-a label="1" tone="2"></x-a>\n</x-page>\n';
  const d2 = scan(spaced);
  const e2 = removeAttribute(d2, d2.elements.find((e) => e.name === 'x-a'), 'label');
  assert.equal(spaced.slice(0, e2.start) + e2.text + spaced.slice(e2.end), '<x-page>\n  <x-a tone="2"></x-a>\n</x-page>\n');
});
