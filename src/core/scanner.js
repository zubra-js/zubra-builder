// A lossless scanner for `.zb` files.
//
// The compiler's AST keeps only start positions and drops comments (plan/decisions/0001), so the
// Builder reads files with its own scanner, written to the same rules as `zubra fmt`'s (zubra
// src/format.rs `scan` and `open_tag`, src/scanner.rs `scan_braced`, src/parser.rs
// `markup_in_braces`). Two differences from fmt's scanner, both on purpose:
//
// - It never fails. Where fmt reports a syntax error, this emits a `bogus` token and goes on, so
//   any file opens and is kept byte for byte.
// - Offsets are JavaScript string indices (UTF-16), half-open `[start, end)`.
//
// The invariant, checked by `assertLossless` and by the corpus test: the tokens are contiguous,
// and joining their text gives the input exactly.

/** Elements with no content and no closing tag (zubra src/parser.rs:28-31). */
export const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
/** Elements whose body is raw text (fmt's BODY_ELEMENTS). */
const BODY_ELEMENTS = new Set(['script', 'style']);

const isSpace = (c) => c === 32 || c === 9 || c === 10 || c === 13 || c === 12; // ASCII whitespace, as Rust's is_ascii_whitespace
const isAlpha = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isNameChar = (c) => isAlpha(c) || (c >= 48 && c <= 57) || c === 45 || c === 95 || c === 58 || c === 46; // [A-Za-z0-9-_:.]

/**
 * Past the string literal that starts at `at` (`'`, `"` or a backtick), honouring `\` escapes, as
 * `Cursor::skip_string`. Returns -1 if it never closes.
 */
function skipString(src, at) {
  const quote = src.charCodeAt(at);
  let i = at + 1;
  while (i < src.length) {
    const c = src.charCodeAt(i);
    if (c === 92) { i += 2; continue; }
    if (c === quote) return i + 1;
    i++;
  }
  return -1;
}

/**
 * Past the `}` that matches the `{` at `open`, balancing `{}[]()` and skipping string literals,
 * as `Cursor::scan_braced`. Returns -1 if unbalanced or unterminated.
 */
export function scanBraced(src, open) {
  let depth = 1;
  let i = open + 1;
  while (i < src.length) {
    const c = src.charCodeAt(i);
    if (c === 123 || c === 91 || c === 40) depth++;
    else if (c === 125 || c === 93 || c === 41) {
      depth--;
      if (depth === 0) return c === 125 ? i + 1 : -1;
    } else if (c === 39 || c === 34 || c === 96) {
      i = skipString(src, i);
      if (i < 0) return -1;
      continue;
    }
    i++;
  }
  return -1;
}

const MARKUP_OPERATORS = ['&&', '||', '??', '?', ':', '(', '=>', ',', '['];

/**
 * `trim_end` as Rust has it: Unicode White_Space, which (unlike JavaScript's trimEnd) includes
 * U+0085 and excludes U+FEFF. The parser decides "markup in braces" on this.
 */
const RUST_WHITESPACE = new Set([9, 10, 11, 12, 13, 32, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000]);
const trimEndRust = (text) => {
  let end = text.length;
  while (end > 0 && RUST_WHITESPACE.has(text.charCodeAt(end - 1))) end--;
  return text.slice(0, end);
};

/** ASCII-only lower case: the same length as the input, as Rust's to_ascii_lowercase. */
export const asciiLower = (text) => text.replace(/[A-Z]+/g, (upper) => upper.toLowerCase());

/** Whether the `{` at `open` holds markup (`{c && <x/>}`), as the parser's `markup_in_braces`. */
function markupInBraces(src, open) {
  let depth = 0;
  let i = open + 1;
  while (i < src.length) {
    const c = src.charCodeAt(i);
    if (c === 39 || c === 34 || c === 96) {
      i = skipString(src, i);
      if (i < 0) return false;
      continue;
    }
    if (c === 40 || c === 91 || c === 123) depth++;
    else if (c === 41 || c === 93) depth--;
    else if (c === 125) {
      if (depth === 0) return false;
      depth--;
    } else if (c === 60 && isAlpha(src.charCodeAt(i + 1))) {
      const before = trimEndRust(src.slice(open + 1, i));
      if (before === '' || MARKUP_OPERATORS.some((op) => before.endsWith(op))) return true;
    }
    i++;
  }
  return false;
}

/**
 * Past a `{…}` that holds markup. Inside the braces is script, except where markup starts; the
 * markup is read as tags and text (where a `'` is just text), so `{ok && <p>it's</p>}` ends at
 * the right `}`. Returns -1 if it can't be read.
 */
function scanMarkupBraces(src, open) {
  let depth = 1;
  let i = open + 1;
  let segment = open + 1; // where the current run of script started
  while (i < src.length) {
    const c = src.charCodeAt(i);
    if (c === 39 || c === 34 || c === 96) {
      i = skipString(src, i);
      if (i < 0) return -1;
      continue;
    }
    if (c === 60 && isAlpha(src.charCodeAt(i + 1))) {
      const before = trimEndRust(src.slice(segment, i));
      if (before === '' || MARKUP_OPERATORS.some((op) => before.endsWith(op))) {
        i = scanElementExtent(src, i);
        if (i < 0) return -1;
        segment = i;
        continue;
      }
    }
    if (c === 123 || c === 91 || c === 40) depth++;
    else if (c === 125 || c === 93 || c === 41) {
      depth--;
      if (depth === 0) return c === 125 ? i + 1 : -1;
    }
    i++;
  }
  return -1;
}

/** Past the `{…}` at `open`, markup in braces included, as the parser's `braces_end`. */
export function bracesEnd(src, open) {
  return markupInBraces(src, open) ? scanMarkupBraces(src, open) : scanBraced(src, open);
}

/** Past a whole element (open tag, children, close tag) that starts at `at`; -1 on failure. */
function scanElementExtent(src, at) {
  const tag = readOpenTag(src, at);
  if (!tag) return -1;
  const name = tag.name.toLowerCase();
  if (tag.selfClosing || VOID_ELEMENTS.has(name)) return tag.end;
  let i = tag.end;
  while (i < src.length) {
    const c = src.charCodeAt(i);
    if (c === 60) {
      if (src.startsWith('<!--', i)) {
        const end = src.indexOf('-->', i + 4);
        if (end < 0) return -1;
        i = end + 3;
        continue;
      }
      if (src.charCodeAt(i + 1) === 47 && isAlpha(src.charCodeAt(i + 2))) {
        let n = i + 2;
        while (n < src.length && isNameChar(src.charCodeAt(n))) n++;
        const gt = src.indexOf('>', n);
        if (gt < 0) return -1;
        if (src.slice(i + 2, n).toLowerCase() === name) return gt + 1;
        i = gt + 1; // a stray close tag inside: step over it
        continue;
      }
      if (isAlpha(src.charCodeAt(i + 1))) {
        i = scanElementExtent(src, i);
        if (i < 0) return -1;
        continue;
      }
    }
    if (c === 123) {
      i = bracesEnd(src, i);
      if (i < 0) return -1;
      continue;
    }
    i++;
  }
  return -1;
}

/**
 * The opening tag at `at` (a `<` followed by a letter), read as fmt's `open_tag`. Returns null
 * if the tag never closes.
 *
 * Each attribute: `{ start, end, name: {start, end}, value: null | {start, end, kind, inner},
 * spread, wsBefore: {start, end} }`. `kind` is `"` or `'` (quoted text), `{` (an expression) or
 * `bare` (unquoted, which the compiler rejects). `inner` is the value without quotes or braces.
 */
export function readOpenTag(src, at) {
  let i = at + 1;
  const nameStart = i;
  while (i < src.length && isNameChar(src.charCodeAt(i))) i++;
  const name = src.slice(nameStart, i);
  const attrs = [];
  for (;;) {
    const wsStart = i;
    while (i < src.length && isSpace(src.charCodeAt(i))) i++;
    const wsBefore = { start: wsStart, end: i };
    if (src.startsWith('/>', i)) return { start: at, end: i + 2, name, nameRange: { start: nameStart, end: nameStart + name.length }, attrs, selfClosing: true, closeStart: i };
    if (src.charCodeAt(i) === 62) return { start: at, end: i + 1, name, nameRange: { start: nameStart, end: nameStart + name.length }, attrs, selfClosing: false, closeStart: i };
    if (i >= src.length) return null;
    if (src.charCodeAt(i) === 123) {
      const end = scanBraced(src, i);
      if (end < 0) return null;
      attrs.push({ start: i, end, name: { start: i, end }, value: null, spread: true, wsBefore });
      i = end;
      continue;
    }
    const start = i;
    while (i < src.length) {
      const c = src.charCodeAt(i);
      if (isSpace(c) || c === 61 || c === 62 || c === 47) break;
      i++;
    }
    if (i === start) i++; // a stray `/`, kept as written
    const nameRange = { start, end: i };
    let look = i;
    while (look < src.length && isSpace(src.charCodeAt(look))) look++;
    if (src.charCodeAt(look) !== 61) {
      attrs.push({ start, end: i, name: nameRange, value: null, spread: false, wsBefore });
      continue;
    }
    i = look + 1;
    while (i < src.length && isSpace(src.charCodeAt(i))) i++;
    const valueStart = i;
    const q = src.charCodeAt(i);
    let kind;
    if (q === 34 || q === 39) {
      kind = q === 34 ? '"' : "'";
      i++;
      for (;;) {
        if (i >= src.length) return null;
        const c = src.charCodeAt(i);
        if (c === 123) {
          const end = scanBraced(src, i);
          if (end < 0) return null;
          i = end;
        } else if (c === q) {
          i++;
          break;
        } else i++;
      }
    } else if (q === 123) {
      kind = '{';
      const end = scanBraced(src, i);
      if (end < 0) return null;
      i = end;
    } else {
      kind = 'bare';
      while (i < src.length && !isSpace(src.charCodeAt(i)) && src.charCodeAt(i) !== 62) i++;
    }
    const inner = kind === 'bare' ? { start: valueStart, end: i } : { start: valueStart + 1, end: i - 1 };
    attrs.push({ start, end: i, name: nameRange, value: { start: valueStart, end: i, kind, inner }, spread: false, wsBefore });
  }
}

/**
 * Scan a file into tokens. Kinds: `ws`, `text`, `expr` (a `{…}` in content), `comment`, `open`
 * (with `tag` from readOpenTag), `close` (with `name`), `body` (a script or style body), and
 * `bogus` (anything fmt would refuse, kept as written).
 */
export function tokenize(src) {
  const tokens = [];
  let i = 0;
  const push = (kind, start, end, extra) => tokens.push({ kind, start, end, ...extra });
  // Unreadable from here on: keep the rest as one opaque token rather than guess.
  const bogusToEnd = () => { push('bogus', i, src.length); i = src.length; };
  while (i < src.length) {
    const c = src.charCodeAt(i);
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4);
      if (end < 0) { bogusToEnd(); break; }
      push('comment', i, end + 3);
      i = end + 3;
    } else if (c === 60 && src.charCodeAt(i + 1) === 47 && isAlpha(src.charCodeAt(i + 2))) {
      let n = i + 2;
      while (n < src.length && isNameChar(src.charCodeAt(n))) n++;
      const gt = src.indexOf('>', n);
      if (gt < 0) { bogusToEnd(); break; }
      push('close', i, gt + 1, { name: src.slice(i + 2, n) });
      i = gt + 1;
    } else if (c === 60 && isAlpha(src.charCodeAt(i + 1))) {
      const tag = readOpenTag(src, i);
      if (!tag) { bogusToEnd(); break; }
      push('open', i, tag.end, { tag });
      i = tag.end;
      const lower = asciiLower(tag.name);
      if (!tag.selfClosing && BODY_ELEMENTS.has(lower)) {
        // ASCII lower case only: a Unicode lower case can change the length ('İ' is two units).
        const close = asciiLower(src).indexOf(`</${lower}`, i);
        if (close < 0) { bogusToEnd(); break; }
        if (close > i) push('body', i, close);
        i = close;
      }
    } else if (c === 123) {
      const end = bracesEnd(src, i);
      if (end < 0) { bogusToEnd(); break; }
      push('expr', i, end);
      i = end;
    } else if (isSpace(c)) {
      let end = i + 1;
      while (end < src.length && isSpace(src.charCodeAt(end))) end++;
      push('ws', i, end);
      i = end;
    } else {
      // Text, up to whitespace, a brace, or a `<` that starts a tag, close tag or comment.
      let end = i + 1;
      while (end < src.length) {
        const d = src.charCodeAt(end);
        if (isSpace(d) || d === 123) break;
        if (d === 60) {
          const next = src.charCodeAt(end + 1);
          if (isAlpha(next) || next === 47 || next === 33) break;
        }
        end++;
      }
      // A `<!` or `<?` that isn't a comment, or a `</` with no name: text to fmt too, but the
      // compiler refuses it. Mark it so the Builder can show it.
      const bogus = c === 60 && (src.charCodeAt(i + 1) === 33 || src.charCodeAt(i + 1) === 63 || src.charCodeAt(i + 1) === 47);
      push(bogus ? 'bogus' : 'text', i, end);
      i = end;
    }
  }
  return tokens;
}

/**
 * A light tree over the tokens: elements with their open and close tokens, nested by matching
 * names (case-insensitively). Text, expressions and comments stay in the token list; an element
 * records only element children, which is what the inspector and the preview's source map use.
 *
 * Returns `{ src, tokens, elements, roots, eol, bom, host, script, style }`. Each element:
 * `{ id, name, start, end, open, close, tag, parent, children, depth }`, `end` being past its
 * close tag (or its open tag when it has none).
 */
export function scan(src) {
  const tokens = tokenize(src);
  const elements = [];
  const roots = [];
  const stack = [];
  for (const token of tokens) {
    if (token.kind === 'open') {
      const parent = stack.at(-1) ?? null;
      const element = { id: elements.length, name: token.tag.name, start: token.start, end: token.end, open: token, close: null, tag: token.tag, parent, children: [], depth: stack.length };
      elements.push(element);
      (parent ? parent.children : roots).push(element);
      if (!token.tag.selfClosing && !VOID_ELEMENTS.has(token.tag.name.toLowerCase())) stack.push(element);
    } else if (token.kind === 'close') {
      const name = token.name.toLowerCase();
      const index = stack.findLastIndex((element) => element.name.toLowerCase() === name);
      if (index < 0) continue; // a close tag with no open tag: left in the tokens, outside the tree
      // Anything still open inside it ends where its parent ends (unclosed tags).
      for (let k = stack.length - 1; k > index; k--) stack[k].end = token.start;
      const element = stack[index];
      element.close = token;
      element.end = token.end;
      stack.length = index;
    }
  }
  for (const element of stack) element.end = src.length; // never closed
  const top = (name) => roots.find((element) => element.name.toLowerCase() === name) ?? null;
  return {
    src,
    tokens,
    elements,
    roots,
    eol: /\r\n|\r|\n/.exec(src)?.[0] ?? '\n',
    bom: src.charCodeAt(0) === 0xfeff,
    host: roots.find((element) => !BODY_ELEMENTS.has(element.name.toLowerCase())) ?? null,
    script: top('script'),
    style: top('style'),
  };
}

/** Throws unless the tokens cover `src` exactly, in order, with no gaps or overlaps. */
export function assertLossless(src, tokens) {
  let at = 0;
  for (const token of tokens) {
    if (token.start !== at || token.end <= token.start) throw new Error(`token ${token.kind} at ${token.start}..${token.end} doesn't continue from ${at}`);
    at = token.end;
  }
  if (at !== src.length) throw new Error(`tokens end at ${at}, the file at ${src.length}`);
  if (tokens.map((token) => src.slice(token.start, token.end)).join('') !== src) throw new Error('tokens don\'t join back to the file');
}

/** 1-based line and column (in code points) of an offset; `\r\n` counts as one line break. */
export function lineColumn(src, offset) {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    const c = src.charCodeAt(i);
    if (c === 10 || (c === 13 && src.charCodeAt(i + 1) !== 10)) { line++; lineStart = i + 1; }
  }
  return { line, column: [...src.slice(lineStart, offset)].length + 1 };
}

/** The offset of a 1-based line and column (in code points), the inverse of lineColumn. */
export function offsetOf(src, line, column) {
  let at = 0;
  for (let l = 1; l < line; l++) {
    const lf = src.indexOf('\n', at);
    const cr = src.indexOf('\r', at);
    const next = cr >= 0 && (lf < 0 || cr < lf) ? (src.charCodeAt(cr + 1) === 10 ? cr + 2 : cr + 1) : lf >= 0 ? lf + 1 : -1;
    if (next < 0) return src.length;
    at = next;
  }
  let i = at;
  for (let c = 1; c < column && i < src.length; c++) i += src.codePointAt(i) > 0xffff ? 2 : 1;
  return i;
}

/** The element whose open tag starts at `offset`, or null. */
export const elementAt = (doc, offset) => doc.elements.find((element) => element.start === offset) ?? null;

/** The element-children index path from the roots to `element` (stable across value edits). */
export function pathOf(doc, element) {
  const path = [];
  for (let e = element; e; e = e.parent) path.unshift((e.parent ? e.parent.children : doc.roots).indexOf(e));
  return path;
}

/** The element at an index path, or null. */
export function elementAtPath(doc, path) {
  let list = doc.roots;
  let element = null;
  for (const index of path) {
    element = list[index];
    if (!element) return null;
    list = element.children;
  }
  return element;
}
