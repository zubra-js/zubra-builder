// System mode's map: what a Zubra project is made of, worked out from its files
// (plan/decisions/0003-system-mode.md). This first slice reads the components, the pages and the
// frames (layouts); later stages add features, actions, records and the rest. Pure: a reader in, a
// map out. Nothing from the project is run.
//
// Every fact says how it was found (`basis`): `declared` (the compiler or the router said so),
// `convention` (by its folder) or `text` (read from the file's text, because the compiler couldn't).
// Unknown is not zero: a lens that found nothing says what it looked for.
import { APP } from '@zubra/router/table';
import { directiveText, pagesOf, routerName } from './pages.js';

export { directoryReader, memoryReader } from './reader.js';

export const MAP_VERSION = 1;

const SOURCE = /\.zb(?:\.[jt]sx)?$/;
/** Folders whose components aren't the app's: tests and lint fixtures. */
const OUTSIDE = /\/(?:test|tests|e2e|fixtures?|zb-fixtures|lint-fixtures|examples?|spikes?)\//i;
/** The usual names of a feature's parts. */
const PARTS = { ui: 'Screens', api: 'Form handlers', application: 'Tasks', domain: 'Rules', infrastructure: 'Storage' };

/**
 * The map of the project `reader` gives (`{ list(), read(key) }`, see reader.js), using `compiler`
 * (src/core/compiler.js). `onLens(name, partial)` is told as each part is ready.
 */
export async function mapSystem({ reader, compiler, onLens = () => {} }) {
  const listed = await reader.list();
  const keys = listed.map((file) => file.key);
  const texts = {};
  const unreadable = [];
  for (const key of keys.filter((k) => SOURCE.test(k))) {
    try { texts[key] = await reader.read(key); } catch (error) { unreadable.push({ key, reason: error.message }); }
  }
  const pkg = keys.includes('/package.json') ? await readJson(reader, '/package.json') : null;
  const root = componentsRoot(keys, texts);
  const map = {
    version: MAP_VERSION,
    name: pkg?.name ?? null,
    packageVersion: pkg?.version ?? null,
    componentsRoot: root,
    files: keys.length,
    components: [],
    pages: [],
    layouts: [],
    errorPage: null,
    problems: [],
    unrecognised: unreadable.map(({ key, reason }) => ({ key, what: `couldn't be read: ${reason}` })),
    lenses: {},
    kind: 'library',
  };

  // Components: every .zb, and which ones are the app's.
  for (const key of Object.keys(texts).sort()) {
    const inside = root !== null && key.startsWith(`${root.key}/`) && !OUTSIDE.test(key.slice(root.key.length));
    map.components.push({ key, name: humanise(key.split('/').at(-1).replace(SOURCE, '')), inside, kind: inside ? 'block' : 'outside' });
    if (!inside && root !== null) map.unrecognised.push({ key, what: 'a component outside the app\'s components folder (a test or a lint fixture): not part of the map' });
  }
  map.lenses.components = { state: map.components.length ? 'found' : 'not-found', lookedFor: 'files ending in .zb', count: map.components.filter((c) => c.inside || root === null).length };
  onLens('components', map);

  // Pages and frames, from the router's own table.
  if (root) {
    const insideTexts = Object.fromEntries(Object.entries(texts).filter(([key]) => map.components.find((c) => c.key === key)?.inside));
    const table = pagesOf(compiler, insideTexts, root.key);
    map.problems.push(...table.problems);
    for (const { key, reason } of table.undescribed) map.unrecognised.push({ key, what: `a building block the compiler can't read (${reason})` });
    const featureOf = (key) => featureFolder(key, root.key);
    map.layouts = table.layouts.map((layout) => ({
      key: layout.key, name: layout.name, pattern: layout.pattern, root: layout.root, basis: layout.basis,
      title: layout.name === APP ? 'The app\'s frame' : `${humanise(layout.name.split('/').at(-1))}${layout.root ? ' (its own frame)' : ''}`,
      feature: featureOf(layout.key),
    }));
    map.pages = table.pages.map((page) => {
      const text = insideTexts[page.key];
      return {
        key: page.key, name: page.name, pattern: page.pattern, params: page.params, address: readableAddress(page.pattern),
        frames: page.layouts.map((name) => table.layouts.find((l) => l.name === name)?.key).filter(Boolean),
        load: page.load, basis: page.basis,
        title: titleOf(text, page.name), who: whoCan(text), feature: featureOf(page.key),
      };
    });
    const errorKey = `${root.key}/error.zb`;
    if (errorKey in insideTexts) map.errorPage = { key: errorKey, title: 'When something is missing or goes wrong' };
    for (const component of map.components) {
      if (!component.inside) continue;
      const name = routerName(component.key, root.key);
      if (map.pages.some((p) => p.key === component.key)) component.kind = 'page';
      else if (map.layouts.some((l) => l.key === component.key)) component.kind = name === APP ? 'shell' : 'frame';
      else if (component.key === errorKey) component.kind = 'error';
    }
    map.lenses.pages = map.pages.length
      ? { state: table.problems.some((p) => p.kind === 'route') ? 'partial' : 'found', count: map.pages.length, frames: map.layouts.length }
      : { state: 'not-found', lookedFor: `pages ('use route' in a component, or a component in a routes/ folder) under ${root.key}` };
  } else {
    map.lenses.pages = { state: 'not-found', lookedFor: 'a components folder: the folder holding app.zb, or a components/ folder' };
  }
  onLens('pages', map);

  // What kind of project it is (first match).
  const layered = layeredFeatures(keys);
  map.kind = layered.length >= 2 ? 'layered-app'
    : map.pages.length && hasServer(pkg, keys) ? 'app'
    : map.pages.length ? 'site'
    : keys.includes('/zubra-ui.lock.json') || keys.some((k) => /\/components\/index\.json$/.test(k)) ? 'ui-copy'
    : 'library';
  map.kindText = {
    'layered-app': `An app in features (${layered.length}), each in parts`,
    app: 'An app with its own server',
    site: 'A site: pages without a server of its own',
    'ui-copy': 'A copy of Zubra UI',
    library: 'A library of building blocks',
  }[map.kind];
  return map;
}

async function readJson(reader, key) {
  try { return JSON.parse(await reader.read(key)); } catch { return null; }
}

/**
 * The app's components folder: the folder holding its one `app.zb` outside tests and fixtures;
 * else `components/`; else the folder most route and layout directives are under. `{ key, basis }`.
 */
function componentsRoot(keys, texts) {
  const shells = keys.filter((key) => /\/app\.zb$/.test(key) && !OUTSIDE.test(key));
  if (shells.length === 1) return { key: shells[0].replace(/\/app\.zb$/, '') || '/', basis: 'convention' };
  if (keys.some((key) => key.startsWith('/components/') && SOURCE.test(key))) return { key: '/components', basis: 'convention' };
  const directed = Object.entries(texts).filter(([key, text]) => !OUTSIDE.test(key) && directiveText(text)).map(([key]) => key);
  if (!directed.length) return null;
  let common = directed[0].split('/').slice(0, -1);
  for (const key of directed) {
    const parts = key.split('/').slice(0, -1);
    let i = 0;
    while (i < common.length && common[i] === parts[i]) i++;
    common = common.slice(0, i);
  }
  return { key: common.join('/') || '/', basis: 'inferred' };
}

/** The feature a file belongs to: the folder right under the components root, when it has parts. */
function featureFolder(key, root) {
  const rest = key.slice(root.length + 1).split('/');
  return rest.length > 1 ? { key: `${root}/${rest[0]}`, name: humanise(rest[0]) } : null;
}

/** Folders under `src/` with at least two of the usual feature parts. */
function layeredFeatures(keys) {
  const parts = new Map();
  for (const key of keys) {
    const match = /^\/src\/([^/]+)\/(ui|api|application|domain|infrastructure)\//.exec(key);
    if (!match) continue;
    if (!parts.has(match[1])) parts.set(match[1], new Set());
    parts.get(match[1]).add(match[2]);
  }
  return [...parts].filter(([, set]) => set.size >= 2).map(([name]) => name);
}

const hasServer = (pkg, keys) => Boolean(pkg?.scripts?.start) || keys.some((key) => /^\/(?:bin\/serve|server)\.[jt]s$/.test(key));

/** A name for people: `order-lines` → "Order lines". */
function humanise(name) {
  const words = String(name).replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : name;
}

/** `/orders/:id/lines` → `/orders/[an order]/lines`; a parameter after nothing reads "[a value]". */
function readableAddress(pattern) {
  const segments = pattern.split('/');
  return segments.map((segment, i) => {
    const param = /^:([A-Za-z_$][\w$]*)(\*)?$/.exec(segment);
    if (!param) return segment;
    if (param[2]) return '[the rest of the address]';
    const before = segments.slice(0, i).reverse().find((s) => s && !s.startsWith(':'));
    return before ? `[${article(singular(humanise(before).toLowerCase()))}]` : '[a value]';
  }).join('/');
}

const singular = (word) => (/ies$/.test(word) ? word.replace(/ies$/, 'y') : /(ss|us)$/.test(word) ? word : word.replace(/s$/, ''));
const article = (word) => `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`;

/** A page's title: a literal `title:` in what its `load` returns, else its first heading, else its name. */
function titleOf(text, name) {
  const literal = /\btitle\s*:\s*(['"])((?:(?!\1)[^\\\n]|\\.)+)\1/.exec(text);
  if (literal) return literal[2];
  const heading = /<h1\b[^>]*>([^<{]+)<\/h1>/i.exec(text);
  if (heading) return heading[1].trim();
  return humanise(name.split('/').at(-1).replace(/-page$/, ''));
}

/** Who can see a page, from its `load`: anyone, signed-in people, people allowed to do something, or not sure. */
function whoCan(text) {
  // From `function load` to the end of the script: on one line or many.
  const script = /<script\b[^>]*>([\s\S]*?)<\/script>/i.exec(text)?.[1] ?? '';
  const at = script.search(/export\s+(?:async\s+)?function\s+load\b/);
  const load = at < 0 ? '' : script.slice(at);
  if (!load) return { who: 'anyone', text: 'Anyone' };
  // A permission that gates the page (`if (!context.can.x) …`, a check that ends in forbidden), not
  // one that only says what the page shows (`canEdit: context.can.editOrders`).
  const gate = /if\s*\(\s*!\s*(?:\w+\.)*can\.([A-Za-z_$][\w$]*)\s*\)/.exec(load)
    ?? /(?:\w+\.)*can\.([A-Za-z_$][\w$]*)\s*\?[^;]*forbidden|forbidden[^;]*:\s*(?:\w+\.)*can\.([A-Za-z_$][\w$]*)/.exec(load)
    ?? /\b(?:authori[sz]e|require(?:Permission|Can)?)\(\s*[^,)]*,\s*(['"])([\w.:-]+)\1/.exec(load);
  const permission = gate && (gate[gate.length - 1] ?? gate[1] ?? gate[2]);
  if (permission) return { who: 'can', text: `People who can ${humanise(permission).toLowerCase()}` };
  if (/\bguard\(|\bsignedIn\b|\brequire(?:User|Session|SignIn)\(/.test(load)) return { who: 'signed-in', text: 'Signed-in people' };
  return { who: 'anyone', text: 'Anyone' };
}
