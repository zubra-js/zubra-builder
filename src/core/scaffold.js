// New files for the Workbench: a component, a page or a frame, written the way Zubra expects, from
// a few answers. One function, componentFile. Pure: it returns text; the Workbench writes it.
// Every file it makes compiles (test/workbench.test.js).
import { writeValue } from './values.js';

/** The kinds of prop the form offers, and how each is written as a starting value. */
const KINDS = {
  // As the edit pipeline writes values (src/core/values.js): a host tag's text is taken literally,
  // so no entities: quotes when they fit, {"…"} when they don't.
  text: { type: 'string', start: (value = '') => writeValue(String(value), undefined, { useSite: false }) },
  number: { type: 'number', start: (value = 0) => `{${Number(value) || 0}}` },
  'yes/no': { type: 'boolean', start: (value = false) => `{${value === true || value === 'true'}}` },
  list: { type: 'unknown[]', start: () => '{[]}' },
};

/** A custom element's name: lower case, starting with a letter, with at least one dash. */
export const validTag = (tag) => /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(tag);
const validProp = (name) => /^[a-z][a-zA-Z0-9]*$/.test(name);
/**
 * Words to write as they are into markup, or into a '…' string: without what HTML, a {…}
 * expression or a quote would read as something else.
 */
export const plainText = (text) => String(text ?? '').replace(/[<>{}"'`&\\$]/g, '').replace(/\s+/g, ' ').trim();
const kebab = (name) =>name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * The text of a new `.zb` file.
 * - `tag`: the element's name (`order-card`);
 * - `props`: `[{ name, kind, start }]`, `kind` one of text, number, yes/no, list;
 * - `slot`: whether it has a place for its user's content;
 * - `route`: an address (`/orders/:id`) to make it a page; `layout`: a prefix to make it a frame
 *   (`root` to start over);
 * - `uses`: `[{ path, tag }]` components it uses (their imports, and one instance each);
 * - `title`: a page's title (what its `load` returns; by default, from its tag);
 * - `text`: a first paragraph, in plain words.
 * Returns `{ ok: true, text }`, or `{ ok: false, error }` in words.
 */
export function componentFile({ tag, props = [], slot = false, route = '', layout = '', root = false, uses = [], title = '', text: intro = '' }) {
  if (!validTag(tag)) return { ok: false, error: 'A component\'s name is lower case with at least one dash, like order-card: that is what makes it a custom element.' };
  for (const prop of props) {
    if (!validProp(prop.name)) return { ok: false, error: `"${prop.name}" can't be a prop name: start with a lower-case letter, then letters and digits (camelCase).` };
    if (!KINDS[prop.kind]) return { ok: false, error: `"${prop.kind}" isn't a kind of prop the form knows.` };
  }
  if (route && !route.startsWith('/')) return { ok: false, error: 'A page\'s address starts with /, like /orders or /orders/:id.' };
  if (layout && !layout.startsWith('/')) return { ok: false, error: 'A frame\'s address starts with /, like / or /shop.' };
  for (const use of uses) {
    if (!validTag(use.tag) || !/^\.{1,2}\/[^'\\\n]+\.zb$/.test(use.path)) return { ok: false, error: `It can't use <${use.tag}> from ${use.path}.` };
  }
  const params = route ?[...route.matchAll(/:([A-Za-z_$][\w$]*)/g)].map((m) => m[1]) : [];
  const script = [];
  if (route) script.push(`  'use route ${route}'`);
  if (layout) script.push(`  'use layout ${layout}${root ? ' root' : ''}'`);
  for (const use of uses) script.push(`  import '${use.path}'`);
  // A page's title: what its load returns on the server, and its prop's default, which is what
  // the Builder's preview shows (it doesn't run load).
  const pageTitle = route ? plainText(title) || tag.replace(/-page$/, '').replace(/-/g, ' ') : '';
  if (route) {
    // A page's data comes from load, on the server: it returns the props (and the address's params).
    const returned = [`title: '${pageTitle}'`, ...params.map((p) => `${p}: params.${p}`)].join(', ');
    script.push('', `  // Runs on the server for each request; what it returns becomes the props.`, `  export async function load({ params }) {`, `    return { ${returned} }`, '  }');
  }
  const allProps = [...props];
  if (route && !allProps.some((p) => p.name === 'title')) allProps.unshift({ name: 'title', kind: 'text', start: pageTitle });
  for (const p of params) if (!allProps.some((prop) => prop.name === p)) allProps.push({ name: p, kind: 'text' });
  const attrs = allProps.map((prop) => ` ${kebab(prop.name)}=${KINDS[prop.kind].start(prop.start)}`).join('');
  const body = [];
  if (route) body.push('  <h1>{title}</h1>');
  if (plainText(intro)) body.push(`  <p>${plainText(intro)}</p>`);
  for (const prop of allProps) if (!(route && prop.name === 'title')) body.push(prop.kind === 'list' ? `  <p>{${prop.name}.length} ${prop.name}</p>` : `  <p>${prop.name}: {${prop.name}}</p>`);
  for (const use of uses) body.push(`  <${use.tag}></${use.tag}>`);
  if (slot || layout) body.push('  <zb-slot></zb-slot>');
  if (!body.length) body.push(`  <p>${tag}</p>`);
  const text = [
    ...(script.length ? ['<script>', ...script, '</script>'] : []),
    '<style>',
    '  :host { display: block; }',
    '</style>',
    `<${tag}${attrs}>`,
    ...body,
    `</${tag}>`,
    '',
  ].join('\n');
  return { ok: true, text };
}
