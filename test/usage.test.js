// Variants and usage (src/app/usage.js), and how the preview document lays the variants out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindingOf, propsOf, unionOfStrings } from '../src/core/props.js';
import { scan } from '../src/core/scanner.js';
import { usageOf, variantsOf } from '../src/app/usage.js';
import { previewDocument } from '../src/preview/build.js';
import { loadCompiler } from './helpers.js';

const compiler = loadCompiler();

test('variants: one per value of each prop with a fixed set of values, nothing else', () => {
  const src = '<script lang="ts">\n  declare const tone: "plain" | "loud" | ""\n  declare const size: "sm" | "lg"\n</script>\n<x-badge tone="plain" size="sm" label="" urgent={false}>\n  <b>{label}</b>\n</x-badge>\n';
  const props = propsOf(compiler.manifest('/x-badge.zb', { '/x-badge.zb': src }).declaration);
  assert.deepEqual(variantsOf(props), [{ name: 'tone', values: ['plain', 'loud', ''] }, { name: 'size', values: ['sm', 'lg'] }]);
  assert.deepEqual(variantsOf(props.filter((prop) => prop.control !== 'choice')), []);
});

test('the preview document: a variant per value, marked as the component, its values escaped', () => {
  const html = previewDocument({
    modules: [],
    instance: { tag: 'x-badge', at: '0:120', attrs: { label: 'a' }, variants: [{ name: 'tone', values: ['plain', '<b>&'] }] },
    assets: { origin: 'http://localhost', runtime: {}, styles: [] },
    channel: 'c',
  });
  assert.equal(html.match(/<x-badge data-zb-variant="\d+" data-zb-at="0:120" label="a">/g).length, 2);
  assert.match(html, /<x-badge data-zb-instance data-zb-at="0:120" label="a">/);
  assert.match(html, /<figcaption>&lt;b>&amp;<\/figcaption>/);
  assert.doesNotMatch(html, /<figcaption><b>/);
  // The policy names the Builder's /__preview/ folder, never the whole origin.
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  for (const directive of ['script-src', 'style-src', 'img-src', 'font-src', 'media-src']) assert.match(csp, new RegExp(`${directive} [^;]*http://localhost/__preview/`), directive);
  assert.doesNotMatch(csp, /http:\/\/localhost(?!\/__preview\/)/);
  // Without variants asked for, none; asked for but there are none, it says so.
  const plain = (variants) => previewDocument({ modules: [], instance: { tag: 'x-a', at: '0:0', variants }, assets: { origin: 'http://localhost', runtime: {} }, channel: 'c' });
  assert.doesNotMatch(plain(null), /data-zb-variants/);
  assert.match(plain([]), /has no variants/);
});

test('usage: the snippet and, for Zubra UI, the command that adds the component', () => {
  assert.deepEqual(usageOf({ key: '/components/toggle-switch.zb', tag: 'toggle-switch', library: true }), {
    snippet: "<script>\n  import './components/toggle-switch.zb'\n</script>\n<toggle-switch></toggle-switch>\n",
    install: 'npx shadcn add https://zubra-js.github.io/zubra-ui/r/src/toggle-switch.json',
    from: 'From a file in src/, once it is added:',
  });
  const folder = usageOf({ key: '/parts/x-badge.zb', tag: 'x-badge', library: false });
  assert.equal(folder.snippet, "<script>\n  import './parts/x-badge.zb'\n</script>\n<x-badge></x-badge>\n");
  assert.equal(folder.install, '');
  assert.deepEqual(usageOf({ key: '/a.zb', tag: undefined, library: false }), { snippet: '', install: '', from: '' });
  // A quote in a folder's name stays inside the string, and the snippet compiles.
  const quoted = usageOf({ key: "/it's/x-badge.zb", tag: 'x-badge', library: false });
  assert.match(quoted.snippet, /import '\.\/it\\'s\/x-badge\.zb'/);
  const files = { '/page.zb': quoted.snippet.replace('<x-badge></x-badge>', '<x-page>\n  <x-badge></x-badge>\n</x-page>'), "/it's/x-badge.zb": '<x-badge>\n  <b>hi</b>\n</x-badge>\n' };
  assert.equal(compiler.compileJs('/page.zb', files).ok, true, JSON.stringify(compiler.compileJs('/page.zb', files).diagnostics));
});

test('usage: a component with required props gets each, with a placeholder of its kind, and compiles', () => {
  const child = '<script lang="ts">\n  declare const tone: "a" | "b"\n</script>\n<x-req title count tone on label="x">\n  <b>{title}{count}{tone}{on}{label}</b>\n</x-req>\n';
  const doc = scan(child);
  const props = propsOf(compiler.manifest('/x-req.zb', { '/x-req.zb': child }).declaration);
  const required = props.filter((prop) => bindingOf(doc, doc.host, prop, { host: true }).current?.kind === 'none');
  const { snippet } = usageOf({ key: '/x-req.zb', tag: 'x-req', library: false, required });
  assert.match(snippet, /<x-req title=\{null\} count=\{null\} tone="a" on=\{null\}><\/x-req>/);
  const use = (tag) => `<script>\n  import './x-req.zb'\n</script>\n<x-page>\n  ${tag}\n</x-page>\n`;
  assert.equal(compiler.compileJs('/page.zb', { '/page.zb': use(snippet.match(/<x-req[^]*<\/x-req>/)[0]), '/x-req.zb': child }).ok, true);
  assert.equal(compiler.compileJs('/page.zb', { '/page.zb': use('<x-req></x-req>'), '/x-req.zb': child }).ok, false);
});

test('variants: unions written with single quotes, across lines, in parentheses, or with | in a value', () => {
  for (const [decl, values] of [["'plain' | 'loud'", ['plain', 'loud']], ['\n    | "plain"\n    | "loud"', ['plain', 'loud']], ['("a" | "b")', ['a', 'b']], ['"a|b" | "c"', ['a|b', 'c']]]) {
    const src = `<script lang="ts">\n  declare const tone: ${decl}\n</script>\n<x-a tone="${values[0]}">\n  <b>{tone}</b>\n</x-a>\n`;
    const props = propsOf(compiler.manifest('/x-a.zb', { '/x-a.zb': src }).declaration);
    assert.deepEqual(variantsOf(props), [{ name: 'tone', values }], decl);
  }
  for (const type of ['string | number', '"a" | 1', '"a"', 'Array<"a" | "b">']) assert.equal(unionOfStrings(type), null, type);
});
