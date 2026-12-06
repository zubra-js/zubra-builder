// The Builder's page: open a component (by name, from Zubra UI) or a folder of `.zb` files, show
// it running in a sandboxed preview, select an element there, edit its props, undo and redo.
//
// Everything that changes a file goes through `Workspace.edit` (src/core/workspace.js), the same
// path the tests drive.
import 'zubra-ui/themes/default.css';
import './app.css';
import 'zubra-ui/components/action-button.zb';
import 'zubra-ui/components/alert-banner.zb';
import 'zubra-ui/components/empty-state.zb';
import 'zubra-ui/components/select-field.zb';
import 'zubra-ui/components/status-badge.zb';
import 'zubra-ui/components/text-field.zb';
import 'zubra-ui/components/toggle-switch.zb';
import 'zubra-ui/components/tool-bar.zb';
import 'zubra-ui/components/tree-view.zb';
import { demos } from 'zubra-ui/site/demos.js';
import previewImports from 'virtual:preview-imports';
import { commit as libraryCommit, index as libraryIndex, sources as librarySources } from 'virtual:zubra-ui';
import { EditRefused } from '../core/edit.js';
import { propEdit, propsOf, resetEdit } from '../core/props.js';
import { elementAtPath, lineColumn, pathOf, scan } from '../core/scanner.js';
import { Conflict, directoryStore, memoryStore } from '../core/stores.js';
import { Workspace } from '../core/workspace.js';
import { compilePreview, previewDocument, previewModules, resolveKey } from '../preview/build.js';
import { loadCompiler } from './compiler.js';
import { renderInspector } from './inspector.js';
import { instanceFor } from './instance.js';

const $ = (selector) => document.querySelector(selector);
const ui = {
  component: $('#component'),
  openFolder: $('#open-folder'),
  undo: $('#undo'),
  redo: $('#redo'),
  picking: $('#picking'),
  saveAs: $('#save-as'),
  files: $('#files'),
  filesPane: $('#files-pane'),
  previewHost: $('#preview-host'),
  status: $('#status'),
  problems: $('#problems'),
  selected: $('#selected'),
  where: $('#where'),
  props: $('#props'),
  title: $('#title'),
};

const state = {
  compiler: null,
  workspace: null,
  mode: null, // 'library' | 'folder'
  entry: null,
  keys: [],
  selection: null, // { path }
  picking: true,
  preview: null, // { frame, channel, keys, ready }
  manifests: new Map(), // text → declaration
  devtools: null,
};

const IMPORT = /\bimport\s+(?:[^'";]*?\sfrom\s+)?['"]([^'"]+\.zb)['"]/g;
/** Relative imports of script modules (not `.zb`) in a component's or module's text. */
const SCRIPT_IMPORT = /\b(?:import\s*|(?:import|export)\s[^;'"]*?\bfrom\s*)['"](\.{1,2}\/[^'"]+\.m?js)['"]/g;

/** The `.js` and `.mjs` files the components import, followed transitively, by key. */
async function scriptsFor(files) {
  const extras = {};
  const visit = async (from, text) => {
    for (const match of text.matchAll(SCRIPT_IMPORT)) {
      const key = resolveKey(from, match[1]);
      if (key in extras || key.replace(/\.js$/, '.zb') in files) continue;
      try {
        extras[key] = await state.workspace.read(key);
      } catch {
        continue; // compilePreview reports it as a missing import
      }
      await visit(key, extras[key]);
    }
  };
  for (const [key, text] of Object.entries(files)) await visit(key, text);
  return extras;
}

/** The entry and every `.zb` it imports that the workspace has, by key. */
async function closure(entry) {
  const files = {};
  const known = new Set(state.keys);
  const visit = async (key) => {
    if (key in files || !known.has(key)) return;
    files[key] = await state.workspace.read(key);
    for (const match of files[key].matchAll(IMPORT)) if (match[1].startsWith('.')) await visit(resolveKey(key, match[1]));
  };
  await visit(entry);
  return files;
}

function manifestOf(key, files) {
  const text = files[key];
  if (!state.manifests.has(text)) state.manifests.set(text, state.compiler.manifest(key, files).declaration);
  return state.manifests.get(text);
}

function status(message, tone = 'neutral') {
  ui.status.textContent = message;
  ui.status.dataset.tone = tone;
}

function showProblems(diagnostics) {
  if (!diagnostics?.length) { ui.problems.hidden = true; ui.problems.textContent = ''; return; }
  ui.problems.hidden = false;
  ui.problems.heading = 'The compiler refused the file';
  ui.problems.textContent = diagnostics.map((d) => `${d.file ?? ''}:${d.line}:${d.column} ${d.code} ${d.message}`).join('\n');
}

function syncButtons() {
  ui.undo.disabled = !state.workspace?.canUndo;
  ui.redo.disabled = !state.workspace?.canRedo;
  ui.saveAs.hidden = state.mode !== 'library';
}

/** Compile the entry and what it imports, and put it in a fresh sandboxed iframe. */
async function refresh() {
  syncButtons();
  if (!state.entry) return;
  const files = await closure(state.entry);
  const compiled = compilePreview(state.compiler, files, state.entry, await scriptsFor(files));
  showProblems(compiled.ok ? [] : compiled.diagnostics);
  if (!compiled.ok) return;
  const doc = scan(files[state.entry]);
  const origin = location.origin;
  const channel = crypto.randomUUID();
  const absolute = (map) => Object.fromEntries(Object.entries(map).map(([spec, url]) => [spec, origin + url]));
  const srcdoc = previewDocument({
    modules: previewModules(state.compiler, compiled.modules),
    locals: compiled.locals,
    instance: instanceFor(doc, demos[doc.host?.name]),
    assets: { origin, runtime: absolute(previewImports.runtime), styles: [`${origin}/__preview/theme/default.css`, `${origin}/__preview/demo.css`], imports: absolute(previewImports.vendor) },
    channel,
  });
  const frame = document.createElement('iframe');
  // Scripts only: no allow-same-origin, so the preview runs at an opaque origin and reaches the
  // Builder by postMessage alone (plan/decisions/0001, decision 5).
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('title', `Preview of ${state.entry}`);
  frame.id = 'preview';
  frame.srcdoc = srcdoc;
  const preview = { frame, channel, keys: compiled.keys, ready: false, files, loads: 0 };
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
  ui.previewHost.replaceChildren(frame);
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
    if (!Array.isArray(data.chain) || data.chain.length > 64) return;
    const marks = data.chain.filter((at) => typeof at === 'string' && /^\d+:\d+$/.test(at)).map((at) => at.split(':').map(Number));
    // The innermost mark in the opened file: a tag written in that file. (Marks from other files
    // are the insides of the components it uses.)
    const mark = marks.find(([file]) => file === 0);
    if (!mark) return;
    // Marks are offsets in the text this preview was built from.
    const doc = scan(preview.files[state.entry]);
    const element = doc.elements.find((e) => e.start === mark[1]);
    if (!element) return;
    state.selection = { path: pathOf(doc, element) };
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
  if (!state.entry) return;
  const text = await state.workspace.read(state.entry);
  const doc = scan(text);
  const element = state.selection ? elementAtPath(doc, state.selection.path) : null;
  if (!element) {
    ui.selected.textContent = 'Nothing selected';
    ui.where.textContent = 'Click an element in the preview.';
    ui.props.replaceChildren();
    delete ui.props.dataset.for;
    return;
  }
  const { line, column } = lineColumn(text, element.start);
  ui.selected.textContent = `<${element.name}>`;
  const devtools = state.devtools ? ` · DevTools: <${state.devtools.tag}> in ${state.devtools.file}${state.devtools.line ? `:${state.devtools.line}` : ''}` : '';
  ui.where.textContent = `${state.entry}:${line}:${column}${devtools}`;
  ui.where.dataset.file = state.entry;
  ui.where.dataset.line = String(line);
  ui.props.dataset.for = element.name;
  highlight();
  const files = state.preview?.files ?? (await closure(state.entry));
  const host = element === doc.host;
  let key = host ? state.entry : null;
  if (!host) {
    for (const candidate of Object.keys(files)) {
      const declaration = manifestOf(candidate, files);
      if (declaration?.tagName?.toLowerCase() === element.name.toLowerCase()) key = candidate;
    }
  }
  if (!key) {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = element.name.includes('-') ? `<${element.name}> isn't a component this file imports, so the Builder has no props for it.` : 'A plain element. The inspector edits the props of components.';
    ui.props.replaceChildren(note);
    return;
  }
  const props = propsOf(manifestOf(key, files));
  renderInspector(ui.props, {
    doc,
    element,
    props,
    host,
    onEdit: (prop, value) => edit(`${prop.name}`, (current) => propEdit(current, elementAtPath(current, state.selection.path), prop, value, { host })),
    onReset: (prop) => edit(`reset ${prop.name}`, (current) => resetEdit(current, elementAtPath(current, state.selection.path), prop)),
  });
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

async function edit(label, make) {
  try {
    const result = await state.workspace.edit(state.entry, make, label);
    if (!result.changed) status('No change.');
    else {
      const lines = changedLines(result.before, result.after);
      status(`Wrote ${state.entry}: ${label}, ${lines} line${lines === 1 ? '' : 's'} changed${result.formatted ? ', laid out by zubra fmt' : ''}.`, 'success');
    }
  } catch (error) {
    if (error instanceof Conflict) {
      status(`${error.message}. Reloaded it.`, 'danger');
      await state.workspace.reload(state.entry);
    } else if (error instanceof EditRefused) status(`Not written: ${error.message}`, 'danger');
    else { status(`Not written: ${error.message}`, 'danger'); console.error(error); }
  }
  await refresh();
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

/** Open a Zubra UI component by name: an in-memory copy of the library, edited like any file. */
async function openLibrary(name) {
  const key = `/components/${name}.zb`;
  if (!(key in librarySources)) throw new Error(`no Zubra UI component ${name}`);
  if (state.mode !== 'library') {
    state.workspace = new Workspace({ compiler: state.compiler, store: memoryStore(librarySources, { name: `Zubra UI ${libraryCommit}` }) });
    state.keys = await state.workspace.keys();
    state.mode = 'library';
    ui.filesPane.hidden = true;
  }
  ui.title.textContent = `Zubra UI · ${name}`;
  ui.component.value = name;
  await openFile(key);
}

/** Open a folder: any FileSystemDirectoryHandle (from showDirectoryPicker, or the tests'). */
async function openDirectory(handle) {
  const store = directoryStore(handle);
  state.workspace = new Workspace({ compiler: state.compiler, store });
  state.keys = await state.workspace.keys();
  state.mode = 'folder';
  ui.title.textContent = handle.name;
  ui.filesPane.hidden = false;
  ui.files.items = treeOf(state.keys);
  ui.files.expanded = state.keys.flatMap((key) => key.split('/').slice(1, -1).map((_, i, parts) => `/${parts.slice(0, i + 1).join('/')}`));
  if (state.keys.length) await openFile(await firstFile(state.keys));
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
  state.entry = key;
  state.selection = null;
  state.devtools = null;
  if (state.mode === 'folder') ui.files.value = key;
  status(`Opened ${key}.`);
  await refresh();
  // Select the component itself, so its props are there to edit straight away.
  const doc = scan(await state.workspace.read(key));
  if (doc.host) {
    state.selection = { path: pathOf(doc, doc.host) };
    await showSelection();
  }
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
  ui.component.options = libraryIndex.components.map((component) => ({ value: component.name, label: component.name })).sort((a, b) => a.label.localeCompare(b.label));
  ui.component.addEventListener('valuechange', (event) => event.detail && openLibrary(event.detail));
  ui.openFolder.addEventListener('click', async () => {
    if (!('showDirectoryPicker' in window)) { status('Opening a folder needs the File System Access API (Chrome, Edge).', 'danger'); return; }
    try { await openDirectory(await showDirectoryPicker({ mode: 'readwrite' })); } catch (error) { if (error.name !== 'AbortError') status(error.message, 'danger'); }
  });
  ui.files.addEventListener('valuechange', (event) => { if (String(event.detail).endsWith('.zb') && event.detail !== state.entry) openFile(event.detail); });
  ui.undo.addEventListener('click', undo);
  ui.redo.addEventListener('click', redo);
  ui.saveAs.addEventListener('click', () => saveAs().catch((error) => error.name !== 'AbortError' && status(error.message, 'danger')));
  ui.picking.addEventListener('checkedchange', (event) => {
    state.picking = Boolean(event.detail);
    post({ zb: 'mode', picking: state.picking });
  });
  addEventListener('keydown', (event) => {
    const typing = event.composedPath().some((node) => node instanceof HTMLElement && (node.isContentEditable || /^(input|textarea|select)$/i.test(node.tagName)));
    if (typing || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'z' && !event.shiftKey) { event.preventDefault(); undo(); }
    else if ((key === 'z' && event.shiftKey) || key === 'y') { event.preventDefault(); redo(); }
  });
}

/** For the browser tests and the console: the Builder's own window only (the preview can't reach it). */
window.zubraBuilder = {
  ready: (async () => {
    state.compiler = await loadCompiler();
    wire();
    document.documentElement.dataset.ready = '';
  })(),
  openLibrary: (name) => openLibrary(name),
  openDirectory: (handle) => openDirectory(handle),
  state: () => ({ mode: state.mode, entry: state.entry, selection: state.selection, canUndo: Boolean(state.workspace?.canUndo), canRedo: Boolean(state.workspace?.canRedo), text: state.entry ? state.workspace.files.get(state.entry) : null }),
};
