// A component's props, from its manifest (the compiler's `emit: 'manifest'`), and how each one is
// written on a given tag: the host tag of the component's own file (where an attribute is the
// prop's default) or a tag that uses the component (where it is the prop's value).
import { findAttribute, removeAttribute, setAttribute } from './edit.js';
import { parseLiteral, printLiteral, readValue } from './values.js';

/**
 * The props in a manifest declaration: `[{ name, attribute, type, control, choices, default }]`.
 * `control` is `choice` (a union of string literals: the choices), `boolean`, `number`, `text`
 * (a string) or `literal` (anything else: arrays, objects, unknown).
 */
export function propsOf(declaration) {
  if (!declaration) return [];
  const attributes = new Map((declaration.attributes ?? []).map((attribute) => [attribute.fieldName ?? attribute.name, attribute.name]));
  return (declaration.members ?? [])
    .filter((member) => member.kind === 'field' && !member.static && member.privacy !== 'private')
    .map((member) => {
      const type = member.type?.text ?? 'unknown';
      const choices = unionOfStrings(type);
      const control = choices ? 'choice' : type === 'boolean' ? 'boolean' : type === 'number' ? 'number' : type === 'string' ? 'text' : 'literal';
      return { name: member.name, attribute: member.attribute ?? attributes.get(member.name) ?? null, type, control, choices, default: member.default ?? null };
    });
}

/**
 * `"a" | "b" | ""` as `['a', 'b', '']`, or null if the type is anything else. Written as the
 * author wrote it: either quote, `|` inside a value, a leading `|` (a union over several lines),
 * and parentheses around the whole.
 */
export function unionOfStrings(type) {
  let text = type.trim();
  while (/^\(.*\)$/s.test(text) && balanced(text.slice(1, -1))) text = text.slice(1, -1).trim();
  const parts = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      current += c;
      if (c === '\\') current += text[++i] ?? '';
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
      current += c;
    } else if (c === '|') {
      parts.push(current.trim());
      current = '';
    } else current += c;
  }
  if (quote) return null;
  parts.push(current.trim());
  if (parts[0] === '') parts.shift(); // `| "a" | "b"`
  if (parts.length < 2) return null;
  const values = [];
  for (const part of parts) {
    const parsed = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/s.test(part) ? parseLiteral(part) : { ok: false };
    if (!parsed.ok || typeof parsed.value !== 'string') return null;
    values.push(parsed.value);
  }
  return values;
}

/** Whether every `(` in `text`, outside quotes, is closed in order. */
function balanced(text) {
  let depth = 0;
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth < 0) return false;
  }
  return depth === 0;
}

/**
 * Where a prop is written on `element`. On the component's own host tag every prop has an
 * attribute (its default; `name:model` for a two-way prop). On a tag that uses the component a
 * prop is written by its attribute name, or not written at all.
 *
 * Returns `{ attr, name, current, editable, reason }`: `name` is the attribute name to edit (as
 * written, or the one to add), `current` what readValue says (or `{ kind: 'absent' }`).
 */
export function bindingOf(doc, element, prop, { host }) {
  const names = [...new Set([prop.attribute, prop.name].filter(Boolean))];
  // On a use site the compiler takes a prop only by its attribute name (`error-field`, or
  // `error-field:bind`); a camelCase `errorField` there is a plain HTML attribute.
  const useNames = prop.attribute ? [prop.attribute] : [];
  const candidates = host ? names.flatMap((name) => [name, `${name}:model`]) : [...useNames, ...useNames.map((name) => `${name}:bind`)];
  if (!host && prop.attribute && prop.name !== prop.attribute) {
    const stray = findAttribute(doc.src, element, prop.name);
    if (stray && !findAttribute(doc.src, element, prop.attribute)) {
      return { attr: stray, name: doc.src.slice(stray.name.start, stray.name.end), current: readValue(doc.src, stray, { useSite: true }), editable: false, reason: `written as ${doc.src.slice(stray.name.start, stray.name.end)}, which isn't the prop: its attribute is ${prop.attribute}` };
    }
  }
  for (const name of candidates) {
    const attr = findAttribute(doc.src, element, name);
    if (!attr) continue;
    const written = doc.src.slice(attr.name.start, attr.name.end);
    const current = readValue(doc.src, attr, { useSite: !host });
    if (written.endsWith(':bind')) return { attr, name: written, current, editable: false, reason: 'bound to the parent\'s state' };
    if (current.kind === 'expression') return { attr, name: written, current, editable: false, reason: current.text?.includes('&') && !current.text.includes('{') ? 'text with a character reference (&…;): edit it in the file' : 'an expression: edit it in the file' };
    if (host && current.kind === 'none') return { attr, name: written, current, editable: false, reason: 'required: it has no default' };
    return { attr, name: written, current, editable: true };
  }
  if (host) return { attr: null, name: prop.attribute ?? prop.name, current: { kind: 'absent' }, editable: false, reason: 'not declared on the host tag' };
  if (!prop.attribute) return { attr: null, name: prop.name, current: { kind: 'absent' }, editable: false, reason: 'a property with no attribute' };
  return { attr: null, name: prop.attribute, current: { kind: 'absent' }, editable: true };
}

/** The value a binding shows: what is written, or for an absent one the manifest's default. */
export function shownValue(prop, binding) {
  const { current } = binding;
  if (current.kind === 'text' || current.kind === 'literal') return current.value;
  if (current.kind === 'none') return prop.control === 'boolean' ? true : '';
  const fallback = prop.default === null ? { ok: false } : parseLiteral(prop.default);
  return fallback.ok ? fallback.value : undefined;
}

/** The edit that writes `value` for `prop` on `element`, or null if nothing changes. */
export function propEdit(doc, element, prop, value, { host }) {
  const binding = bindingOf(doc, element, prop, { host });
  if (!binding.editable) throw new Error(`${prop.name} can't be edited here: ${binding.reason}`);
  return setAttribute(doc, element, binding.name, value, { useSite: !host, attribute: host ? null : prop.attribute }).edit;
}

/** The edit that removes `prop` from a tag that uses the component (back to its default). */
export function resetEdit(doc, element, prop) {
  const binding = bindingOf(doc, element, prop, { host: false });
  if (!binding.attr || !binding.editable) return null;
  return removeAttribute(doc, element, binding.name);
}

/** A control's text as a value of the prop's kind, or `{ error }`. */
export function valueFromInput(prop, input) {
  switch (prop.control) {
    case 'boolean': return { value: Boolean(input) };
    case 'number': {
      const number = typeof input === 'number' ? input : Number(String(input).trim());
      return String(input).trim() === '' || !Number.isFinite(number) ? { error: 'a finite number' } : { value: number };
    }
    case 'choice':
    case 'text': return { value: String(input) };
    default: {
      const parsed = parseLiteral(String(input));
      return parsed.ok ? { value: parsed.value } : { error: 'a literal: a number, "text", true, null, [ … ] or { … }' };
    }
  }
}

/** A value as the text a literal control shows. */
export const literalText = (value) => (value === undefined ? '' : printLiteral(value));
