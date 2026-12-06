// Variants and usage (src/app/usage.js), and how the preview document lays the variants out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { propsOf } from '../src/core/props.js';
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
});
