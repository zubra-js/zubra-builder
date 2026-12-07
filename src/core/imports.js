// Finding a module's imports without being fooled by comments and strings. A commented-out
// `// import './old.zb'`, or the text "import './x.js'" in a string, is not an import: a regex over
// the text took both for one (the fifth check). Pure, no DOM.
import { scan } from './scanner.js';

const WORD = /[A-Za-z0-9_$]/;
// After these a `/` starts a regular expression, not a division.
const BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

/**
 * The specifiers of a module's static imports and re-exports: `import 'x'`, `import a from 'x'`,
 * `import { a } from 'x'`, `export … from 'x'`. Each is `{ spec, start, end }`, with `start` and
 * `end` the range of the string literal, quotes included. Comments, strings, template literals and
 * regular expressions are skipped.
 */
export function importSpecifiers(code) {
  const found = [];
  let last = null; // the last significant token: { type: 'word' | 'punct', value }
  let statement = null; // 'import' or 'export' while inside one, until its specifier or `;`
  let i = 0;
  const n = code.length;
  const skipTemplate = () => {
    // From after the opening backtick to after the closing one; `${…}` may nest.
    while (i < n) {
      const c = code[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '`') { i++; return; }
      if (c === '$' && code[i + 1] === '{') {
        i += 2;
        let depth = 1;
        while (i < n && depth > 0) {
          const d = code[i];
          if (d === '{') depth++;
          else if (d === '}') depth--;
          else if (d === '`') { i++; skipTemplate(); continue; }
          else if (d === '"' || d === "'") { readString(d); continue; }
          i++;
        }
        continue;
      }
      i++;
    }
  };
  const readString = (quote) => {
    const start = i;
    i++;
    let value = '';
    while (i < n && code[i] !== quote) {
      if (code[i] === '\\') { value += code[i + 1] ?? ''; i += 2; continue; }
      if (code[i] === '\n') break; // not a string after all
      value += code[i++];
    }
    i++;
    return { start, end: i, value };
  };
  while (i < n) {
    const c = code[i];
    if (c === '/' && code[i + 1] === '/') { while (i < n && code[i] !== '\n') i++; continue; }
    if (c === '/' && code[i + 1] === '*') { const close = code.indexOf('*/', i + 2); i = close < 0 ? n : close + 2; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"' || c === "'") {
      const string = readString(c);
      if (statement && last?.type === 'word' && (last.value === 'from' || (last.value === 'import' && statement === 'import'))) {
        found.push({ spec: string.value, start: string.start, end: string.end });
        statement = null;
      }
      last = { type: 'string' };
      continue;
    }
    if (c === '`') { i++; skipTemplate(); last = { type: 'string' }; continue; }
    if (c === '/') {
      const regex = !last || (last.type === 'punct' && !')]}'.includes(last.value)) || (last.type === 'word' && BEFORE_REGEX.has(last.value));
      if (regex) {
        i++;
        let inClass = false;
        while (i < n && code[i] !== '\n') {
          const d = code[i];
          if (d === '\\') { i += 2; continue; }
          if (d === '[') inClass = true;
          else if (d === ']') inClass = false;
          else if (d === '/' && !inClass) { i++; break; }
          i++;
        }
        while (i < n && WORD.test(code[i])) i++; // flags
        last = { type: 'string' };
        continue;
      }
    }
    if (WORD.test(c)) {
      const start = i;
      while (i < n && WORD.test(code[i])) i++;
      const word = code.slice(start, i);
      // `import` / `export` at the start of a statement (not `x.import`, not `import(` or `import.meta`).
      const member = last?.type === 'punct' && last.value === '.';
      if (!member && (word === 'import' || word === 'export')) {
        let j = i;
        while (j < n && /\s/.test(code[j])) j++;
        if (word === 'export' || (code[j] !== '(' && code[j] !== '.')) statement = word;
      }
      last = { type: 'word', value: word };
      continue;
    }
    if (c === ';') statement = null;
    last = { type: 'punct', value: c };
    i++;
  }
  return found;
}

/** The imports of a `.zb` file's `<script>` blocks, with offsets in the whole file. */
export function zbImports(text) {
  const doc = scan(text);
  const found = [];
  for (const element of doc.elements) {
    if (element.name.toLowerCase() !== 'script' || !element.close) continue;
    const start = element.tag.end;
    for (const imported of importSpecifiers(text.slice(start, element.close.start))) found.push({ ...imported, start: imported.start + start, end: imported.end + start });
  }
  return found;
}
