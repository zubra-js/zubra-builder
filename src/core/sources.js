// A project's files, as the person sees them right now: what the preview compiles, what the
// Workbench shows, what an edit's check compiles against. One module, so the rules live in one
// place:
//
// - a file's text is what was typed and not saved yet (a draft), else what the workspace holds;
// - a component's imports are followed: the workspace's files; a package's components from the
//   folder's own node_modules, else, for Zubra UI, the Builder's copy; a file added to the folder
//   since it was opened is found when something imports it;
// - a component's scripts (`./words.js`) are read fresh each time (the Builder never edits one, so
//   another editor's change must show); a package's from its node_modules folder;
// - the files that use a component, directly or through others.
//
// Its dependencies are the workspace and its store (in the tests, memoryStore), and the Builder's
// Zubra UI (`library`). Pure otherwise: no DOM.
import { importersIn, importSpecifiers, zbImports } from './imports.js';
import { COMPONENT_FILE } from './stores.js';
import { isJsx, resolveKey } from '../preview/build.js';

const COMPONENT_SPEC = /\.zb(?:\.[jt]sx)?$/;
const isScriptSpec = (spec) => /^\.{1,2}\//.test(spec) && /\.m?js$/.test(spec);
/** A package's component or script is keyed by its specifier (`zubra-ui/components/x.zb`), as the compiler loads it. */
const isPackageKey = (key) => !key.startsWith('/');

/**
 * `workspace`: the Workspace (core/workspace.js) holding the files; `store`: its store (folder or
 * memory). `keys`: the component files listed when the folder was opened. `folder`: whether it is
 * a folder (packages come from its node_modules) or the Zubra UI library. `library`: the Builder's
 * Zubra UI, `{ sources: { '/components/x.zb': text }, commit }`. `onAdded(key)`: told when a file
 * added since is found.
 */
export function createSources({ workspace, store, keys = [], folder = true, library = { sources: {}, commit: '' }, onAdded = () => {} }) {
  const drafts = new Map();
  const listed = new Set(keys);
  const packages = new Map();
  const notes = [];

  const importsOf = (key, text) => (isJsx(key) ? [] : /\.zb$/.test(key) ? zbImports(text) : importSpecifiers(text)).map((found) => found.spec);

  async function packageFile(key) {
    if (packages.has(key)) return packages.get(key);
    let text = null;
    if (folder) {
      try { text = await store.read(`/node_modules/${key}`); } catch { /* not installed there */ }
    }
    const fromLibrary = /^zubra-ui\/(components\/[^/]+\.zb)$/.exec(key);
    if (text === null && fromLibrary) {
      text = library.sources[`/${fromLibrary[1]}`] ?? null;
      if (text !== null && folder) notes.push(`${key} isn't in this folder's node_modules: the preview uses the Builder's Zubra UI (${library.commit}).`);
    }
    packages.set(key, text);
    return text;
  }

  /** Whether `key`, a component file not listed, has been added to the folder since. */
  async function found(key) {
    if (!folder || !COMPONENT_FILE.test(key)) return false;
    try { await store.read(key); } catch { return false; }
    listed.add(key);
    onAdded(key);
    return true;
  }

  const sources = {
    /** The text as the person sees it: their draft, else the file. */
    async text(key) {
      return drafts.has(key) ? drafts.get(key) : workspace.read(key);
    },
    /** Keep `text` as `key`'s draft (typed, not saved), or drop it (null, or the saved text). */
    draft(key, text) {
      if (text === null || text === workspace.held(key)) drafts.delete(key);
      else drafts.set(key, text);
    },
    /** The keys with a draft. */
    drafts: () => [...drafts.keys()],
    /** The saved text of a file the workspace holds, or undefined. */
    saved: (key) => workspace.held(key),
    /** The component files known: listed when opened, and any found since. */
    keys: () => [...listed].sort(),
    /** Forget the list and take a new one (the folder was listed again). */
    relist(newKeys) {
      listed.clear();
      for (const key of newKeys) listed.add(key);
      packages.clear();
    },
    /** Notes for the person (a package taken from the Builder's Zubra UI); each said once. */
    takeNotes: () => notes.splice(0),

    /**
     * Component `entry` and every component it imports, by key, as the person sees them. A file
     * that can't be read is left out (the compiler then reports the import), except `entry`
     * itself and a file that is gone, which throw (the caller decides).
     */
    async closure(entry) {
      const files = {};
      const visit = async (key) => {
        if (key in files) return;
        if (isPackageKey(key)) {
          const text = await packageFile(key);
          if (text === null) return;
          files[key] = text;
        } else {
          if (!listed.has(key) && !(await found(key))) return;
          try {
            files[key] = await sources.text(key);
          } catch (error) {
            if (key === entry || error?.name === 'NotFoundError') throw error;
            return;
          }
        }
        for (const spec of importsOf(key, files[key]).filter((s) => COMPONENT_SPEC.test(s))) await visit(spec.startsWith('.') ? resolveKey(key, spec) : spec);
      };
      await visit(entry);
      return files;
    },

    /**
     * The `.js` and `.mjs` files the components in `files` import, followed through each other,
     * by key: read from the store each time; a package's from its node_modules folder.
     */
    async scripts(files) {
      const extras = {};
      const visit = async (from, text) => {
        for (const spec of importsOf(from, text).filter(isScriptSpec)) {
          const key = resolveKey(from, spec);
          if (key in extras || ['.zb', '.zb.tsx', '.zb.jsx'].some((ext) => key.replace(/\.js$/, ext) in files)) continue;
          let script = null;
          try {
            script = isPackageKey(key) ? (folder ? await store.read(`/node_modules/${key}`) : null) : await store.read(key);
          } catch { script = null; }
          if (script === null) continue; // compilePreview reports the import
          extras[key] = script;
          await visit(key, script);
        }
      };
      for (const [key, text] of Object.entries(files)) await visit(key, text);
      return extras;
    },

    /** The component files that use `key`, directly or through others. */
    async importers(key) {
      const texts = {};
      const all = folder ? sources.keys() : Object.keys(library.sources);
      for (const k of all) {
        if (!/\.zb$/.test(k)) continue;
        try { texts[k] = await sources.text(k); } catch { /* unreadable: not checked */ }
      }
      return importersIn(texts, key, resolveKey);
    },
  };
  return sources;
}
