// Attribute values: what an attribute's text means, and the text for a new value.
//
// The Builder edits a value only when it can read it back exactly: quoted text with no `{…}`
// inside, or a `{…}` that holds a plain literal (`true`, `3`, `"text"`, `[1, 2]`, `{ a: "" }`).
// Anything else is an expression the author wrote, and is read-only (plan/decisions/0001).

/**
 * What an attribute's value is. One of:
 * - `{ kind: 'none' }`: written with no value (`disabled`, or a required prop on a host tag)
 * - `{ kind: 'text', value, quote }`: quoted text with no `{…}` in it
 * - `{ kind: 'literal', value }`: a `{…}` holding a literal
 * - `{ kind: 'expression', text }`: anything else, read-only
 */
export function readValue(src, attr) {
  if (!attr.value) return { kind: 'none' };
  const { kind, inner } = attr.value;
  const text = src.slice(inner.start, inner.end);
  if (kind === '"' || kind === "'") {
    return text.includes('{') ? { kind: 'expression', text: src.slice(attr.value.start, attr.value.end) } : { kind: 'text', value: text, quote: kind };
  }
  if (kind === '{') {
    const parsed = parseLiteral(text);
    if (parsed.ok) return { kind: 'literal', value: parsed.value };
  }
  return { kind: 'expression', text: src.slice(attr.value.start, attr.value.end) };
}

/**
 * The text that puts `value` in an attribute's value slot (quotes or braces included), keeping
 * the form the attribute already has where the value allows it.
 */
export function writeValue(value, current = { kind: 'none' }) {
  if (typeof value === 'string') {
    if (current.kind === 'literal' && typeof current.value === 'string') return `{${printLiteral(value)}}`;
    const quotable = !/[{}\r\n]/.test(value);
    const preferred = current.kind === 'text' ? current.quote : '"';
    if (quotable && !value.includes(preferred)) return `${preferred}${value}${preferred}`;
    const other = preferred === '"' ? "'" : '"';
    if (quotable && !value.includes(other)) return `${other}${value}${other}`;
    return `{${printLiteral(value)}}`;
  }
  return `{${printLiteral(value)}}`;
}

/** Whether two literal values are the same (deep, for arrays and objects). */
export function sameValue(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && sameValue(a[k], b[k]));
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** A literal as source text: JSON's strings and numbers, JavaScript's unquoted keys. */
export function printLiteral(value) {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value === 'boolean') return String(value);
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(printLiteral).join(', ')}]`;
  const entries = Object.entries(value).map(([k, v]) => `${IDENTIFIER.test(k) ? k : JSON.stringify(k)}: ${printLiteral(v)}`);
  return entries.length ? `{ ${entries.join(', ')} }` : '{}';
}

/**
 * Read a JavaScript literal: `null`, `true`, `false`, `undefined`, numbers, strings in `'` or `"`,
 * arrays, and objects with identifier, string or number keys. Trailing commas are allowed.
 * Returns `{ ok: true, value }`, or `{ ok: false }` for anything else (a variable, a call,
 * an operator, a template string).
 */
export function parseLiteral(text) {
  let i = 0;
  const fail = () => { throw FAIL; };
  const space = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  const string = () => {
    const quote = text[i++];
    let out = '';
    while (i < text.length && text[i] !== quote) {
      if (text[i] === '\n' || text[i] === '\r') fail();
      if (text[i] === '\\') {
        const next = text[i + 1];
        const simple = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0', '\\': '\\', "'": "'", '"': '"' };
        if (next in simple) { out += simple[next]; i += 2; continue; }
        if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) { out += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16)); i += 6; continue; }
        fail();
      }
      out += text[i++];
    }
    if (text[i] !== quote) fail();
    i++;
    return out;
  };
  const value = () => {
    space();
    const c = text[i];
    if (c === '"' || c === "'") return string();
    if (c === '[') {
      i++;
      const list = [];
      for (;;) {
        space();
        if (text[i] === ']') { i++; return list; }
        list.push(value());
        space();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; return list; }
        fail();
      }
    }
    if (c === '{') {
      i++;
      const object = {};
      for (;;) {
        space();
        if (text[i] === '}') { i++; return object; }
        let key;
        if (text[i] === '"' || text[i] === "'") key = string();
        else {
          const match = /^(?:[A-Za-z_$][\w$]*|\d+)/.exec(text.slice(i));
          if (!match) fail();
          key = match[0];
          i += key.length;
        }
        space();
        if (text[i] !== ':') fail();
        i++;
        object[key] = value();
        space();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return object; }
        fail();
      }
    }
    const match = /^(?:-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|true|false|null|undefined)(?![\w$.])/.exec(text.slice(i));
    if (!match) fail();
    i += match[0].length;
    const word = match[0];
    return word === 'true' ? true : word === 'false' ? false : word === 'null' ? null : word === 'undefined' ? undefined : Number(word);
  };
  try {
    const result = value();
    space();
    return i === text.length ? { ok: true, value: result } : { ok: false };
  } catch (error) {
    if (error === FAIL) return { ok: false };
    throw error;
  }
}
const FAIL = Symbol('not a literal');
