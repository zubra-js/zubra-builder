// Edits: every Builder action is a `{ start, end, text }` splice on a file's text, made where the
// text says it should go, and then run through the compiler's own formatter over the lines it
// touched (plan/decisions/0001).
import { asciiLower } from './scanner.js';
import { readValue, sameValue, writeValue } from './values.js';

/** An element's attribute by name (case-insensitive), or null. */
export function findAttribute(src, element, name) {
  const lower = asciiLower(name);
  return element.tag.attrs.find((attr) => !attr.spread && asciiLower(src.slice(attr.name.start, attr.name.end)) === lower) ?? null;
}

/**
 * The edit that gives attribute `name` the value `value`, or null if it already has it. The
 * value's form is kept (quotes, braces); a new attribute goes after the last one, on the same
 * line, or on a new line at the same indent when the tag is already one attribute per line.
 * Returns `{ edit: null, readOnly }` when the current value is an expression the Builder won't
 * replace.
 */
export function setAttribute(doc, element, name, value, { useSite = false, attribute = null } = {}) {
  const { src } = doc;
  const attr = findAttribute(src, element, name);
  if (attr) {
    const current = readValue(src, attr, { useSite });
    if (current.kind === 'expression') return { edit: null, readOnly: true };
    if ((current.kind === 'text' || current.kind === 'literal') && sameValue(current.value, value)) return { edit: null };
    const text = writeValue(value, current, { useSite });
    // On a use site the compiler takes quoted text under any case of the name (`LABEL="Hi"`), but
    // a `{…}` value only under the prop's own attribute name: write that name with it.
    const written = src.slice(attr.name.start, attr.name.end);
    if (useSite && attribute && text.startsWith('{') && written !== attribute && asciiLower(written) === asciiLower(attribute)) {
      return { edit: { start: attr.name.start, end: current.kind === 'none' ? attr.name.end : attr.value.end, text: `${attribute}=${text}`, region: tagRegion(element) } };
    }
    if (current.kind === 'none') return { edit: { start: attr.name.end, end: attr.name.end, text: `=${text}`, region: tagRegion(element) } };
    return { edit: { start: attr.value.start, end: attr.value.end, text, region: tagRegion(element) } };
  }
  return { edit: insertAttribute(doc, element, `${name}=${writeValue(value, undefined, { useSite })}`) };
}

/** The edit that removes attribute `name` with the whitespace before it, or null if absent. */
export function removeAttribute(doc, element, name) {
  const attr = findAttribute(doc.src, element, name);
  if (!attr) return null;
  // `label="1"tone="2"`: with nothing between it and the next attribute, the space before it is
  // what keeps the next one apart from the name before.
  const next = doc.src[attr.end] ?? '';
  const keep = next !== '' && !/[\s>/]/.test(next) ? ' ' : '';
  return { start: attr.wsBefore.start, end: attr.end, text: keep, region: tagRegion(element) };
}

/** The edit that adds `text` (a whole attribute, `name="v"`) to an element's open tag. */
export function insertAttribute(doc, element, text) {
  const { src } = doc;
  const attrs = element.tag.attrs;
  const last = attrs.at(-1);
  const at = last ? last.end : element.tag.nameRange.end;
  const before = last ? src.slice(last.wsBefore.start, last.wsBefore.end) : '';
  const brokenAt = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r'));
  const lead = last && brokenAt >= 0 ? doc.eol + before.slice(brokenAt + 1) : ' ';
  return { start: at, end: at, text: lead + text, region: tagRegion(element) };
}

/** The range an attribute edit can affect: the element's open tag. */
export const tagRegion = (element) => ({ start: element.tag.start, end: element.tag.end });

/**
 * Apply one edit to a file's text and lay out what it touched:
 *
 * 1. If the edit changes nothing, nothing happens.
 * 2. The lines it touches (its `region`, or its own range, widened to whole lines by the
 *    compiler) are run through `formatRange` after the edit, but only if they were fmt-clean
 *    before it (`format: 'if-clean'`, the default). `'always'` formats them anyway; `'never'`
 *    never does. Lines the author left unformatted stay as written.
 * 3. If the file parsed before the edit, it must parse after it, or the edit is refused.
 *
 * Returns `{ text, changed, formatted }`. Throws an `EditRefused` when the result wouldn't parse.
 */
export function applyEdit(compiler, path, text, edit, { format = 'if-clean' } = {}) {
  if (!edit || text.slice(edit.start, edit.end) === edit.text) return { text, changed: false, formatted: false };
  const region = edit.region ?? { start: edit.start, end: edit.end };
  let parsedBefore = true;
  let cleanBefore = false;
  try {
    cleanBefore = compiler.formatRange(path, text, region.start, region.end) === null;
  } catch {
    parsedBefore = false;
  }
  const delta = edit.text.length - (edit.end - edit.start);
  let next = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  const after = { start: region.start, end: region.end + delta };
  let formatted = false;
  if (parsedBefore && format !== 'never' && (format === 'always' || cleanBefore)) {
    let layout;
    try {
      layout = compiler.formatRange(path, next, after.start, after.end);
    } catch (error) {
      throw new EditRefused('the edit would leave the file unreadable', error.diagnostics);
    }
    if (layout) {
      // fmt keeps CRLF but writes LF in a file of lone CRs: the layout's line breaks are the file's.
      const eol = lineEnding(text);
      const laid = eol === '\n' ? layout.text : layout.text.replace(/\r\n|\r|\n/g, eol);
      next = next.slice(0, layout.start) + laid + next.slice(layout.end);
      formatted = true;
    }
  }
  if (parsedBefore) {
    const check = compiler.parses(path, next);
    if (!check.ok) throw new EditRefused('the edit would leave the file unreadable', check.diagnostics);
  }
  return { text: next, changed: next !== text, formatted };
}

/** A text's line ending, by its first line break: `'\r\n'`, `'\r'` or `'\n'`. */
function lineEnding(text) {
  const at = text.search(/\r\n|\r|\n/);
  if (at < 0) return '\n';
  return text[at] === '\n' ? '\n' : text[at + 1] === '\n' ? '\r\n' : '\r';
}

/**
 * The compile errors file `key` has with `after` that it didn't have with `before`, given the
 * other files it imports (`files`, by key). An edit that adds one would break the file: the
 * controller refuses it (Workspace `verify`). Errors it already had don't count, so a file that
 * didn't compile can still be edited.
 */
export function addedErrors(compiler, key, files, before, after) {
  return errorsAdded(compiler, key, { ...files, [key]: before }, { ...files, [key]: after });
}

/**
 * The compile errors file `key` has with the files `after` that it didn't have with `before`:
 * also for a file that only uses the one that changed. A leading byte-order mark is left out of the
 * check: the compiler refuses it at 1:1, which would hide every other error.
 */
export function errorsAdded(compiler, key, before, after) {
  const had = new Set(compileErrors(compiler, key, before).map((d) => `${d.code} ${d.message}`));
  return compileErrors(compiler, key, after).filter((d) => !had.has(`${d.code} ${d.message}`));
}

const BOM = String.fromCharCode(0xfeff);
const withoutBom = (files) => Object.fromEntries(Object.entries(files).map(([k, text]) => [k, typeof text === 'string' && text.startsWith(BOM) ? text.slice(1) : text]));

/** File `key`'s compile errors, given `files` (by key; `files[key]` is its text, or pass `text`). */
export function compileErrors(compiler, key, files, text = files[key]) {
  return (compiler.compileJs(key, withoutBom({ ...files, [key]: text })).diagnostics ?? []).filter((d) => (d.severity ?? 'error') === 'error');
}

export class EditRefused extends Error {
  constructor(message, diagnostics = []) {
    super(diagnostics[0]?.message ? `${message}: ${diagnostics[0].message}` : message);
    this.diagnostics = diagnostics;
  }
}
