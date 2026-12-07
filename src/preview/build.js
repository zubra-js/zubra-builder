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
import { importSpecifiers } from '../core/imports.js';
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
    .filter((element) => element !== doc.host && isUnder(element, doc.host) && !/^zb-/i.test(element.name) && !inRawText(element))
    .map((element) => ({ at: element.tag.nameRange.end, text: ` ${SOURCE_ATTRIBUTE}="${index}:${element.start}"` }))
    .sort((a, b) => b.at - a.at);
  let out = src;
  for (const mark of marks) out = out.slice(0, mark.at) + mark.text + out.slice(mark.at);
  return out;
}

/**
 * Elements whose content HTML reads as text: what looks like a tag inside one is text, so a mark
 * there would show up in the page (and can't be clicked anyway).
 */
const RAW_TEXT = new Set(['textarea', 'title', 'noscript', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);
const inRawText = (element) => {
  for (let e = element.parent; e; e = e.parent) if (RAW_TEXT.has(e.name.toLowerCase())) return true;
  return false;
};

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


/**
 * The bare specifier a project's own `.js` module gets in the preview's import map. A package's
 * script (`mypkg/helper.js`, from node_modules) gets its own prefix: it is never the folder's
 * `/mypkg/helper.js`.
 */
export const localSpecifier = (key) => (key.startsWith('/') ? `@builder-local${key}` : `@builder-package/${key}`);

/**
 * The relative `.js` modules a set of compiled modules import, from the workspace's other files
 * (`extras`, by key), followed transitively. Each specifier is rewritten to a bare one the
 * import map resolves. Returns `{ modules: [{ path, code }], locals: { specifier: code },
 * missing: [{ key, spec }] }`.
 */
export function localImports(modules, files, extras) {
  const locals = {};
  const missing = [];
  // The module's real static imports with a relative specifier (src/core/imports.js: not ones in
  // comments or strings), rewritten by position, last first.
  const rewrite = (code, from) => {
    let out = code;
    for (const { spec, start, end } of importSpecifiers(code).filter(({ spec }) => /^\.{1,2}\//.test(spec)).reverse()) {
      const key = resolveKey(from, spec);
      // `./x.js` from a `.zb` import: join merges it.
      if (isComponentModule(key, files)) continue;
      if (!(key in extras)) { missing.push({ key: from, spec }); continue; }
      if (!(localSpecifier(key) in locals)) {
        locals[localSpecifier(key)] = '';
        locals[localSpecifier(key)] = rewrite(extras[key], key);
      }
      out = `${out.slice(0, start)}${JSON.stringify(localSpecifier(key))}${out.slice(end)}`;
    }
    return out;
  };
  // Each module's imports resolve from its own file's key (a package's has no leading slash).
  return { modules: modules.map((module) => ({ ...module, code: rewrite(module.code, module.key ?? `/${module.path.replace(/\.js$/, '.zb')}`) })), locals, missing };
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
    compiled.push({ key, path: modulePath(key), code: response.output });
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
  // A package's component is merged too (its path is its specifier, `zubra-ui/components/x.js`),
  // but join keeps a bare import of it: drop that, as join drops the relative ones.
  const merged = new Set(modules.map(({ path }) => path));
  const dropMerged = (code) => code.replace(/^import\s+["']([^"'.][^"']*\.js)["'];?[ \t]*$/gm, (line, spec) => (merged.has(spec) ? '' : line));
  const joined = compiler.join('__builder/preview.js', modules.map(({ path, code }) => ({ path, code })));
  if (joined.ok) return [dropMerged(joined.output)];
  return modules
    .slice()
    .reverse()
    .map(({ code }) => dropMerged(code.replace(/^import\s+["']\.\.?\/[^"']+\.js["'];?[ \t]*$/gm, '')));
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
 * @param {object} options.instance what to render: `{ tag, at, attrs, props, html, opener, trigger,
 *   variants, frames }`. `variants`, when given, is `[{ name, values }]`: the preview adds an instance per
 *   value, with that prop set (an empty list says the component has none). `frames`, when given, is
 *   `[{ tag, at, props }]`, outermost first: the frames (the app's shell, its layouts) the router draws
 *   a page inside, each holding the next in its default slot, and the page in the innermost.
 * @param {object} options.assets `{ origin, runtime: { specifier: url }, styles: [url], imports: { specifier: url } }`
 * @param {string} options.channel a token the bridge puts on every message
 */
export function previewDocument({ modules, locals = {}, instance, assets, channel }) {
  // Nothing from the network beyond the Builder's own /__preview/ files (a path source: the rest
  // of the dev server, the Builder's source among it, isn't allowed), and nothing elsewhere: an
  // image URL could carry what the project's code read out to any server.
  const own = `${assets.origin}/__preview/`;
  const csp = [
    "default-src 'none'",
    `script-src 'unsafe-inline' data: ${own}`,
    `style-src 'unsafe-inline' ${own}`,
    `img-src ${own} data: blob:`,
    `font-src ${own} data:`,
    `media-src ${own} data: blob:`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
  const imports = { ...assets.runtime, ...assets.imports, ...Object.fromEntries(Object.entries(locals).map(([specifier, code]) => [specifier, dataUrl(code)])) };
  // A variant's `name` is its own: native radios (radio-group) with one name join one group across
  // every instance on the page, and only one of them could show its value.
  const attrsFor = (variant) => Object.entries(instance.attrs ?? {}).map(([name, value]) => ` ${name}="${escapeAttr(variant !== null && name === 'name' ? `${value}-v${variant}` : value)}"`).join('');
  const attrs = attrsFor(null);
  const opener = instance.opener ? `<button type="button" data-zb-open="">${escapeAttr(instance.opener.label ?? 'Open')}</button>` : '';
  const trigger = instance.trigger ? `<button type="button" data-zb-trigger>${escapeAttr(instance.trigger.label ?? 'Show')}</button>` : '';
  // Every variant: one more instance per value of each prop with a fixed set of values, each
  // marked as the component itself (a click on any of them selects it).
  const variants = (instance.variants ?? []).flatMap(({ name, values }) => values.map((value) => ({ name, value })));
  const element = (extra, variant = null) => `<${instance.tag}${extra} data-zb-at="${escapeAttr(instance.at)}"${attrsFor(variant)}>${instance.html ?? ''}</${instance.tag}>`;
  // A page inside its frames, as the router draws it: each frame's default slot holds the next.
  const frames = instance.frames ?? [];
  const framed = (inner) => frames.reduceRight((html, frame, i) => `<${frame.tag} data-zb-frame="${i}" data-zb-at="${escapeAttr(frame.at)}">${html}</${frame.tag}>`, inner);
  let index = 0;
  const gallery = !instance.variants ? ''
    : !instance.variants.length ? `<p class="variants-none" data-zb-variants>&lt;${instance.tag}&gt; has no variants: none of its props has a fixed set of values.</p>`
    : `<div class="variants" data-zb-variants>${instance.variants.map(({ name, values }) => `<section><h2>${escapeAttr(name)}</h2><div class="variant-row">${values.map((value) => `<figure>${instance.opener ? `<button type="button" data-zb-open="${index}">${escapeAttr(instance.opener.label ?? 'Open')}</button>` : ''}${element(` data-zb-variant="${index}"`, index++)}<figcaption>${escapeAttr(value === '' ? '(empty)' : value)}</figcaption></figure>`).join('')}</div></section>`).join('')}</div>`;
  const setup = {
    tag: instance.tag,
    props: instance.props ?? {},
    opener: Boolean(instance.opener),
    trigger: instance.trigger ? { event: instance.trigger.event, detail: instance.trigger.detail ?? null } : null,
    variants,
    frames: frames.map((frame) => ({ tag: frame.tag, props: frame.props ?? {} })),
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
  .variants { display: grid; gap: 1.25rem; margin-top: 1.5rem; padding-top: 1rem; border-top: 1px dashed #d4d4d8; }
  .variants h2 { margin: 0 0 0.5rem; font: 600 0.8rem ui-monospace, monospace; color: #71717a; }
  .variant-row { display: flex; flex-wrap: wrap; gap: 1rem 1.5rem; align-items: start; }
  .variant-row figure { margin: 0; display: grid; gap: 0.35rem; justify-items: start; }
  .variant-row figcaption, .variants-none { font: 0.75rem ui-monospace, monospace; color: #71717a; }
</style>
<script type="importmap">${inlineJson({ imports })}</script>
<script>(${bridge.toString()})(${inlineJson({ channel, setup })});</script>
</head>
<body>
<div class="stage" data-preview>${opener}${trigger}${framed(element(' data-zb-instance'))}${gallery}</div>
${modules.map((code) => `<script type="module" src="${escapeAttr(dataUrl(code))}"></script>`).join('\n')}
</body>
</html>`;
}
