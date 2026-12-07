// Pages and frames: the route table the app's own router would build. Each component's
// `interface` (the compiler) says whether it is a page or a layout; the entries are named and
// passed to `@zubra/router/table`'s `buildTable` exactly as `createRouter` does, so the map can't
// drift from what the router answers. Pure.
import { APP, RouteError, buildTable } from '@zubra/router/table';
import { zbImports } from '../imports.js';
import { resolveKey } from '../../preview/build.js';

const SOURCE = /\.zb(?:\.[jt]sx)?$/;

/** The router's name for a component: its path in the components folder, without `.zb`. */
export const routerName = (key, root) => key.slice(root.length + 1).replace(SOURCE, '');

/**
 * The directive a component's script starts with, read as text: for a file the compiler can't
 * describe (a byte-order mark, a syntax error). `{ kind, pattern, root }` or null.
 */
export function directiveText(text) {
  const script = /<script\b[^>]*>([\s\S]*?)<\/script>/i.exec(text);
  if (!script) return null;
  // Only the prologue: comments and blank lines, then the directive string itself.
  const body = script[1].replace(/^(?:\s+|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/, '');
  const match = /^(['"])use (route|layout)(?:\s+([^'"\s]+))?(\s+root)?\1/.exec(body);
  if (!match) return null;
  return { kind: match[2] === 'layout' ? 'layout' : 'page', pattern: match[3] ?? null, root: Boolean(match[4]) };
}

/**
 * Pages and layouts under `root` (a folder key, e.g. `/src`), from `texts` (`{ key: text }` of every
 * `.zb` file in the project).
 *
 * Returns `{ pages, layouts, entries, problems, described, undescribed }`:
 * - `pages`, `layouts`: `buildTable`'s, each with `key` (the file);
 * - `problems`: what the router would refuse, in its own words, each with the files concerned
 *   (the rest of the table is still built: an entry it refuses is left out, and the table rebuilt);
 * - `described`: per key, `{ interface, basis }` (`declared` by the compiler, or `text` when only
 *   the directive could be read).
 */
export function pagesOf(compiler, texts, root) {
  const entries = [];
  const described = {};
  const problems = [];
  const undescribed = [];
  const keys = Object.keys(texts).filter((key) => key.startsWith(`${root}/`) && SOURCE.test(key)).sort();
  for (const key of keys) {
    const name = routerName(key, root);
    let info = null;
    let basis = 'declared';
    const result = compiler.request({ emit: 'interface', path: key, files: closure(texts, key) });
    if (result.ok) {
      try { info = JSON.parse(result.output); } catch { info = null; }
    }
    if (!info) {
      // Read the directive as text, flagged: the compiler couldn't describe the file.
      const directive = directiveText(texts[key]);
      basis = 'text';
      info = { props: [], slots: null, route: directive ? { kind: directive.kind, pattern: directive.pattern, root: directive.root, load: /export\s+async\s+function\s+load\b|export\s+function\s+load\b/.test(texts[key]) } : null };
      // A page or frame: placed from its text, and said so. Anything else: a block the compiler
      // can't read, which the map sets aside.
      if (directive) problems.push({ kind: 'describe', files: [key], message: `The Builder couldn't read ${key} fully (${firstMessage(result)}); its address was read from its text.` });
      else undescribed.push({ key, reason: firstMessage(result) });
    }
    described[key] = { interface: info, basis };
    if (!info.route && name !== APP) continue;
    entries.push({ name, key, file: key.slice(1), props: (info.props ?? []).map((prop) => prop.name), slots: info.slots ?? undefined, route: info.route ?? undefined, basis });
  }
  // Build as the router does; an entry it refuses becomes a problem, and the rest is built again.
  let live = [...entries];
  for (let tries = 0; tries <= entries.length; tries++) {
    try {
      const table = buildTable(live);
      const keyOf = new Map(live.map((entry) => [entry.name, entry.key]));
      const withKey = (item) => ({ ...item, key: keyOf.get(item.name), basis: entries.find((entry) => entry.name === item.name)?.basis ?? 'declared' });
      return { pages: table.pages.map(withKey), layouts: table.layouts.map(withKey), entries, problems, described, undescribed };
    } catch (error) {
      if (!(error instanceof RouteError)) throw error;
      // The entries the message names: drop the last one it names (for a duplicate, the second).
      const named = live.filter((entry) => error.message.includes(entry.file));
      const out = named.at(-1) ?? live.at(-1);
      problems.push({ kind: 'route', files: named.map((entry) => entry.key), message: error.message.replace(/^@zubra\/router: /, '') });
      live = live.filter((entry) => entry !== out);
    }
  }
  return { pages: [], layouts: [], entries, problems, described, undescribed };
}

const firstMessage = (result) => result.diagnostics?.[0]?.message ?? result.error ?? 'it doesn\'t compile';

/** A component and every `.zb` it imports, from `texts` (the compiler needs them to describe it). */
function closure(texts, key) {
  const files = {};
  const visit = (k) => {
    if (k in files || !(k in texts)) return;
    files[k] = texts[k];
    for (const { spec } of zbImports(texts[k])) if (/^\.{1,2}\//.test(spec) && SOURCE.test(spec)) visit(resolveKey(k, spec));
  };
  visit(key);
  return files;
}
