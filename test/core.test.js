// Unit tests for the scanner, values and edits: the edge cases zubra's own parser and formatter
// handle (zubra src/format.rs, src/scanner.rs), and the shape of each kind of edit.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEdit, EditRefused, insertAttribute, removeAttribute, setAttribute } from '../src/core/edit.js';
import { assertLossless, elementAtPath, lineColumn, offsetOf, pathOf, scan } from '../src/core/scanner.js';
import { parseLiteral, printLiteral, readValue, writeValue } from '../src/core/values.js';
import { byteOffset, indexOfByte } from '../src/core/compiler.js';
import { loadCompiler } from './helpers.js';

const compiler = loadCompiler();
const tag = (src, name) => scan(src).elements.find((element) => element.name === name);
const apply = (src, edit) => src.slice(0, edit.start) + edit.text + src.slice(edit.end);

test('the scanner keeps every byte, whatever the input', () => {
  for (const src of [
    '<x-a title="a > b" data-x=\'it"s\'><p>hi</p></x-a>\n',
    '<x-a class="c {ok ? "y" : \'n\'}"></x-a>',
    '<x-a>{ok && <p>it\'s }</p>}</x-a>',
    '<x-a>\r\n  <p >x</p >\r\n</x-a>\r\n',
    '﻿<x-a></x-a>',
    '<script>\n  const s = "<div>";\n</script>\n<x-a></x-a>',
    '<x-a><p>never closed</x-a>',
    '<x-a attr="unterminated',
    '<x-a>{unbalanced</x-a>',
    '<!-- only a comment',
    '<x-a><!doctype html><?pi?></x-a>',
    '',
  ]) assertLossless(src, scan(src).tokens);
});

test('a quote inside braces inside a quoted value does not end the value', () => {
  const src = '<x-a class="c {ok ? "y" : \'n\'}" id="i"></x-a>';
  const attrs = tag(src, 'x-a').tag.attrs;
  assert.deepEqual(attrs.map((attr) => src.slice(attr.start, attr.end)), ['class="c {ok ? "y" : \'n\'}"', 'id="i"']);
});

test('markup in braces is one opaque token, apostrophes in its text included', () => {
  const src = '<x-a>{ok && <p>it\'s</p>} <b>after</b></x-a>';
  const doc = scan(src);
  assert.equal(doc.tokens.find((token) => token.kind === 'expr').end, src.indexOf(' <b>'));
  assert.deepEqual(doc.elements.map((element) => element.name), ['x-a', 'b']);
});

test('the tree: host, script and style, paths, and CRLF line numbers', () => {
  const src = '<!-- doc -->\r\n<script>\r\n</script>\r\n<style>\r\n</style>\r\n<x-a>\r\n  <p><b>x</b></p>\r\n  <br>\r\n  <i/>\r\n</x-a>\r\n';
  const doc = scan(src);
  assert.equal(doc.host.name, 'x-a');
  assert.equal(doc.script.name, 'script');
  assert.equal(doc.style.name, 'style');
  assert.equal(doc.eol, '\r\n');
  const b = doc.elements.find((element) => element.name === 'b');
  assert.deepEqual(pathOf(doc, b), [2, 0, 0]);
  assert.equal(elementAtPath(doc, [2, 0, 0]), b);
  assert.deepEqual(doc.host.children.map((element) => element.name), ['p', 'br', 'i']);
  assert.deepEqual(lineColumn(src, b.start), { line: 7, column: 6 });
  assert.equal(offsetOf(src, 7, 6), b.start);
});

test('literals: what reads back, and how values are written', () => {
  assert.deepEqual(parseLiteral(' { start: "", end: \'x\', 2: [1, -2.5, true, null,], } '), { ok: true, value: { start: '', end: 'x', 2: [1, -2.5, true, null] } });
  for (const text of ['a', 'a + 1', 'f()', '`x`', '[...a]', '{ a }', '-x', '1 2']) assert.equal(parseLiteral(text).ok, false, text);
  assert.equal(printLiteral({ start: '', 'a-b': [1, 'x'] }), '{ start: "", "a-b": [1, "x"] }');
  assert.equal(writeValue('it"s', { kind: 'text', quote: '"' }), '\'it"s\'');
  assert.equal(writeValue('both " and \'', { kind: 'text', quote: '"' }), '{"both \\" and \'"}');
  assert.equal(writeValue('{x}'), '{"{x}"}');
  assert.equal(writeValue('x', { kind: 'literal', value: 'old' }), '{"x"}');
  assert.equal(writeValue(3), '{3}');
});

test('reading values: text, literal, none and read-only expressions', () => {
  const src = '<x-a a="t" b={[1]} c d="x {y}" e={y} f=\'q\'></x-a>';
  const attrs = tag(src, 'x-a').tag.attrs;
  assert.deepEqual(attrs.map((attr) => readValue(src, attr).kind), ['text', 'literal', 'none', 'expression', 'expression', 'text']);
});

test('setting a value keeps its form and touches only the value', () => {
  const src = "<x-a size='md' on={false}></x-a>";
  const doc = scan(src);
  const host = doc.host;
  assert.equal(apply(src, setAttribute(doc, host, 'size', 'lg').edit), "<x-a size='lg' on={false}></x-a>");
  assert.equal(apply(src, setAttribute(doc, host, 'on', true).edit), "<x-a size='md' on={true}></x-a>");
  assert.equal(setAttribute(doc, host, 'size', 'md').edit, null);
  const expression = scan('<x-a v={a.b}></x-a>');
  assert.deepEqual(setAttribute(expression, expression.host, 'v', 1), { edit: null, readOnly: true });
});

test('a new attribute goes on the same line, or on its own line in a broken tag', () => {
  const flat = '<x-a a="1"></x-a>';
  assert.equal(apply(flat, insertAttribute(scan(flat), scan(flat).host, 'b="2"')), '<x-a a="1" b="2"></x-a>');
  const bare = '<x-a/>';
  assert.equal(apply(bare, setAttribute(scan(bare), scan(bare).host, 'b', 'x').edit), '<x-a b="x"/>');
  const broken = '<x-a\r\n    a="1"\r\n    c="3"\r\n>\r\n</x-a>';
  assert.equal(apply(broken, insertAttribute(scan(broken), scan(broken).host, 'b="2"')), '<x-a\r\n    a="1"\r\n    c="3"\r\n    b="2"\r\n>\r\n</x-a>');
  assert.equal(apply(broken, removeAttribute(scan(broken), scan(broken).host, 'a')), '<x-a\r\n    c="3"\r\n>\r\n</x-a>');
});

test('formatting: clean lines are laid out after an edit, unformatted lines stay as written', () => {
  const long = `<x-a>\n  <p a="${'x'.repeat(40)}" b="${'y'.repeat(40)}"></p>\n</x-a>\n`;
  const doc = scan(long);
  const p = doc.elements.find((element) => element.name === 'p');
  // The tag is over 100 columns, so it isn't fmt-clean: the edit is made as typed.
  const kept = applyEdit(compiler, 'x.zb', long, setAttribute(doc, p, 'a', 'z').edit);
  assert.equal(kept.text, long.replace(`a="${'x'.repeat(40)}"`, 'a="z"'));
  assert.equal(kept.formatted, false);
  // A clean tag pushed over the width by an edit is laid out one attribute per line.
  const clean = '<x-a>\n  <p a="1"></p>\n</x-a>\n';
  const cleanDoc = scan(clean);
  const result = applyEdit(compiler, 'x.zb', clean, insertAttribute(cleanDoc, cleanDoc.elements[1], `b="${'y'.repeat(100)}"`));
  assert.equal(result.formatted, true);
  assert.equal(result.text, `<x-a>\n  <p\n    a="1"\n    b="${'y'.repeat(100)}"\n  ></p>\n</x-a>\n`);
  assert.equal(compiler.formatRange('x.zb', result.text, 0, result.text.length), null, 'formatting again changes nothing');
});

test('an edit that would leave the file unreadable is refused', () => {
  const src = '<x-a>\n  <zb-slot></zb-slot>\n</x-a>\n';
  const doc = scan(src);
  assert.throws(() => applyEdit(compiler, 'x.zb', src, insertAttribute(doc, doc.elements[1], 'data-x="1"')), EditRefused);
});

test('byte offsets and string indices convert both ways', () => {
  const text = 'aé€😀b';
  for (let i = 0; i <= text.length; i++) {
    if (i === 4) continue; // inside the surrogate pair
    assert.equal(indexOfByte(text, byteOffset(text, i)), i);
  }
  assert.equal(byteOffset(text, text.length), 1 + 2 + 3 + 4 + 1);
});
