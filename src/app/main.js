// The Builder's controller. The page is two Zubra components, <builder-app> and
// <builder-inspector> (src/app/views/), built from Zubra UI: they show what this module gives them
// and report what the user does. This module owns the rest: the workspace (every change to a file
// goes through Workspace.edit, the path the tests drive), the preview, and the selection.
import 'zubra-ui/themes/default.css';
import './app.css';
import './views/builder-app.zb';
import { demos } from 'zubra-ui/site/demos.js';
import previewImports from 'virtual:preview-imports';
import { commit as libraryCommit, index as libraryIndex, sources as librarySources } from 'virtual:zubra-ui';
import { EditRefused } from '../core/edit.js';
import { propEdit, propsOf, resetEdit, valueFromInput } from '../core/props.js';
import { elementAtPath, lineColumn, pathOf, scan } from '../core/scanner.js';
import { Conflict, directoryStore, memoryStore } from '../core/stores.js';
import { Workspace } from '../core/workspace.js';
import { compilePreview, isJsx, previewDocument, previewModules, resolveKey } from '../preview/build.js';
import { loadCompiler } from './compiler.js';
import { inspectorRows } from './inspector.js';
import { instanceFor } from './instance.js';
import { usageOf, variantsOf } from './usage.js';

const app = document.querySelector('builder-app');

const state = {
  compiler: null,
  workspace: null,
  library: null, // the Zubra UI workspace, kept while a folder is open
  mode: null, // 'library' | 'folder'
  entry: null,
  keys: [],
  selection: null, // { path }
  picking: true,
  variants: false, // the preview also shows every variant of the component
  preview: null, // { entry, frame, channel, keys, ready, files }
  manifests: new Map(), // [key, text] → declaration
  devtools: null,
  errors: {}, // prop name → message, for the selected tag
  historyPressed: -Infinity, // when the pointer last went down on Undo or Redo
  inspecting: null, // { key, path, tag, props, host }: what the inspector's rows are for
  refreshes: 0, // each refresh's number: one that a later refresh overtook does nothing
};

/** The inspector, once <builder-app> has rendered it. */
const inspector = () => app.querySelector('builder-inspector');
const previewHost = () => app.querySelector('#preview-host');

const IMPORT = /\bimport\s+(?:[^'";]*?\sfrom\s+)?['"]([^'"]+\.zb(?:\.[jt]sx)?)['"]/g;
/** Relative imports of script modules (not components) in a component's or module's text. */
const SCRIPT_IMPORT = /\b(?:import\s*|(?:import|export)\s[^;'"]*?\bfrom\s*)['"](\.{1,2}\/[^'"]+\.m?js)['"]/g;

/** The `.js` and `.mjs` files the components import, followed transitively, by key. */
async function scriptsFor(files) {
  const extras = {};
  const visit = async (from, text) => {
    for (const match of text.matchAll(SCRIPT_IMPORT)) {
      const key = resolveKey(from, match[1]);
      if (key in extras || ['.zb', '.zb.tsx', '.zb.jsx'].some((ext) => key.replace(/\.js$/, ext) in files)) continue;
      // A package's own script is beside it in node_modules; the folder's file of the same path
      // is another file.
      const text = isPackageKey(key) ? await packageScript(key) : await state.workspace.read(key).catch(() => null);
      if (text === null) continue; // compilePreview reports it as a missing import
      extras[key] = text;
      await visit(key, text);
    }
  };
  for (const [key, text] of Object.entries(files)) await visit(key, text);
  return extras;
}

/** A byte-order mark (U+FEFF), which the compiler doesn't accept at the start of a file. */
const BOM = String.fromCharCode(0xfeff);

/** A package's component (`zubra-ui/components/x.zb`): keyed by its specifier, as the compiler loads it. */
const isPackageKey = (key) => !key.startsWith('/');

/**
 * A package's file, read for the preview only (never listed, edited or synced): from the opened
 * folder's own `node_modules` first, as the project would build it; for Zubra UI, from the
 * Builder's own copy when the folder has none installed. `null` if neither has it.
 */
async function packageFile(key) {
  state.packages ??= new Map();
  const id = `${state.mode}:${key}`;
  if (state.packages.has(id)) return state.packages.get(id);
  let text = null;
  if (state.mode === 'folder') {
    try { text = await state.workspace.store.read(`/node_modules/${key}`); } catch { /* not installed there */ }
  }
  const library = /^zubra-ui\/(components\/[^/]+\.zb)$/.exec(key);
  if (text === null && library) {
    text = librarySources[`/${library[1]}`] ?? null;
    if (text !== null && state.mode === 'folder') status(`${key} isn't in this folder's node_modules: the preview uses the Builder's Zubra UI (${libraryCommit}).`);
  }
  state.packages.set(id, text);
  return text;
}

/** A script beside a package's component (`mypkg/helper.js`): from the folder's node_modules only. */
async function packageScript(key) {
  if (state.mode !== 'folder') return null;
  try { return await state.workspace.store.read(`/node_modules/${key}`); } catch { return null; }
}

/** The entry and every component it imports, by key: the workspace's files, and packages' components. */
async function closure(entry) {
  const files = {};
  const known = new Set(state.keys);
  const visit = async (key) => {
    if (key in files) return;
    if (isPackageKey(key)) {
      const text = await packageFile(key);
      if (text === null) return; // compilePreview reports the import
      files[key] = text;
    } else {
      if (!known.has(key)) return;
      files[key] = await state.workspace.read(key);
    }
    if (isJsx(key)) return; // a JSX component's imports are its own business
    for (const match of files[key].matchAll(IMPORT)) await visit(match[1].startsWith('.') ? resolveKey(key, match[1]) : match[1]);
  };
  await visit(entry);
  return files;
}

function manifestOf(key, files) {
  if (!(key in files)) return null;
  const id = JSON.stringify([key, files[key]]);
  if (!state.manifests.has(id)) state.manifests.set(id, state.compiler.manifest(key, files).declaration);
  return state.manifests.get(id);
}

function status(message, tone = 'neutral') {
  app.status = message;
  app.tone = tone;
}

function syncButtons() {
  app.canUndo = Boolean(state.workspace?.canUndo);
  app.canRedo = Boolean(state.workspace?.canRedo);
  app.library = state.mode === 'library';
}

function placeholder(heading, text) {
  const note = document.createElement('empty-state');
  note.heading = heading;
  note.textContent = text;
  previewHost().replaceChildren(note);
}

/** Compile the entry and what it imports, and put it in a fresh sandboxed iframe. */
async function refresh() {
  if (!state.entry) return syncButtons();
  const entry = state.entry;
  const workspace = state.workspace;
  // Reads take time (a folder is on disk): when another file was opened, or another refresh
  // started, in the meantime, that refresh shows what is current and this one stops.
  const number = ++state.refreshes;
  const overtaken = () => number !== state.refreshes || state.entry !== entry || state.workspace !== workspace;
  // Files another editor changed since the Builder read them: take their text as it is now.
  for (const key of Object.keys(await closure(entry))) {
    if (!isPackageKey(key) && await workspace.sync(key)) status(`${key} changed outside the Builder; it's shown as it is now.`);
  }
  syncButtons();
  const files = await closure(entry);
  const extras = await scriptsFor(files);
  if (overtaken()) return;
  const compiled = compilePreview(state.compiler, files, entry, extras);
  app.problems = compiled.ok ? '' : compiled.diagnostics.map((d) => `${d.file ?? ''}:${d.line}:${d.column} ${d.code} ${d.message}`).join('\n');
  if (!compiled.ok) {
    // Never leave the previous file's preview up under this one.
    state.preview = null;
    const bom = files[entry].startsWith(BOM) ? ' It starts with a byte-order mark, which the compiler doesn\'t accept: save it as UTF-8 without one.' : '';
    const props = manifestOf(entry, files) ? ' Its props can still be edited.' : ' Edit it in your editor; the Builder previews it once it compiles.';
    placeholder('No preview', `${entry} doesn't compile as it is; the problems are above.${bom}${props}`);
    return showSelection();
  }
  const doc = scan(files[entry]);
  const origin = location.origin;
  const channel = crypto.randomUUID();
  const absolute = (map) => Object.fromEntries(Object.entries(map).map(([spec, url]) => [spec, origin + url]));
  const srcdoc = previewDocument({
    modules: previewModules(state.compiler, compiled.modules),
    locals: compiled.locals,
    instance: { ...instanceFor(doc, demos[doc.host?.name]), variants: state.variants ? variantsOf(propsOf(manifestOf(entry, files))) : null },
    assets: { origin, runtime: absolute(previewImports.runtime), styles: [`${origin}/__preview/theme/default.css`, `${origin}/__preview/demo.css`], imports: absolute(previewImports.vendor) },
    channel,
  });
  const frame = document.createElement('iframe');
  // Scripts only: no allow-same-origin, so the preview runs at an opaque origin and reaches the
  // Builder by postMessage alone (plan/decisions/0001, decision 5).
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('title', `Preview of ${entry}`);
  frame.id = 'preview';
  frame.srcdoc = srcdoc;
  const preview = { entry, frame, channel, keys: compiled.keys, ready: false, files, loads: 0 };
  // A second load means the preview navigated away from the document the Builder wrote (and its
  // Content Security Policy): stop listening to it.
  frame.addEventListener('load', () => {
    preview.loads++;
    if (preview.loads > 1 && state.preview === preview) {
      state.preview = null;
      delete frame.dataset.ready;
      status('The preview left the page the Builder made for it, so the Builder stopped listening to it. Edit or reopen the file to preview it again.', 'danger');
    }
  });
  state.preview = preview;
  previewHost().replaceChildren(frame);
  await showSelection();
}

function post(message) {
  state.preview?.frame.contentWindow?.postMessage(message, '*');
}

/** Messages from the preview: only from its own window, on its channel, in the shapes we know. */
addEventListener('message', async (event) => {
  const preview = state.preview;
  if (!preview || event.source !== preview.frame.contentWindow) return;
  const data = event.data;
  if (typeof data !== 'object' || data === null || data.channel !== preview.channel) return;
  if (data.zb === 'ready') {
    preview.ready = true;
    preview.frame.dataset.ready = '';
    post({ zb: 'mode', picking: state.picking });
    highlight();
  } else if (data.zb === 'error') {
    status(`The preview reported an error: ${String(data.message).slice(0, 300)}`, 'danger');
  } else if (data.zb === 'select') {
    // A click in the preview while picking. The preview isn't being used then (the bridge takes
    // every click), so the Builder takes the keyboard focus back: Ctrl+Z after a click is the
    // Builder's. The preview can never ask for an undo itself: it runs the project's code.
    if (document.activeElement === preview.frame) previewHost().focus({ preventScroll: true });
    if (preview.entry !== state.entry || !Array.isArray(data.chain) || data.chain.length > 64) return;
    const marks = data.chain.filter((at) => typeof at === 'string' && /^\d+:\d+$/.test(at)).map((at) => at.split(':').map(Number));
    // The innermost mark in the opened file: a tag written in that file. (Marks from other files
    // are the insides of the components it uses.)
    const mark = marks.find(([file]) => file === 0);
    if (!mark) return;
    // Marks are offsets in the text this preview was built from.
    const doc = scan(preview.files[preview.entry]);
    const element = doc.elements.find((e) => e.start === mark[1]);
    if (!element) return;
    state.selection = { path: pathOf(doc, element) };
    state.errors = {};
    const devtools = data.devtools && typeof data.devtools === 'object' ? data.devtools : null;
    state.devtools = devtools?.component ? { tag: String(devtools.component.tag), file: String(devtools.component.file), line: Number(devtools.component.at?.line) || null } : null;
    await showSelection();
  }
});

function highlight() {
  if (!state.preview?.ready || !state.selection) return;
  const doc = scan(state.workspace.files.get(state.entry));
  const element = elementAtPath(doc, state.selection.path);
  post({ zb: 'highlight', at: element ? `0:${element.start}` : null });
}

/** The inspector, for the selected tag (re-found by its path after every edit). */
async function showSelection() {
  const view = inspector();
  if (!state.entry || !view) return;
  const text = await state.workspace.read(state.entry);
  const doc = scan(text);
  // How to use the opened component, whatever is selected in it.
  const usage = usageOf({ key: state.entry, tag: doc.host?.name, library: state.mode === 'library' });
  Object.assign(view, { usage: usage.snippet, install: usage.install, usageFrom: usage.from });
  const element = state.selection ? elementAtPath(doc, state.selection.path) : null;
  if (!element) {
    state.inspecting = null;
    Object.assign(view, { heading: 'Nothing selected', location: 'Click an element in the preview.', file: '', line: 0, tag: '', rows: [], note: '' });
    return;
  }
  const at = lineColumn(text, element.start);
  // Editors don't count a byte-order mark as a column.
  const { line, column } = { line: at.line, column: at.line === 1 && text.startsWith(BOM) ? at.column - 1 : at.column };
  const devtools = state.devtools ? ` · DevTools: <${state.devtools.tag}> in ${state.devtools.file}${state.devtools.line ? `:${state.devtools.line}` : ''}` : '';
  Object.assign(view, { heading: `<${element.name}>`, location: `${state.entry}:${line}:${column}${devtools}`, file: state.entry, line, tag: element.name });
  highlight();
  const files = state.preview?.entry === state.entry ? state.preview.files : await closure(state.entry);
  const host = element === doc.host;
  let key = host ? state.entry : null;
  if (!host) {
    for (const candidate of Object.keys(files)) {
      if (manifestOf(candidate, files)?.tagName?.toLowerCase() === element.name.toLowerCase()) key = candidate;
    }
  }
  const declaration = key ? manifestOf(key, files) : null;
  if (!declaration) {
    state.inspecting = null;
    view.rows = [];
    view.note = host ? 'The compiler can\'t read this file\'s props until it compiles.'
      : element.name.includes('-') ? `<${element.name}> isn't a component this file imports, so the Builder has no props for it.`
      : 'A plain element. The inspector edits the props of components.';
    return;
  }
  view.note = '';
  view.rows = inspectorRows(doc, element, propsOf(declaration), host, state.errors);
  view.dataset.host = host ? 'true' : 'false';
  state.inspecting = { workspace: state.workspace, key: state.entry, path: state.selection.path, tag: element.name, props: propsOf(declaration), host };
}

/**
 * The edit for a committed control, for the tag the inspector showed when it was committed. Edits
 * wait their turn, and the selection may move meanwhile: the edit still goes to that tag, and is
 * refused if the tag at that place is no longer the one shown.
 */
function onTag(target, change) {
  return (current) => {
    const element = elementAtPath(current, target.path);
    if (!element || element.name !== target.tag) throw new EditRefused(`<${target.tag}> is no longer where it was in ${target.key}; select it again`);
    return change(current, element);
  };
}

/** A control was committed in the inspector: check the value, then edit. */
async function onPropEdit({ name, input }) {
  const target = state.inspecting;
  const prop = target?.props.find((p) => p.name === name);
  if (!prop) return;
  const { host } = target;
  // A text field is committed when it's left. When it's left because Undo or Redo is being
  // pressed, what was typed is dropped: the history step is what was asked for.
  if (['text', 'number', 'literal'].includes(prop.control) && performance.now() - state.historyPressed < 1000) {
    status(`Dropped the unsaved ${name} field for the undo or redo.`);
    return showSelection();
  }
  const parsed = valueFromInput(prop, input);
  if (parsed.error) {
    state.errors = { ...state.errors, [name]: `Expected ${parsed.error}` };
    return showSelection();
  }
  state.errors = {};
  await edit(target, name, onTag(target, (current, element) => propEdit(current, element, prop, parsed.value, { host })));
}

async function onPropReset(name) {
  const target = state.inspecting;
  const prop = target?.props.find((p) => p.name === name);
  if (prop) await edit(target, `reset ${name}`, onTag(target, (current, element) => resetEdit(current, element, prop)));
}

const changedLines = (before, after) => {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return Math.max(a.length, b.length) - start - end;
};

async function edit({ workspace, key }, label, make) {
  // The file this edit is for, in its workspace, even if another file is opened while it is written.
  try {
    const result = await workspace.edit(key, make, label);
    if (!result.changed) status('No change.');
    else {
      const lines = changedLines(result.before, result.after);
      const where = workspace === state.library ? ' in the in-memory copy (Save as… keeps it)' : '';
      status(`Wrote ${key}${where}: ${label}, ${lines} line${lines === 1 ? '' : 's'} changed${result.formatted ? ', laid out by zubra fmt' : ''}.`, 'success');
    }
  } catch (error) {
    if (error instanceof Conflict) {
      status(`${error.message}. Reloaded it.`, 'danger');
      await workspace.reload(key);
    } else if (error instanceof EditRefused) status(`Not written: ${error.message}`, 'danger');
    else { status(`Not written: ${error.message}`, 'danger'); console.error(error); }
  }
  if (state.workspace === workspace && state.entry === key) await refresh();
  else syncButtons();
}

async function history(direction) {
  if (!state.workspace) return;
  try {
    const step = await state.workspace[direction]();
    if (step) status(`${direction === 'undo' ? 'Undid' : 'Redid'} ${step.label} in ${step.key}.`);
  } catch (error) {
    if (error instanceof Conflict) {
      status(`${error.message}. Reloaded it; its undo history is gone.`, 'danger');
      await state.workspace.reload(error.key);
    } else status(`Couldn't ${direction}: ${error.message}`, 'danger');
  }
  await refresh();
}
const undo = () => history('undo');
const redo = () => history('redo');

/**
 * Open a Zubra UI component by name: an in-memory copy of the library, edited like any file. The
 * copy and its history are kept while a folder is open, and come back with it.
 */
async function openLibrary(name) {
  const key = `/components/${name}.zb`;
  if (!(key in librarySources)) throw new Error(`no Zubra UI component ${name}`);
  state.library ??= new Workspace({ compiler: state.compiler, store: memoryStore(librarySources, { name: `Zubra UI ${libraryCommit}` }) });
  if (state.workspace !== state.library) {
    state.workspace = state.library;
    state.keys = await state.workspace.keys();
    state.mode = 'library';
    app.files = [];
  }
  app.heading = `Zubra UI · ${name}`;
  app.component = name;
  await openFile(key);
}

/** Whether the in-memory Zubra UI copy holds an edit (one not undone). */
const libraryChanged = () => Boolean(state.library) && [...state.library.files].some(([key, text]) => text !== librarySources[key]);

/** Open a folder: any FileSystemDirectoryHandle (from showDirectoryPicker, or the tests'). */
async function openDirectory(handle) {
  state.workspace = new Workspace({ compiler: state.compiler, store: directoryStore(handle) });
  state.packages = new Map(); // packages are read from each folder's own node_modules
  state.keys = await state.workspace.keys();
  state.mode = 'folder';
  app.heading = handle.name;
  app.component = '';
  app.files = treeOf(state.keys);
  app.expanded = state.keys.flatMap((key) => key.split('/').slice(1, -1).map((_, i, parts) => `/${parts.slice(0, i + 1).join('/')}`));
  const editable = state.keys.filter((key) => !isJsx(key));
  if (editable.length) await openFile(await firstFile(editable));
  else status('No .zb files in that folder.');
}

/** The file to open first: one no other file imports (a page or an outer component). */
async function firstFile(keys) {
  const imported = new Set();
  for (const key of keys) for (const match of (await state.workspace.read(key)).matchAll(IMPORT)) if (match[1].startsWith('.')) imported.add(resolveKey(key, match[1]));
  return keys.find((key) => !imported.has(key)) ?? keys[0];
}

function treeOf(keys) {
  const root = [];
  for (const key of keys) {
    const parts = key.split('/').slice(1);
    let list = root;
    parts.forEach((part, i) => {
      const id = `/${parts.slice(0, i + 1).join('/')}`;
      let node = list.find((item) => item.id === id);
      if (!node) {
        node = { id, label: part, ...(i < parts.length - 1 ? { children: [] } : {}) };
        list.push(node);
      }
      list = node.children ?? [];
    });
  }
  return root;
}

async function openFile(key) {
  if (isJsx(key)) {
    app.current = state.entry ?? '';
    status(`${key} is a JSX component: the Builder previews it where it's used, and leaves editing it to your editor.`);
    return;
  }
  state.entry = key;
  state.selection = null;
  state.devtools = null;
  state.errors = {};
  if (state.mode === 'folder') app.current = key;
  status(`Opened ${key}.`);
  // Select the component itself, so its props are there to edit straight away.
  const doc = scan(await state.workspace.read(key));
  if (doc.host) state.selection = { path: pathOf(doc, doc.host) };
  await refresh();
}

async function saveAs() {
  if (state.mode !== 'library' || !state.entry) return;
  const name = state.entry.split('/').at(-1);
  const handle = await showSaveFilePicker({ suggestedName: name, types: [{ description: 'Zubra component', accept: { 'text/plain': ['.zb'] } }] });
  const writable = await handle.createWritable();
  await writable.write(await state.workspace.read(state.entry));
  await writable.close();
  status(`Saved a copy as ${handle.name}.`, 'success');
}

function wire() {
  app.components = libraryIndex.components.map((component) => ({ value: component.name, label: component.name })).sort((a, b) => a.label.localeCompare(b.label));
  app.addEventListener('componentopen', (event) => openLibrary(event.detail));
  app.addEventListener('folderopen', async () => {
    if (!('showDirectoryPicker' in window)) { status('Opening a folder needs the File System Access API (Chrome, Edge).', 'danger'); return; }
    try { await openDirectory(await showDirectoryPicker({ mode: 'readwrite' })); } catch (error) { if (error.name !== 'AbortError') status(error.message, 'danger'); }
  });
  app.addEventListener('fileopen', (event) => { if (typeof event.detail === 'string' && state.keys.includes(event.detail) && event.detail !== state.entry) openFile(event.detail); });
  app.addEventListener('historypress', () => { state.historyPressed = performance.now(); });
  app.addEventListener('undo', undo);
  app.addEventListener('redo', redo);
  app.addEventListener('saveas', () => saveAs().catch((error) => error.name !== 'AbortError' && status(error.message, 'danger')));
  app.addEventListener('pickingchange', (event) => {
    state.picking = Boolean(event.detail);
    post({ zb: 'mode', picking: state.picking });
  });
  app.addEventListener('variantschange', (event) => {
    state.variants = Boolean(event.detail);
    refresh();
  });
  // Edits to the Zubra UI copy live only in this page: leaving it asks first.
  addEventListener('beforeunload', (event) => {
    if (libraryChanged()) event.preventDefault();
  });
  // Focusable, so that a click in the preview can give the focus back to the Builder.
  previewHost().tabIndex = -1;
  app.addEventListener('propedit', (event) => onPropEdit(event.detail));
  app.addEventListener('propreset', (event) => onPropReset(event.detail));
  addEventListener('keydown', (event) => {
    const typing = event.composedPath().some((node) => node instanceof HTMLElement && (node.isContentEditable || /^(input|textarea|select)$/i.test(node.tagName)));
    if (typing || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'z' && !event.shiftKey) { event.preventDefault(); undo(); }
    else if ((key === 'z' && event.shiftKey) || key === 'y') { event.preventDefault(); redo(); }
  });
  placeholder('Open a component', 'Pick a Zubra UI component above, or open a folder of .zb files. The Builder shows it running, and every change you make is a readable edit to its file.');
}

/** For the browser tests and the console: the Builder's own window only (the preview can't reach it). */
window.zubraBuilder = {
  ready: (async () => {
    state.compiler = await loadCompiler();
    await customElements.whenDefined('builder-app');
    await customElements.whenDefined('builder-inspector');
    wire();
    document.documentElement.dataset.ready = '';
  })(),
  openLibrary: (name) => openLibrary(name),
  openDirectory: (handle) => openDirectory(handle),
  state: () => ({ mode: state.mode, entry: state.entry, selection: state.selection, canUndo: Boolean(state.workspace?.canUndo), canRedo: Boolean(state.workspace?.canRedo), text: state.entry ? state.workspace.files.get(state.entry) : null }),
};
