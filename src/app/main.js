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
import { importersIn, importSpecifiers, zbImports } from '../core/imports.js';
import { bindingOf, propsOf } from '../core/props.js';
import { elementAtPath, lineColumn, pathOf, scan } from '../core/scanner.js';
import { COMPONENT_FILE, Conflict, directoryStore, memoryStore } from '../core/stores.js';
import { Workspace } from '../core/workspace.js';
import { compilePreview, isJsx, previewDocument, previewModules, resolveKey } from '../preview/build.js';
import { propCommit, resetCommit, verifier } from './commit.js';
import { loadCompiler } from './compiler.js';
import { inspectorRows } from './inspector.js';
import { instanceFor } from './instance.js';
import { usageOf, variantsOf } from './usage.js';
import { mapViewOf } from './map-view.js';
import { createEditor, createViewer } from './code-editor.js';
import { explain } from '../core/explain.js';
import { outputsOf } from '../core/outputs.js';
import { componentFile } from '../core/scaffold.js';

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
  historyPressed: null, // { name, at }: the inspector field that had the focus when the pointer went down on Undo or Redo
  inspecting: null, // { key, path, tag, props, host }: what the inspector's rows are for
  refreshes: 0, // each refresh's number: one that a later refresh overtook does nothing
};

/** The inspector, once <builder-app> has rendered it. */
const inspector = () => app.querySelector('builder-inspector');
// The preview goes in the Design pane, or in the Workbench's Preview tab when Code is shown.
const previewHost = () => app.querySelector(state.view === 'code' ? '#code-preview-host' : '#preview-host');

/**
 * A file's import specifiers: a `.zb`'s `<script>` blocks, or a whole `.js` module. Comments and
 * strings aren't imports (src/core/imports.js). A JSX component's imports are its own business.
 */
const importsOf = (key, text) => (isJsx(key) ? [] : /\.zb$/.test(key) ? zbImports(text) : importSpecifiers(text)).map((found) => found.spec);
/** A component the specifier names (`./x.zb`, `pkg/x.zb.tsx`). */
const isComponentSpec = (spec) => /\.zb(?:\.[jt]sx)?$/.test(spec);
/** A relative script module (`./words.js`, `../lib/x.mjs`). */
const isScriptSpec = (spec) => /^\.{1,2}\//.test(spec) && /\.m?js$/.test(spec);

/** The `.js` and `.mjs` files the components import, followed transitively, by key. */
async function scriptsFor(files) {
  const extras = {};
  const visit = async (from, text) => {
    for (const spec of importsOf(from, text).filter(isScriptSpec)) {
      const key = resolveKey(from, spec);
      if (key in extras || ['.zb', '.zb.tsx', '.zb.jsx'].some((ext) => key.replace(/\.js$/, ext) in files)) continue;
      // A package's own script is beside it in node_modules; the folder's file of the same path
      // is another file.
      // Read from the store each time, not the workspace's held copy: the Builder never edits a
      // script, so another editor's change to it must show in the next preview.
      const text = isPackageKey(key) ? await packageScript(key) : await state.workspace.store.read(key).catch(() => null);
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

/** Whether `key`, a component file not in the list, has been added to the folder; if so, list it. */
async function added(key) {
  if (state.mode !== 'folder' || !COMPONENT_FILE.test(key)) return false;
  try {
    await state.workspace.store.read(key);
  } catch {
    return false;
  }
  state.keys = [...new Set([...state.keys, key])].sort();
  app.files = treeOf(state.keys);
  return true;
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
      // An import of a file the Builder hasn't listed: one added since the folder was opened, if
      // it is there now (it joins the list and the tree).
      if (!known.has(key) && !(await added(key))) return;
      try {
        files[key] = await readText(key);
      } catch (error) {
        // An import that can't be read (not UTF-8): compilePreview reports the import. The entry
        // itself, or a file that is gone, goes to the caller.
        if (key === entry || error?.name === 'NotFoundError') throw error;
        return;
      }
    }
    for (const spec of importsOf(key, files[key]).filter(isComponentSpec)) await visit(spec.startsWith('.') ? resolveKey(key, spec) : spec);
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

/**
 * Compile the entry and what it imports, and put it in a fresh sandboxed iframe. A file deleted or
 * renamed outside the Builder meanwhile: the folder is listed again, and the preview built from
 * what is there.
 */
async function refresh() {
  for (let attempt = 0; ; attempt++) {
    try {
      return await render();
    } catch (error) {
      if (error?.name === 'NotFoundError' && state.mode === 'folder' && attempt === 0) {
        await rescan();
        continue;
      }
      state.preview = null;
      placeholder('No preview', `The Builder couldn't build the preview of ${state.entry}: ${unreadable(error)}`);
      status(`Couldn't preview ${state.entry}: ${unreadable(error)}`, 'danger');
      syncButtons();
      return;
    }
  }
}

async function render() {
  if (!state.entry) return syncButtons();
  const entry = state.entry;
  const workspace = state.workspace;
  // Reads take time (a folder is on disk): when another file was opened, or another refresh
  // started, in the meantime, that refresh shows what is current and this one stops.
  const number = ++state.refreshes;
  const overtaken = () => number !== state.refreshes || state.entry !== entry || state.workspace !== workspace;
  // Files another editor changed since the Builder read them: take their text as it is now.
  let gone = false;
  for (const key of Object.keys(await closure(entry))) {
    if (isPackageKey(key)) continue;
    const changed = await workspace.sync(key);
    if (changed === 'gone') gone = true;
    else if (changed) status(`${key} changed outside the Builder; it's shown as it is now.`);
  }
  if (gone) {
    await rescan();
    if (state.entry !== entry) return syncButtons();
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
    // Typing in an inspector field not yet committed belongs to the tag it was typed for: leave the
    // field first, which commits it there (its change fires now, before the selection moves).
    if (focusInInspector()) {
      let field = document.activeElement;
      while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
      field?.blur?.();
    }
    // A pick from the keyboard (Enter or Space on a control in the preview) keeps the user's place.
    // A pointer pick takes the focus to the preview's frame, from wherever it was: Escape and the
    // arrow keys then act on the selection, not on the control that last had the focus.
    if (data.via !== 'keyboard') previewHost().focus({ preventScroll: true });
    if (preview.entry !== state.entry || !Array.isArray(data.chain) || data.chain.length > 64) return;
    const marks = data.chain.filter((at) => typeof at === 'string' && /^\d+:\d+$/.test(at)).map((at) => at.split(':').map(Number));
    // The innermost mark in the opened file: a tag written in that file. (Marks from other files
    // are the insides of the components it uses.)
    const mark = marks.find(([file]) => file === 0);
    // Marks are offsets in the text this preview was built from. A click on no mark of the
    // opened file (the stage around the component) selects the component itself.
    const doc = scan(preview.files[preview.entry]);
    const element = mark ? doc.elements.find((e) => e.start === mark[1]) : doc.host;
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

/**
 * Select the tag at `path` in the opened file (the inspector's trail: the component, and each tag
 * between it and the selection). A path that names no tag under the component selects nothing.
 */
async function selectPath(path) {
  if (!state.entry || !Array.isArray(path) || path.length > 256 || !path.every((n) => Number.isInteger(n) && n >= 0)) return;
  const doc = scan(await state.workspace.read(state.entry));
  const element = elementAtPath(doc, path);
  if (!element || !(element === doc.host || ancestors(element).includes(doc.host))) return;
  state.selection = { path: pathOf(doc, element) };
  state.errors = {};
  state.devtools = null;
  await showSelection();
}

/** Select the parent of the selected tag, up to the opened file's component. */
async function selectParent() {
  if (!state.entry || !state.selection) return;
  const doc = scan(await state.workspace.read(state.entry));
  const element = elementAtPath(doc, state.selection.path);
  if (!element || element === doc.host || !element.parent) return;
  await selectPath(pathOf(doc, element.parent));
}

/** Whether a key press is in a control of the Builder's (anything that takes keys itself). */
const CONTROL = 'input, textarea, select, button, a[href], [contenteditable]:not([contenteditable="false"]), [role="treeitem"], [role="tree"], [role="switch"], [role="listbox"], [role="option"], [role="combobox"], [role="menu"], [role="menuitem"], [role="slider"], [role="tab"]';
const inControl = (path) => path.some((node) => node instanceof Element && node.matches(CONTROL));

/**
 * Whether a key press is typing in a field, so Ctrl+Z is the field's own undo. A select menu has
 * no undo of its own: never. An inspector field that shows what the file holds (its edit was
 * written, nothing new typed): not either, so Ctrl+Z right after an edit undoes the edit.
 */
function isTyping(path) {
  const field = path.find((node) => node instanceof HTMLElement && (node.isContentEditable || /^(input|textarea)$/i.test(node.tagName)));
  if (!field) return false;
  if (field.isContentEditable) return true;
  const textual = field.tagName === 'TEXTAREA' || ['text', 'number', 'search', 'url', 'email', 'tel', 'password'].includes(field.type);
  if (!textual) return false; // a checkbox, radio or range: no text to undo
  const row = path.find((node) => node instanceof HTMLElement && node.dataset?.prop);
  const shown = row && inspector()?.rows?.find((r) => r.name === row.dataset.prop);
  return !(shown && field.value === String(shown.value ?? ''));
}

/** The tags around `element`, innermost first. */
const ancestors = (element) => {
  const out = [];
  for (let e = element.parent; e; e = e.parent) out.push(e);
  return out;
};

/** The inspector, for the selected tag (re-found by its path after every edit). */
async function showSelection() {
  const view = inspector();
  if (!state.entry || !view) return;
  const text = await state.workspace.read(state.entry);
  const doc = scan(text);
  const files = state.preview?.entry === state.entry ? state.preview.files : await closure(state.entry);
  // How to use the opened component, whatever is selected in it: with its required props.
  const required = doc.host ? propsOf(manifestOf(state.entry, files)).filter((prop) => bindingOf(doc, doc.host, prop, { host: true }).current?.kind === 'none') : [];
  const usage = usageOf({ key: state.entry, tag: doc.host?.name, library: state.mode === 'library', required });
  Object.assign(view, { usage: usage.snippet, install: usage.install, usageFrom: usage.from });
  const element = state.selection ? elementAtPath(doc, state.selection.path) : null;
  if (!element) {
    state.inspecting = null;
    Object.assign(view, { heading: 'Nothing selected', location: 'Click an element in the preview.', file: '', line: 0, tag: '', rows: [], note: '', trail: [] });
    return;
  }
  const at = lineColumn(text, element.start);
  // Editors don't count a byte-order mark as a column.
  const { line, column } = { line: at.line, column: at.line === 1 && text.startsWith(BOM) ? at.column - 1 : at.column };
  const devtools = state.devtools ? ` · DevTools: <${state.devtools.tag}> in ${state.devtools.file}${state.devtools.line ? `:${state.devtools.line}` : ''}` : '';
  // The trail: the component, then each tag down to the selection, to select any of them.
  const chain = [element, ...ancestors(element)];
  const trail = chain.slice(0, doc.host && chain.includes(doc.host) ? chain.indexOf(doc.host) + 1 : 1).reverse()
    .map((tag) => ({ id: pathOf(doc, tag).join('.'), path: pathOf(doc, tag), label: `<${tag.name}>`, current: tag === element }));
  Object.assign(view, { heading: `<${element.name}>`, location: `${state.entry}:${line}:${column}${devtools}`, file: state.entry, line, tag: element.name, trail });
  highlight();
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
  // The inspector is shown again when the preview is ready. Rows that haven't changed aren't
  // given again: that would put each field back to its value, over what the user is typing.
  const rows = inspectorRows(doc, element, propsOf(declaration), host, state.errors);
  if (JSON.stringify(rows) !== JSON.stringify(view.rows)) view.rows = rows;
  // Another tag shown in the same rows (two tags alike): each field shows that tag's value, not
  // what was typed into it for the last one.
  const shown = `${state.entry}#${state.selection.path.join('.')}`;
  if (state.shown !== shown) {
    state.shown = shown;
    await new Promise(requestAnimationFrame);
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    for (const row of rows) {
      if (typeof row.value !== 'string') continue;
      const field = deepQuery(view, `[data-prop="${CSS.escape(row.name)}"]`);
      const input = field && deepQuery(field, 'input:not([type=checkbox]):not([type=radio]), textarea');
      // Never the field being typed in now.
      if (input && input !== active && input.value !== row.value) input.value = row.value;
    }
  }
  view.dataset.host = host ? 'true' : 'false';
  state.inspecting = { workspace: state.workspace, key: state.entry, path: state.selection.path, tag: element.name, props: propsOf(declaration), host };
}

/** The first element matching `selector` under `root`, through open shadow roots. */
function deepQuery(root, selector) {
  const found = root.querySelector?.(selector);
  if (found) return found;
  for (const element of root.querySelectorAll?.('*') ?? []) {
    const inner = element.shadowRoot && deepQuery(element.shadowRoot, selector);
    if (inner) return inner;
  }
  return null;
}

/**
 * After a button pressed from the keyboard went away or was disabled (a trail step, Reset), the
 * focus would drop to the page: put it on the first of `places` (selectors in the inspector) that
 * can take it.
 */
async function keepFocus(places) {
  await new Promise(requestAnimationFrame);
  if (document.activeElement && document.activeElement !== document.body) return;
  const view = inspector();
  for (const place of places) {
    const host = view && deepQuery(view, place);
    const target = host && (host.matches('input, select, textarea, button, [tabindex]') ? host : deepQuery(host, 'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])'));
    if (target && !target.disabled) { target.focus(); if (document.activeElement !== document.body) return; }
  }
  previewHost().focus({ preventScroll: true });
}

/** Whether the keyboard focus is on a control in the inspector (a press from the keyboard). */
const focusInInspector = () => {
  let node = document.activeElement;
  while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
  for (; node; node = node.parentNode ?? node.host) if (node === inspector()) return true;
  return false;
};

/** The prop whose inspector field has the keyboard focus, or null. */
function focusedProp() {
  let node = document.activeElement;
  while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
  // Up from the focused field, across shadow roots, to its row (`data-prop`).
  for (; node; node = node.parentNode ?? node.host) if (node instanceof HTMLElement && node.dataset.prop) return node.dataset.prop;
  return null;
}

/** A control was committed in the inspector: check the value, then edit (src/app/commit.js). */
async function onPropEdit({ name, input }) {
  const target = state.inspecting;
  const prop = target?.props.find((p) => p.name === name);
  if (!prop) return;
  // A text field is committed when it's left. When it's left because Undo or Redo is being
  // pressed, what was typed is dropped: the history step is what was asked for. Only that field's
  // commit, once: an edit typed after the undo is the user's next edit.
  const pending = state.historyPressed;
  if (pending?.name === name && ['text', 'number', 'literal'].includes(prop.control) && performance.now() - pending.at < 1000) {
    state.historyPressed = null;
    status(`Dropped the unsaved ${name} field for the undo or redo.`);
    return showSelection();
  }
  state.historyPressed = null;
  const commit = propCommit(target, name, input);
  if (commit.error) {
    state.errors = { ...state.errors, [name]: commit.error };
    return showSelection();
  }
  state.errors = {};
  await edit(target, commit.label, commit.make);
}

async function onPropReset(name) {
  const target = state.inspecting;
  const commit = resetCommit(target, name);
  if (commit) await edit(target, commit.label, commit.make);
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
    if (result.changed) state.mapStale = true; // the Map reads the app again when it is next shown
    if (!result.changed) status('No change.');
    else {
      const lines = changedLines(result.before, result.after);
      const where = workspace === state.library ? ' in the in-memory copy (Save as… keeps it)' : '';
      status(`Wrote ${key}${where}: ${label}, ${lines} line${lines === 1 ? '' : 's'} changed${result.formatted ? ', laid out by zubra fmt' : ''}.${result.warning ? ` Note: ${result.warning}` : ''}`, result.warning ? 'neutral' : 'success');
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
  // The history button that has the focus (pressed with the keyboard), if any.
  const from = document.activeElement?.closest?.('#undo, #redo') ?? null;
  try {
    const step = await state.workspace[direction]();
    if (step) status(`${direction === 'undo' ? 'Undid' : 'Redid'} ${step.label} in ${step.key}.`);
  } catch (error) {
    if (error instanceof Conflict) {
      status(`${error.message}. Reloaded it; its undo history is gone.`, 'danger');
      await state.workspace.reload(error.key);
    } else if (error?.key) {
      // The file can't be written back (deleted, renamed, not UTF-8): its steps are dropped, so the
      // rest of the history is reachable again.
      status(`Couldn't ${direction} in ${error.key}: ${unreadable(error)} Its undo history is gone.`, 'danger');
      await rescan();
    } else status(`Couldn't ${direction}: ${error.message}`, 'danger');
  }
  await refresh();
  if (state.view === 'code') await showCode();
  // A button disabled under the focus drops it to the page: keep it on the history buttons.
  if (from) {
    await new Promise(requestAnimationFrame);
    const button = (host) => host?.querySelector('button') ?? null;
    const here = button(from);
    if (here?.disabled) {
      const other = button(app.querySelector(from.id === 'undo' ? '#redo' : '#undo'));
      (other && !other.disabled ? other : previewHost()).focus();
    }
  }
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
  state.library ??= new Workspace({ compiler: state.compiler, store: memoryStore(librarySources, { name: `Zubra UI ${libraryCommit}` }), verify: verifyEdit });
  if (state.workspace !== state.library) {
    state.workspace = state.library;
    state.keys = await state.workspace.keys();
    state.mode = 'library';
    app.files = [];
  }
  app.heading = `Zubra UI · ${name}`;
  app.opened = true;
  app.component = name;
  await openFile(key);
}

/** Before an edit is written: it may add no compile error (src/app/commit.js `verifier`). */
const verifyEdit = (key, before, after) => verifier(state.compiler, closure, importersOf)(key, before, after);

/** The workspace's component files that use `key`, directly or through others. */
async function importersOf(key) {
  const keys = state.mode === 'library' ? Object.keys(librarySources) : state.keys;
  const texts = {};
  for (const k of keys) {
    if (!/\.zb$/.test(k)) continue;
    try { texts[k] = await state.workspace.read(k); } catch { /* unreadable: not checked */ }
  }
  return importersIn(texts, key, resolveKey);
}

/** Whether the in-memory Zubra UI copy holds an edit (one not undone). */
const libraryChanged = () => Boolean(state.library) && [...state.library.files].some(([key, text]) => text !== librarySources[key]);

/** Open a folder: any FileSystemDirectoryHandle (from showDirectoryPicker, or the tests'). */
async function openDirectory(handle) {
  state.workspace = new Workspace({ compiler: state.compiler, store: directoryStore(handle), verify: verifyEdit });
  state.packages = new Map(); // packages are read from each folder's own node_modules
  state.keys = await state.workspace.keys();
  state.mode = 'folder';
  app.heading = handle.name;
  app.opened = true;
  state.folderHandle = handle;
  state.map = null; // another app: its map is read when the Map is opened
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
  const readable = [];
  for (const key of keys) {
    let text;
    try { text = await state.workspace.read(key); } catch { continue; } // opening it says why
    readable.push(key);
    for (const spec of importsOf(key, text).filter(isComponentSpec)) if (spec.startsWith('.')) imported.add(resolveKey(key, spec));
  }
  return readable.find((key) => !imported.has(key)) ?? readable[0] ?? keys[0];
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
  // Read it first: a file that can't be read (not UTF-8, or gone) leaves what is open as it is.
  let text;
  try {
    text = await state.workspace.read(key);
  } catch (error) {
    if (state.mode === 'folder') app.current = state.entry ?? '';
    status(`Can't open ${key}: ${unreadable(error)}`, 'danger');
    if (error?.name === 'NotFoundError') await rescan();
    return;
  }
  state.entry = key;
  state.selection = null;
  state.devtools = null;
  state.errors = {};
  if (state.mode === 'folder') app.current = key;
  status(`Opened ${key}.`);
  // Select the component itself, so its props are there to edit straight away.
  const doc = scan(text);
  if (doc.host) state.selection = { path: pathOf(doc, doc.host) };
  await refresh();
  if (state.view === 'code') await showCode();
}

/** Why a file can't be read, in words. */
const unreadable = (error) => error?.name === 'NotFoundError' ? 'it was deleted or renamed outside the Builder.'
  : error instanceof TypeError && /decode|encoding/i.test(error.message) ? 'it isn\'t UTF-8 text, and the Builder doesn\'t re-encode files.'
  : error?.message ?? String(error);

/** Select the opened file's component itself (its host tag). */
async function selectHost() {
  if (!state.entry) return;
  const doc = scan(await state.workspace.read(state.entry));
  if (!doc.host) return;
  state.selection = { path: pathOf(doc, doc.host) };
  state.errors = {};
  state.devtools = null;
  await showSelection();
}

/**
 * List the folder again (a file was deleted, renamed or added outside the Builder). If the open
 * file is gone, nothing is open.
 */
async function rescan() {
  if (state.mode !== 'folder') return;
  state.keys = await state.workspace.keys();
  app.files = treeOf(state.keys);
  if (state.entry && !state.keys.includes(state.entry)) {
    status(`${state.entry} is no longer in the folder: it was deleted or renamed outside the Builder.`, 'danger');
    state.entry = null;
    state.selection = null;
    state.inspecting = null;
    state.preview = null;
    app.current = '';
    app.problems = '';
    placeholder('File gone', 'The file that was open is no longer in the folder. Pick another one.');
    Object.assign(inspector(), { heading: 'Nothing selected', location: '', file: '', line: 0, tag: '', rows: [], note: '', trail: [], usage: '', install: '', usageFrom: '' });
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

// ---- The Map (plan/decisions/0003-system-mode.md) --------------------------------------------

const mapView = () => app.querySelector('builder-map');
let mapWorker = null;
let mapRequests = 0;

/**
 * Read the opened app into a map, in the worker (src/app/system-worker.js): the folder's handle,
 * or, for Zubra UI by name, the library's texts. Nothing in the app is run or written.
 */
async function buildMap() {
  const view = mapView();
  if (!view || !state.workspace) return;
  const id = ++mapRequests;
  const forWorkspace = state.workspace;
  Object.assign(view, { loading: true, error: '' });
  mapWorker ??= new Worker(new URL('./system-worker.js', import.meta.url), { type: 'module' });
  const source = state.mode === 'folder' ? { handle: state.folderHandle } : { files: librarySources };
  const answer = await new Promise((resolve) => {
    const listen = (event) => {
      if (event.data?.id !== id) return;
      mapWorker.removeEventListener('message', listen);
      resolve(event.data);
    };
    mapWorker.addEventListener('message', listen);
    mapWorker.postMessage({ id, ...source });
  });
  if (id !== mapRequests) return; // a later reading overtook this one
  state.map = answer.map ?? null;
  state.mapFor = forWorkspace;
  state.mapStale = false;
  view.loading = false;
  view.error = answer.error ?? '';
  if (state.map && !state.map.pages.some((page) => page.key === state.mapSelected)) state.mapSelected = null;
  renderMap();
}

/** Give the Map view what the map says (src/app/map-view.js). */
function renderMap() {
  const view = mapView();
  if (view && state.map) Object.assign(view, mapViewOf(state.map, state.mapSelected));
}

/**
 * Map, Design or Code. The map is read when it is first shown, and again after the app changed.
 * Leaving Code saves what was typed (one undo step), so the other views show the file as it is.
 */
async function setView(view) {
  if (view !== 'map' && view !== 'design' && view !== 'code') return;
  if ((view === 'map' || view === 'code') && !app.opened) return;
  if (state.view === 'code' && view !== 'code') await saveDrafts('Saved what you typed before leaving the code.');
  const before = state.view ?? 'design';
  state.view = view;
  app.view = view;
  if (view === 'map' && (!state.map || state.mapFor !== state.workspace || state.mapStale)) await buildMap();
  // The preview moves with the view: it is drawn again in the pane now shown.
  if ((view === 'code') !== (before === 'code') && view !== 'map') await refresh();
  if (view === 'code') await showCode();
}

// ---- The Workbench: write the code, see it run, see what it becomes ---------------------------

state.drafts = new Map(); // key → text typed in the editor and not saved yet
state.codeTab = 'explain';
let editor = null;
let viewer = null;
let codeTimer = null;
let codeOutputs = [];

/** A file's text as the person sees it: what they typed and haven't saved, else the file. */
async function readText(key) {
  return state.drafts.has(key) ? state.drafts.get(key) : state.workspace.read(key);
}

const codeView = () => app.querySelector('builder-code');

/** Put the open file in the editor (its draft, if there is one) and show what it makes. */
async function showCode() {
  const view = codeView();
  if (!view) return;
  editor ??= createEditor(view.querySelector('#code-host'), { onChange: codeChanged, onSave: () => saveCode() });
  viewer ??= createViewer(view.querySelector('#output-host'));
  Object.assign(view, {
    files: app.files, expanded: app.expanded, current: state.entry ?? '',
    canCreate: state.mode === 'folder' || state.mode === 'library',
    folder: newFileFolder(),
  });
  if (!state.entry) {
    Object.assign(view, { file: '', dirty: false, notes: [], tabs: [], problems: [], about: 'Open a file to edit its code.' });
    return;
  }
  editor.set(await readText(state.entry));
  await renderCode();
}

/** The person typed: keep it as a draft, and show what it makes a moment after they stop. */
function codeChanged(text) {
  if (!state.entry) return;
  const saved = state.workspace.files.get(state.entry);
  if (text === saved) state.drafts.delete(state.entry);
  else state.drafts.set(state.entry, text);
  codeView().dirty = state.drafts.has(state.entry);
  clearTimeout(codeTimer);
  codeTimer = setTimeout(async () => {
    await renderCode();
    // The preview is drawn while its tab shows (an iframe in a hidden pane isn't).
    if (state.codeTab === 'preview') await refresh();
  }, 300);
}

/**
 * Compile the open file (its draft) every way the compiler can, and say what each part does
 * (src/core/outputs.js, src/core/explain.js).
 */
async function renderCode() {
  const view = codeView();
  if (!view || !state.entry || isJsx(state.entry)) return;
  const key = state.entry;
  const files = await closure(key);
  const text = files[key] ?? '';
  codeOutputs = outputsOf(state.compiler, key, files);
  let info = null;
  try { info = JSON.parse(codeOutputs.find((o) => o.id === 'interface')?.text || 'null'); } catch { info = null; }
  const failed = codeOutputs.find((o) => o.id === 'js' && !o.ok) ?? codeOutputs.find((o) => !o.ok && !o.note);
  const problems = (failed?.problems ?? []).map((p, i) => ({ id: `${i}`, text: `${p.line ? `Line ${p.line}: ` : ''}${p.message}${p.code ? ` (${p.code})` : ''}`, ...p }));
  editor.problems(failed?.problems ?? []);
  const tabs = [
    { id: 'explain', label: 'Explain' },
    { id: 'preview', label: 'Preview' },
    ...codeOutputs.map((o) => ({ id: o.id, label: o.label, failed: !o.ok && !o.note })),
  ];
  if (!tabs.some((t) => t.id === state.codeTab)) state.codeTab = 'explain';
  Object.assign(view, { file: key, dirty: state.drafts.has(key), notes: explain(text, { interface: info }), tabs, tab: state.codeTab, problems });
  showTab();
}

/** The picked tab: its words, and for an output, its text. */
function showTab() {
  const view = codeView();
  const tab = state.codeTab;
  view.tab = tab;
  if (tab === 'explain') view.about = 'What each part of this file does, in JavaScript terms. Pick one to see it in the code.';
  else if (tab === 'preview') view.about = 'The component running, from the code as it is in the editor (saved or not). Click in it to pick an element; Design edits its props.';
  else {
    const output = codeOutputs.find((o) => o.id === tab);
    if (!output) return;
    view.about = `${output.about}${output.note ? ` ${output.note}` : ''}`;
    viewer.show(output.ok ? output.text : output.note ?? output.problems.map((p) => `${p.line ? `line ${p.line}: ` : ''}${p.message}`).join('\n'), output.ok ? output.language : 'html');
  }
}

/** Save the open file's draft: one undo step. Returns whether something was written. */
async function saveCode() {
  const key = state.entry;
  if (!key || !state.drafts.has(key)) return false;
  const text = state.drafts.get(key);
  try {
    const result = await state.workspace.replace(key, text, 'code');
    state.drafts.delete(key);
    state.mapStale = true;
    syncButtons();
    if (codeView()) codeView().dirty = false;
    status(result.changed ? `Saved ${key}.` : 'No change.', 'success');
    return result.changed;
  } catch (error) {
    if (error instanceof Conflict) status(`${error.message}. Your text is still in the editor: copy it, then reopen the file.`, 'danger');
    else status(`Not saved: ${error.message}`, 'danger');
    return false;
  }
}

/** Save every draft (before leaving the code, or opening another file). */
async function saveDrafts(note) {
  if (!state.drafts.size) return;
  const keys = [...state.drafts.keys()];
  for (const key of keys) {
    const text = state.drafts.get(key);
    try {
      await state.workspace.replace(key, text, 'code');
      state.drafts.delete(key);
    } catch (error) {
      status(`${key} wasn't saved: ${error.message}`, 'danger');
      return;
    }
  }
  state.mapStale = true;
  syncButtons();
  status(note);
}

/** Where a new file goes: beside the open file, else the app's components folder. */
function newFileFolder() {
  if (state.entry) return state.entry.split('/').slice(0, -1).join('/') || '/';
  return state.map?.componentsRoot?.key ?? '/';
}

/** The New form: make a component, page or frame (src/core/scaffold.js), then open it. */
async function createFile({ kind, name, address, props, folder } = {}) {
  const tag = String(name ?? '').trim();
  const parsed = String(props ?? '').split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const [propName, propKind = 'text'] = part.split(':').map((s) => s.trim());
    return { name: propName, kind: propKind };
  });
  const made = componentFile({ tag, props: parsed, slot: kind === 'component', route: kind === 'page' ? String(address ?? '').trim() : '', layout: kind === 'frame' ? String(address ?? '').trim() || '/' : '' });
  if (!made.ok) { status(made.error, 'danger'); return; }
  const key = `${folder === '/' ? '' : folder}/${tag}.zb`;
  try {
    await saveDrafts('Saved what you typed before making the new file.');
    await state.workspace.create(key, made.text, `new ${tag}`);
  } catch (error) {
    status(error instanceof Conflict ? `${key} already exists: pick another name.` : `Couldn't make ${key}: ${error.message}`, 'danger');
    return;
  }
  state.keys = [...new Set([...state.keys, key])].sort();
  if (state.mode === 'folder') app.files = treeOf(state.keys);
  state.mapStale = true;
  status(`Made ${key}. It's yours: edit it here.`, 'success');
  await openFile(key);
}

function wire() {
  app.components = libraryIndex.components.map((component) => ({ value: component.name, label: component.name })).sort((a, b) => a.label.localeCompare(b.label));
  app.addEventListener('componentopen', (event) => openLibrary(event.detail));
  app.addEventListener('folderopen', async () => {
    if (!('showDirectoryPicker' in window)) { status('Opening a folder needs the File System Access API (Chrome, Edge).', 'danger'); return; }
    try { await openDirectory(await showDirectoryPicker({ mode: 'readwrite' })); } catch (error) { if (error.name !== 'AbortError') status(error.message, 'danger'); }
  });
  app.addEventListener('fileopen', (event) => {
    if (typeof event.detail !== 'string' || !state.keys.includes(event.detail)) return;
    // The open file picked again: its component, as when it was opened.
    if (event.detail === state.entry) selectHost();
    else openFile(event.detail);
  });
  // From the keyboard, the step pressed becomes the current one (disabled), or the trail goes:
  // the focus moves to the trail's first step still enabled, or the first prop.
  app.addEventListener('selectpath', async (event) => {
    const keyboard = focusInInspector();
    await selectPath(event.detail);
    if (keyboard) await keepFocus(['#trail [data-trail] button:not([disabled])', '#props [data-prop]']);
  });
  // Undo or Redo is about to be pressed: if an inspector field has the focus, the change it is
  // about to commit (by being left) is the one to drop.
  app.addEventListener('historypress', () => {
    const name = focusedProp();
    state.historyPressed = name ? { name, at: performance.now() } : null;
  });
  app.addEventListener('undo', undo);
  app.addEventListener('redo', redo);
  app.addEventListener('saveas', () => saveAs().catch((error) => error.name !== 'AbortError' && status(error.message, 'danger')));
  app.addEventListener('pickingchange', (event) => {
    state.picking = Boolean(event.detail);
    post({ zb: 'mode', picking: state.picking });
  });
  app.addEventListener('viewchange', (event) => setView(event.detail));
  app.addEventListener('pageselect', (event) => { state.mapSelected = event.detail; renderMap(); });
  app.addEventListener('designpage', async (event) => {
    if (typeof event.detail !== 'string' || !state.keys.includes(event.detail)) return;
    app.fromMap = true;
    await setView('design');
    if (event.detail !== state.entry) await openFile(event.detail);
  });
  app.addEventListener('refresh', () => buildMap());
  app.addEventListener('save', () => saveCode());
  app.addEventListener('tabchange', async (event) => {
    if (typeof event.detail !== 'string') return;
    state.codeTab = event.detail;
    showTab();
    if (event.detail === 'preview') await refresh();
  });
  app.addEventListener('notepick', (event) => { if (Number.isInteger(event.detail)) editor?.goTo(event.detail); });
  app.addEventListener('create', (event) => createFile(event.detail));
  app.addEventListener('variantschange', (event) => {
    state.variants = Boolean(event.detail);
    app.variants = state.variants;
    refresh();
  });
  // Edits to the Zubra UI copy live only in this page: leaving it asks first.
  addEventListener('beforeunload', (event) => {
    if (libraryChanged()) event.preventDefault();
  });
  // Focusable, so that a click in the preview can give the focus back to the Builder.
  previewHost().tabIndex = -1;
  app.addEventListener('propedit', (event) => onPropEdit(event.detail));
  // From the keyboard, Reset goes once the prop is unset: the focus moves to that prop's control.
  app.addEventListener('propreset', async (event) => {
    const keyboard = focusInInspector();
    await onPropReset(event.detail);
    if (keyboard && typeof event.detail === 'string') await keepFocus([`#props [data-prop="${CSS.escape(event.detail)}"]`, '#props [data-prop]']);
  });
  addEventListener('keydown', (event) => {
    const path = event.composedPath();
    const typing = isTyping(path);
    // Escape, outside any control (a field, a menu, a button, the tree): select the parent of the
    // selected tag, up to the component. In a control, Escape is the control's.
    if (event.key === 'Escape' && !inControl(path) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      selectParent();
      return;
    }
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
  map: () => state.map,
  state: () => ({ view: state.view ?? 'design', mode: state.mode, entry: state.entry, selection: state.selection, canUndo: Boolean(state.workspace?.canUndo), canRedo: Boolean(state.workspace?.canRedo), text: state.entry ? state.workspace.files.get(state.entry) : null }),
};
