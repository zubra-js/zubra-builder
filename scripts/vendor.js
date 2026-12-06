// The import map entries for packages a previewed component imports besides the runtime. Zubra
// UI's `combo-box` is the only one today (`@zag-js/combobox`, and `@zag-js/vanilla` through
// `@zubra/runtime/zag`). Each package, and each package it depends on, is mapped to its ES module
// entry (and each `exports` subpath to its file) under `/__preview/vendor/`.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The packages a preview may import, by name. Their dependencies are followed. */
export const PREVIEW_PACKAGES = ['@zag-js/vanilla', '@zag-js/combobox'];

const pick = (target) => {
  if (typeof target === 'string') return target;
  if (!target || typeof target !== 'object') return null;
  for (const condition of ['import', 'module', 'browser', 'default']) {
    const found = pick(target[condition]);
    if (found) return found;
  }
  return null;
};

let cached;
/** `{ imports: { specifier: url }, files: [package folder under node_modules] }`. */
export function vendorImports(root, prefix) {
  if (cached) return cached;
  const imports = {};
  const files = [];
  const seen = new Set();
  const visit = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    const dir = join(root, 'node_modules', name);
    const manifest = join(dir, 'package.json');
    if (!existsSync(manifest)) return;
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    files.push(name);
    const exports = typeof pkg.exports === 'object' && pkg.exports !== null && !Array.isArray(pkg.exports) && Object.keys(pkg.exports).some((key) => key.startsWith('.')) ? pkg.exports : { '.': pkg.exports ?? pkg.module ?? pkg.main ?? 'index.js' };
    for (const [subpath, target] of Object.entries(exports)) {
      if (subpath.includes('*')) continue;
      const file = pick(target);
      if (!file || !/\.m?js$/.test(file)) continue;
      imports[subpath === '.' ? name : `${name}/${subpath.replace(/^\.\//, '')}`] = `${prefix}${name}/${file.replace(/^\.\//, '')}`;
    }
    for (const dependency of Object.keys(pkg.dependencies ?? {})) visit(dependency);
  };
  for (const name of PREVIEW_PACKAGES) visit(name);
  cached = { imports, files };
  return cached;
}
