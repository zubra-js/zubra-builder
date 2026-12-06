// The preview: a document for a sandboxed iframe that runs the project's own compiled output.
//
// - Each file is compiled by the real compiler (`emit: 'js'`, `devtools: true`) and the modules
//   are merged with its `join`, so the preview is the element modules the project ships, plus
//   DevTools positions.
// - The runtime is `@zubra/runtime`'s development build, from the Builder's dev server, through
//   an import map.
// - Static markup has no DevTools position (plan/upstream-requests.md, Z2), so the preview
//   compiles a copy of each file in which every template element carries `data-zb-at="<file
//   index>:<offset>"`, its offset in the real file. The file on disk is never changed.
// - The document has its own Content Security Policy and talks to the Builder only through
//   `postMessage` (bridge.js; plan/decisions/0001, decision 5).
import { scan } from '../core/scanner.js';
import { bridge } from './bridge.js';

/** The attribute that maps a preview element back to its source. */
export const SOURCE_ATTRIBUTE = 'data-zb-at';

/**
 * A copy of `src` where every element under the host tag carries `data-zb-at="<index>:<offset>"`.
 * Not the host itself (its attributes are props), not `zb-*` directives (they take fixed
 * attributes), not markup inside `{…}` (the Builder keeps it opaque).
 */
export function instrument(src, index) {
  const doc = scan(src);
  const marks = doc.elements
    .filter((element) => element !== doc.host && isUnder(element, doc.host) && !/^zb-/i.test(element.name))
    .map((element) => ({ at: element.tag.nameRange.end, text: ` ${SOURCE_ATTRIBUTE}="${index}:${element.start}"` }))
    .sort((a, b) => b.at - a.at);
  let out = src;
  for (const mark of marks) out = out.slice(0, mark.at) + mark.text + out.slice(mark.at);
  return out;
}

const isUnder = (element, host) => {
  for (let e = element.parent; e; e = e.parent) if (e === host) return true;
  return false;
};

/** The module path `join` uses for a file key: `/components/x.zb` → `components/x.js`. */
const modulePath = (key) => key.replace(/^\//, '').replace(/\.zb(?:\.[jt]sx)?$/, '.js');

/** A JSX component (`.zb.tsx`, `.zb.jsx`): compiled and previewed, never scanned or edited. */
export const isJsx = (key) => /\.zb\.[jt]sx$/.test(key);

/** Whether `./x.js` in a compiled module is a component in `files` (`x.zb`, `x.zb.tsx`, `x.zb.jsx`). */
const isComponentModule = (key, files) => key.endsWith('.js') && ['.zb', '.zb.tsx', '.zb.jsx'].some((ext) => key.replace(/\.js$/, ext) in files);

/** A key relative to another: `('/components/a.zb', '../lib/b.js')` → `/lib/b.js`. */
export function resolveKey(from, spec) {
  const parts = from.split('/').slice(0, -1);
  for (const part of spec.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/** Static imports and re-exports with a relative specifier, as `[statement, specifier]`. */
const RELATIVE = /\b(?:import\s*|(?:import|export)\s[^;'"]*?\bfrom\s*)(["'])(\.{1,2}\/[^"']+)\1/g;

/** The bare specifier a project's own `.js` module gets in the preview's import map. */
export const localSpecifier = (key) => `@builder-local${key}`;

/**
 * The relative `.js` modules a set of compiled modules import, from the workspace's other files
 * (`extras`, by key), followed transitively. Each specifier is rewritten to a bare one the
 * import map resolves. Returns `{ modules: [{ path, code }], locals: { specifier: code },
 * missing: [{ key, spec }] }`.
 */
export function localImports(modules, files, extras) {
  const locals = {};
  const missing = [];
  const rewrite = (code, from) => code.replace(RELATIVE, (statement, quote, spec) => {
    const key = resolveKey(from, spec);
    // `./x.js` from a `.zb` import: join merges it.
    if (isComponentModule(key, files)) return statement;
    if (!(key in extras)) { missing.push({ key: from, spec }); return statement; }
    if (!(localSpecifier(key) in locals)) {
      locals[localSpecifier(key)] = '';
      locals[localSpecifier(key)] = rewrite(extras[key], key);
    }
    return statement.replace(`${quote}${spec}${quote}`, `${quote}${localSpecifier(key)}${quote}`);
  });
  return { modules: modules.map((module) => ({ ...module, code: rewrite(module.code, `/${module.path.replace(/\.js$/, '.zb')}`) })), locals, missing };
}

/**
 * Compile `files` (every `.zb` the entry needs, by key) for the preview. `extras` holds the
 * other files a component's script may import (`./words.js`), by key.
 * Returns `{ ok, keys, modules, locals, instrumented, diagnostics }`: `keys[i]` is the file that
 * `data-zb-at="i:…"` points into.
 */
export function compilePreview(compiler, files, entry, extras = {}) {
  const keys = [entry, ...Object.keys(files).filter((key) => key !== entry)];
  const marked = Object.fromEntries(keys.map((key, index) => [key, isJsx(key) ? files[key] : instrument(files[key], index)]));
  const compiled = [];
  const instrumented = [];
  for (const key of keys) {
    let response = compiler.compileJs(key, marked, { devtools: true, clientOnly: true });
    if (response.ok) instrumented.push(key);
    else {
      // The marked copy didn't compile: preview the file as written, without static positions.
      const plain = { ...marked, [key]: files[key] };
      response = compiler.compileJs(key, plain, { devtools: true, clientOnly: true });
    }
    if (!response.ok) return { ok: false, keys, modules: [], locals: {}, instrumented, diagnostics: (response.diagnostics ?? []).map((d) => ({ ...d, file: d.file ?? key })) };
    compiled.push({ path: modulePath(key), code: response.output });
  }
  const { modules, locals, missing } = localImports(compiled, files, extras);
  if (missing.length) {
    const diagnostics = missing.map(({ key, spec }) => ({ file: key, code: 'builder', line: 1, column: 1, message: `imports ${spec}, which isn't a file the Builder can read (it previews .zb files and the .js and .mjs files beside them)` }));
    return { ok: false, keys, modules, locals, instrumented, diagnostics };
  }
  return { ok: true, keys, modules, locals, instrumented, diagnostics: [] };
}

/**
 * The preview's modules, in the order to run them: one merged module where the compiler can
 * merge them (zubra src/joined.rs), otherwise each on its own, dependencies first, with the
 * imports between them dropped (they only define elements).
 */
export function previewModules(compiler, modules) {
  const joined = compiler.join('__builder/preview.js', modules);
  if (joined.ok) return [joined.output];
  return modules
    .slice()
    .reverse()
    .map(({ code }) => code.replace(/^import\s+["']\.\.?\/[^"']+\.js["'];?[ \t]*$/gm, ''));
}

/** A module as a `data:` URL: no escaping of its text for an inline script. */
const dataUrl = (code) => `data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`;
/** JSON for an inline script: `<` written as an escape, so no `</script` or `<!--` in it. */
const LT_ESCAPE = ['\\', 'u003c'].join('');
const inlineJson = (value) => JSON.stringify(value).replace(/</g, LT_ESCAPE);
const escapeAttr = (text) => String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * The iframe's `srcdoc`.
 *
 * @param {object} options
 * @param {string[]} options.modules the preview's modules, in order (previewModules)
 * @param {object} [options.locals] the project's own `.js` modules, by bare specifier
 * @param {object} options.instance what to render: `{ tag, at, attrs, props, html, opener, trigger }`
 * @param {object} options.assets `{ origin, runtime: { specifier: url }, styles: [url], imports: { specifier: url } }`
 * @param {string} options.channel a token the bridge puts on every message
 */
export function previewDocument({ modules, locals = {}, instance, assets, channel }) {
  const { origin } = assets;
  const csp = [
    "default-src 'none'",
    `script-src 'unsafe-inline' data: ${origin}`,
    `style-src 'unsafe-inline' ${origin}`,
    `img-src ${origin} data: blob: https:`,
    `font-src ${origin} data:`,
    `media-src ${origin} data: blob:`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
  const imports = { ...assets.runtime, ...assets.imports, ...Object.fromEntries(Object.entries(locals).map(([specifier, code]) => [specifier, dataUrl(code)])) };
  const attrs = Object.entries(instance.attrs ?? {}).map(([name, value]) => ` ${name}="${escapeAttr(value)}"`).join('');
  const opener = instance.opener ? `<button type="button" data-zb-open>${escapeAttr(instance.opener.label ?? 'Open')}</button>` : '';
  const trigger = instance.trigger ? `<button type="button" data-zb-trigger>${escapeAttr(instance.trigger.label ?? 'Show')}</button>` : '';
  const setup = {
    tag: instance.tag,
    props: instance.props ?? {},
    opener: Boolean(instance.opener),
    trigger: instance.trigger ? { event: instance.trigger.event, detail: instance.trigger.detail ?? null } : null,
  };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${escapeAttr(csp)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
${(assets.styles ?? []).map((href) => `<link rel="stylesheet" href="${escapeAttr(href)}">`).join('\n')}
<style>
  html, body { margin: 0; min-height: 100%; background: var(--background, #fff); color: var(--foreground, #111); font-family: ui-sans-serif, system-ui, sans-serif; }
  body { padding: 1rem; box-sizing: border-box; }
  .stage { min-height: calc(100vh - 2rem); box-sizing: border-box; }
  html[data-zb-picking] [data-zb-hover] { outline: 1px dashed #6366f1; outline-offset: 1px; }
</style>
<script type="importmap">${inlineJson({ imports })}</script>
<script>(${bridge.toString()})(${inlineJson({ channel, setup })});</script>
</head>
<body>
<div class="stage" data-preview>${opener}${trigger}<${instance.tag} data-zb-instance data-zb-at="${escapeAttr(instance.at)}"${attrs}>${instance.html ?? ''}</${instance.tag}></div>
${modules.map((code) => `<script type="module" src="${escapeAttr(dataUrl(code))}"></script>`).join('\n')}
</body>
</html>`;
}
