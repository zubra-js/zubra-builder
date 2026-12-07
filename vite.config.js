// The Builder's dev server: the Builder itself (its UI is Zubra UI's components, compiled by
// @zubra/unplugin), plus the few files the preview iframe loads from it.
//
// The preview runs at an opaque origin (a sandboxed srcdoc iframe), so its module requests are
// CORS requests from `null`. Only the folders below answer them (`Access-Control-Allow-Origin: *`).
// Vite's own routes (`/@fs/` among them) keep Vite's default CORS policy, which refuses that
// origin, so project code in the preview can't read the Builder's files (plan/decisions/0001).
import zubra from '@zubra/unplugin/vite';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { vendorImports } from './scripts/vendor.js';

const root = dirname(fileURLToPath(import.meta.url));
const packageDir = (name) => join(root, 'node_modules', ...name.split('/'));
const zubraUi = join(root, 'node_modules', 'zubra-ui');

/** Preview asset folders: URL prefix → folder on disk. */
const SERVED = {
  '/__preview/runtime/': join(packageDir('@zubra/runtime'), 'src'),
  '/__preview/theme/': join(zubraUi, 'themes'),
  '/__preview/vendor/': join(root, 'node_modules'),
  // The Builder's own demo content (image-gallery's placeholder photos).
  '/__preview/demo/': join(root, 'src', 'preview', 'demo'),
};

const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

/**
 * The demo styles Zubra UI's site gives its previews (`site/assets/site.css`): the stage, and the
 * placeholder classes the demos' slotted content uses (`.demo-box`, `.demo-chip`, ...).
 */
function demoCss() {
  const css = readFileSync(join(zubraUi, 'site', 'assets', 'site.css'), 'utf8');
  const between = (from, to) => {
    const start = css.indexOf(from);
    const end = css.indexOf(to, start + 1);
    return start >= 0 && end > start ? css.slice(start, end) : '';
  };
  return `/* From zubra-ui site/assets/site.css: the preview stage and the demos' content. */\n${between('/* ---- the preview stage', '/* ---- code')}\n${between("/* The demo's kanban cards", '/* ---- the themes page')}`;
}

/** Zubra UI's sources and index, for opening a component by name (`virtual:zubra-ui`). */
function zubraUiLibrary() {
  const dir = join(zubraUi, 'components');
  const sources = Object.fromEntries(readdirSync(dir).filter((name) => name.endsWith('.zb')).sort().map((name) => [`/components/${name}`, readFileSync(join(dir, name), 'utf8')]));
  const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const commit = /#([0-9a-f]{7,40})$/.exec(lock.packages?.['node_modules/zubra-ui']?.resolved ?? '')?.[1] ?? 'unknown';
  return `export const sources = ${JSON.stringify(sources)};\nexport const index = ${JSON.stringify(index)};\nexport const commit = ${JSON.stringify(commit)};\n`;
}

/**
 * The preview's import map entries for the runtime: every subpath `@zubra/runtime` exports, to its
 * development build (`src/`, which carries the DevTools hook).
 */
function runtimeImports(prefix) {
  const { exports } = JSON.parse(readFileSync(join(packageDir('@zubra/runtime'), 'package.json'), 'utf8'));
  const imports = {};
  for (const [subpath, target] of Object.entries(exports)) {
    const file = typeof target === 'string' ? target : target.default;
    if (typeof file !== 'string' || !file.startsWith('./src/')) continue;
    imports[subpath === '.' ? '@zubra/runtime' : `@zubra/runtime/${subpath.slice(2)}`] = `${prefix}${file.slice('./src/'.length)}`;
  }
  return imports;
}

/** Answer one `/__preview/` request. Throws on a malformed URL (the caller answers 400). */
function servePreviewAsset(url, response) {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Cache-Control', 'no-store');
  if (url.pathname === '/__preview/demo.css') {
    response.setHeader('Content-Type', 'text/css');
    response.end(demoCss());
    return;
  }
  const prefix = Object.keys(SERVED).find((p) => url.pathname.startsWith(p));
  const notFound = () => { response.statusCode = 404; response.end(); };
  if (!prefix) return notFound();
  const base = SERVED[prefix];
  const file = normalize(join(base, decodeURIComponent(url.pathname.slice(prefix.length))));
  // Only files inside the folder, and for vendor/ only the packages the import map names.
  const inside = file.startsWith(base + sep) && existsSync(file) && statSync(file).isFile();
  const allowed = prefix !== '/__preview/vendor/' || vendorImports(root, '/__preview/vendor/').files.some((dir) => file.startsWith(resolve(root, 'node_modules', dir) + sep));
  if (!inside || !allowed) return notFound();
  response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
  response.end(readFileSync(file));
}

function builderAssets() {
  const virtual = { 'virtual:zubra-ui': zubraUiLibrary, 'virtual:preview-imports': () => `export default ${JSON.stringify({ runtime: runtimeImports('/__preview/runtime/'), vendor: vendorImports(root, '/__preview/vendor/').imports })};` };
  return {
    name: 'zubra-builder-assets',
    resolveId: (id) => (id in virtual ? `\0${id}` : null),
    load: (id) => (id.startsWith('\0') && id.slice(1) in virtual ? virtual[id.slice(1)]() : null),
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url, 'http://builder');
        if (!url.pathname.startsWith('/__preview/')) return next();
        // Every answer here is made here: nothing reaches Vite's error page (with its stack and
        // paths) under a header that lets any origin read it.
        try {
          servePreviewAsset(url, response);
        } catch {
          response.statusCode = 400;
          response.end();
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [zubra({ dts: false, ssr: false, hydrate: false }), builderAssets()],
  // Always 5173 (or not at all): the helper sends its pairing link to this exact address.
  server: { port: 5173, strictPort: true },
  optimizeDeps: { exclude: ['@zubra/compiler'] },
  assetsInclude: ['**/*.wasm'],
});
