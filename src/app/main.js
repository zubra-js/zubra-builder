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
import { addedErrors, compileErrors, EditRefused, findAttribute } from '../core/edit.js';
import { relativeSpecifier, zbImports } from '../core/imports.js';
import { addressProblem, appPlan, linkInFrame, suggestedAddress } from '../core/starter.js';
import { fieldsOfModule, recordsKey, recordsModule, recordsNameProblem, removesRecords } from '../core/records.js';
import { PEOPLE, peopleFiles, SIGN_IN, wireServer } from '../core/people.js';
import { pagesOf } from '../core/system/pages.js';
import { aboutFile, languageOf, listedFile, problemsOf } from '../core/files.js';
import { createSources } from '../core/sources.js';
import { bindingOf, propsOf } from '../core/props.js';
import { elementAtPath, lineColumn, pathOf, scan } from '../core/scanner.js';
import { Conflict, directoryStore, memoryStore } from '../core/stores.js';
import { Workspace } from '../core/workspace.js';
import { isJsx, resolveKey } from '../preview/build.js';
import { iframeFrames } from '../preview/frames.js';
import { createPreview } from '../preview/session.js';
import { propCommit, resetCommit, verifier } from './commit.js';
import { loadCompiler } from './compiler.js';
import { inspectorRows } from './inspector.js';
import { usageOf } from './usage.js';
import { mapViewOf } from './map-view.js';
import { createEditor, createViewer } from './code-editor.js';
import { folderFingerprint, helperClient, pairingOf } from './helper.js';
import { explain, serverFunctions } from '../core/explain.js';
import { outputsOf } from '../core/outputs.js';
import { componentFile, fieldsOf, formFile } from '../core/scaffold.js';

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
  inFrame: true, // a page is previewed inside the frames the router draws it in (ADR 0005, decision 7)
  askedFrames: [], // the frames the preview was last asked to draw around the open page
  otherFiles: [], // the app's other files, for the Code view (src/core/files.js)
  codeEntry: null, // one of them, open in the Code view (else the Code view shows `entry`)
  previewer: null, // the preview session (src/preview/session.js)
  built: null, // { entry, files }: the text the preview was last built from
  manifests: new Map(), // [key, text] → declaration
  devtools: null,
  errors: {}, // prop name → message, for the selected tag
  historyPressed: null, // { name, at }: the inspector field that had the focus when the pointer went down on Undo or Redo
  inspecting: null, // { key, path, tag, props, host }: what the inspector's rows are for
};

/** The inspector, once <builder-app> has rendered it. */
const inspector = () => app.querySelector('builder-inspector');
// The preview goes in the Design pane, or in the Workbench's Preview tab when Code is shown.
const previewHost = () => app.querySelector(state.view === 'code' ? '#code-preview-host' : '#preview-host');

/** A byte-order mark (U+FEFF), which the compiler doesn't accept at the start of a file. */
const BOM = String.fromCharCode(0xfeff);

/** A package's component (`zubra-ui/components/x.zb`): keyed by its specifier, as the compiler loads it. */
const isPackageKey = (key) => !key.startsWith('/');

/**
 * Component `key` and every component it imports, as the person sees them (src/core/sources.js:
 * drafts, the folder's node_modules, the Builder's Zubra UI, files added since). What it noticed
 * on the way (a package taken from the Builder's copy) goes to the status line.
 */
async function closure(key) {
  const files = await state.sources.closure(key);
  for (const note of state.sources.takeNotes()) status(note);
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

/**
 * Make the preview right for the opened file as it is now (src/preview/session.js: drafts, disk
 * changes, a folder listed again, every staleness and safety rule), then the inspector.
 */
async function refresh() {
  if (!state.entry) return syncButtons();
  const around = framesFor(state.entry);
  app.framable = around.length > 0;
  const within = state.inFrame && !state.variants ? around : [];
  state.askedFrames = within.map((frame) => frame.key);
  const result = await state.previewer.show({ entry: state.entry, workspace: state.workspace, sources: state.sources, host: previewHost(), variants: state.variants, within });
  syncButtons();
  if (result.kind === 'overtaken') return;
  app.problems = result.problems ?? '';
  state.built = result.files ? { entry: state.entry, files: result.files } : null;
  if (result.kind !== 'error') await showSelection();
  readMapSoon();
}

/**
 * The frames the router draws page `key` in, outermost first, each with what the router gives it
 * (`route`), from the Map (the router's own table); none for a component that isn't a page, or
 * before the Map is read.
 */
function framesFor(key) {
  if (state.mode !== 'folder' || !state.map || state.mapFor !== state.workspace) return [];
  const page = state.map.pages.find((p) => p.key === key);
  if (!page) return [];
  // The page's own address: for one with :params, its pattern (there is no one address to show).
  const route = { path: page.pattern, pattern: page.pattern, params: Object.fromEntries(page.params.map((name) => [name, ''])) };
  return page.frames.map((frame) => ({ key: frame, props: { route } }));
}

/**
 * Read the Map again, in the background (its worker), when this folder's hasn't been read, or the
 * app changed since: the preview needs it for a page's frames. A read that failed isn't tried again
 * until something changes. When it ends, a change made meanwhile (or another folder opened) means
 * one more read. (buildMap itself draws the page again if its frames are now others.)
 */
let mapReading = null;
function readMapSoon() {
  if (state.mode !== 'folder' || mapReading) return;
  if (state.mapFor === state.workspace && !state.mapStale) return;
  mapReading = buildMap().catch(() => {}).finally(() => {
    mapReading = null;
    if (state.mode === 'folder' && (state.mapStale || state.mapFor !== state.workspace)) readMapSoon();
  });
}

/** A Map just read: if the open page's frames are other than the ones last drawn, draw it again. */
async function framesChanged() {
  if (!state.entry) return;
  const around = framesFor(state.entry);
  app.framable = around.length > 0;
  const want = state.inFrame && !state.variants ? around.map((frame) => frame.key) : [];
  if (want.join(' ') !== state.askedFrames.join(' ')) await refresh();
}

/** Nothing open in the preview: `heading`, and why. */
function placeholder(heading, text) {
  state.built = null;
  state.previewer.show({ entry: null, host: previewHost(), empty: { heading, text } });
}

/**
 * A pick in the preview (a click while picking). The preview isn't being used then (the bridge
 * takes every click), so the Builder takes the keyboard focus back: Ctrl+Z after a click is the
 * Builder's. The preview can never ask for an undo itself: it runs the project's code.
 */
async function onPick({ path, via, devtools, frame = null }) {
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
  if (via !== 'keyboard') previewHost().focus({ preventScroll: true });
  // In the frame around the page: not the page's to edit. Say whose it is.
  if (frame) {
    status(`That's part of the frame around this page, ${frame}: every page in it shows it. Open ${frame} to change it.`);
    return;
  }
  if (!path) return;
  state.selection = { path };
  state.errors = {};
  state.devtools = devtools;
  await showSelection();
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
  const files = state.built?.entry === state.entry ? state.built.files : await closure(state.entry);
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
  state.previewer.tell({ selection: state.selection.path });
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
  let step = null;
  try {
    step = await state.workspace[direction]();
    if (step) {
      const files = step.keys?.length > 1 ? ` (${step.keys.length} files)` : ` in ${step.key}`;
      status(`${direction === 'undo' ? 'Undid' : 'Redid'} ${step.label}${files}.`);
      // Files made or taken away: list the folder again, and read the Map again when it is next shown.
      if (step.keys?.length > 1 || step.before === null || step.after === null) await rescan({ undone: true });
      else await listOtherFiles();
      state.mapStale = true;
    }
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
  // A new app undone leaves the folder with nothing to open: back to its start, the answers as
  // they were. Redone, it is the app again.
  const editable = state.keys.filter((key) => !isJsx(key));
  if (step && state.mode === 'folder' && !editable.length && state.view !== 'start') await showStart();
  else if (step && state.view === 'start' && editable.length) {
    await openFile(await firstFile(editable));
    await setView('map');
  }
  await refresh();
  if (state.view === 'code') await showCode();
  if (state.view === 'map' && mapReading) await mapReading;
  if (state.view === 'map' && state.mapStale) await buildMap();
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
  if (!state.library) {
    const store = memoryStore(librarySources, { name: `Zubra UI ${libraryCommit}` });
    state.library = new Workspace({ compiler: state.compiler, store, verify: verifyEdit });
    state.librarySources = createSources({ workspace: state.library, store, keys: Object.keys(librarySources), folder: false, library: { sources: librarySources, commit: libraryCommit } });
  }
  if (state.workspace !== state.library) {
    state.workspace = state.library;
    state.sources = state.librarySources;
    state.keys = await state.workspace.keys();
    state.mode = 'library';
    state.otherFiles = [];
    state.codeEntry = null;
    app.files = [];
  }
  app.heading = `Zubra UI · ${name}`;
  app.folder = false;
  app.opened = true;
  app.component = name;
  await openFile(key);
  if (state.view === 'start') await setView('design');
}

/** Before an edit is written: it may add no compile error (src/app/commit.js `verifier`). */
const verifyEdit = (key, before, after) => verifier(state.compiler, closure, (k) => state.sources.importers(k))(key, before, after);

/** Whether the in-memory Zubra UI copy holds an edit (one not undone). */
const libraryChanged = () => Boolean(state.library) && Object.keys(librarySources).some((key) => state.library.held(key) !== undefined && state.library.held(key) !== librarySources[key]);

/** Open a folder: any FileSystemDirectoryHandle (from showDirectoryPicker, or the tests'). */
async function openDirectory(handle) {
  const store = directoryStore(handle);
  state.workspace = new Workspace({ compiler: state.compiler, store, verify: verifyEdit });
  state.keys = await state.workspace.keys();
  state.codeEntry = null;
  // The folder's files as the person sees them; packages from its own node_modules.
  state.sources = createSources({
    workspace: state.workspace, store, keys: state.keys, folder: true, library: { sources: librarySources, commit: libraryCommit },
    onAdded: () => { state.keys = state.sources.keys(); app.files = treeOf(state.keys); },
  });
  state.mode = 'folder';
  await listOtherFiles();
  app.heading = handle.name;
  app.folder = true;
  app.opened = true;
  state.folderHandle = handle;
  state.map = null; // another app: its map is read when the Map is opened
  app.component = '';
  app.files = treeOf(state.keys);
  app.expanded = foldersOf(state.keys);
  const editable = state.keys.filter((key) => !isJsx(key));
  if (editable.length) {
    await openFile(await firstFile(editable));
    if (state.view === 'start') await setView('design');
    return;
  }
  // Nothing to open: nothing of the last folder (or Zubra UI) stays up as if it were this one's.
  state.entry = null;
  state.selection = null;
  state.inspecting = null;
  state.devtools = null;
  app.current = '';
  app.problems = '';
  placeholder('No components yet', 'This folder has no .zb files. Start an app in it, or open another folder.');
  Object.assign(inspector(), { heading: 'Nothing selected', location: '', file: '', line: 0, tag: '', rows: [], note: '', trail: [], usage: '', install: '', usageFrom: '' });
  syncButtons();
  status('This folder has no .zb files yet: say what your app is called and which pages it has, and the Builder writes them.');
  await showStart();
}

/** Every folder that holds one of `keys`, for the file tree to show open. */
const foldersOf = (keys) => [...new Set(keys.flatMap((key) => key.split('/').slice(1, -1).map((_, i, parts) => `/${parts.slice(0, i + 1).join('/')}`)))];

/** The file to open first: one no other file imports (a page or an outer component). */
async function firstFile(keys) {
  const imported = new Set();
  const readable = [];
  for (const key of keys) {
    let text;
    try { text = await state.workspace.read(key); } catch { continue; } // opening it says why
    readable.push(key);
    for (const { spec } of zbImports(text)) if (spec.startsWith('.') && /\.zb(?:\.[jt]sx)?$/.test(spec)) imported.add(resolveKey(key, spec));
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
  state.codeEntry = null;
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
async function rescan({ undone = false } = {}) {
  if (state.mode !== 'folder') return;
  state.keys = await state.workspace.keys();
  state.sources.relist(state.keys);
  app.files = treeOf(state.keys);
  await listOtherFiles();
  for (const key of state.sources.drafts()) if (!state.keys.includes(key) && !state.otherFiles.includes(key)) state.sources.draft(key, null);
  state.mapStale = true;
  if (state.entry && !state.keys.includes(state.entry)) {
    // Taken away by an undo (the status line says so already), or by another editor.
    if (!undone) status(`${state.entry} is no longer in the folder: it was deleted or renamed outside the Builder.`, 'danger');
    state.entry = null;
    state.selection = null;
    state.inspecting = null;
    app.current = '';
    app.problems = '';
    if (undone) placeholder('Nothing open', 'The undo took away the file that was open. Pick another one, or Redo.');
    else placeholder('File gone', 'The file that was open is no longer in the folder. Pick another one.');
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
  // What this read sees: a change from now on marks the Map out of date again.
  state.mapStale = false;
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
  if (state.workspace !== forWorkspace) return; // another folder: its own reading follows
  state.map = answer.map ?? null;
  state.mapFor = forWorkspace;
  view.loading = false;
  view.error = answer.error ?? '';
  if (state.map && !state.map.pages.some((page) => page.key === state.mapSelected)) state.mapSelected = null;
  renderMap();
  await framesChanged();
}

/** Give the Map view what the map says (src/app/map-view.js). */
function renderMap() {
  const view = mapView();
  if (view && state.map) Object.assign(view, mapViewOf(state.map, state.mapSelected));
  // The app running (through the helper): each page can be seen running, in its own window.
  if (view) view.live = state.run?.runState === 'ready' && Boolean(state.run.url);
}

/**
 * Map, Design or Code. The map is read when it is first shown, and again after the app changed.
 * Leaving Code saves what was typed (one undo step), so the other views show the file as it is.
 */
async function setView(view) {
  if (!['map', 'design', 'code', 'start', 'run'].includes(view)) return;
  if (view !== 'design' && !app.opened) return;
  if ((view === 'start' || view === 'run') && state.mode !== 'folder') return;
  if (state.view === 'code' && view !== 'code') await saveDrafts('Saved what you typed before leaving the code.');
  const before = state.view ?? 'design';
  state.view = view;
  app.view = view;
  // A reading already under way (for a page's frames) is the one shown: not a second one.
  if (view === 'map' && mapReading) await mapReading;
  if (view === 'map' && (!state.map || state.mapFor !== state.workspace || state.mapStale)) await buildMap();
  // The preview moves with the view: it is drawn again in the pane now shown.
  if ((view === 'code') !== (before === 'code') && view !== 'map' && view !== 'run') await refresh();
  if (view === 'code') await showCode();
  if (view === 'run') await helloHelper();
}

// ---- The Workbench: write the code, see it run, see what it becomes ---------------------------

state.codeTab = 'explain';
let editor = null;
let viewer = null;
let codeTimer = null;
let codeOutputs = [];

const codeView = () => app.querySelector('builder-code');

/** Put the open file in the editor (its draft, if there is one) and show what it makes. */
async function showCode() {
  const view = codeView();
  if (!view) return;
  editor ??= createEditor(view.querySelector('#code-host'), { onChange: codeChanged, onSave: () => saveCode() });
  viewer ??= createViewer(view.querySelector('#output-host'));
  // The Code view lists the app's other files too (server.js, package.json, records…).
  const tree = codeTree();
  Object.assign(view, {
    files: tree.files, expanded: tree.expanded, current: codeKey() ?? '',
    canCreate: state.mode === 'folder' || state.mode === 'library',
    folder: newFileFolder(),
    pagesFolder: pagesFolder(),
    canLink: Boolean(frameKey()),
    hasPeople: hasPeople(),
    frame: frameKey() ?? '',
    blocks: await buildingBlocks(),
    records: (await recordsInFolder()).map((r) => ({ value: r.key, label: `${r.name} (${r.fields.join(', ')})` })),
  });
  if (state.codeEntry) {
    editor.set(await state.sources.text(state.codeEntry), languageOf(state.codeEntry));
    await renderOther();
    return;
  }
  if (!state.entry) {
    Object.assign(view, { file: '', dirty: false, notes: [], tabs: [], problems: [], about: 'Open a file to edit its code.' });
    return;
  }
  editor.set(await state.sources.text(state.entry), 'zubra');
  await renderCode();
}

/**
 * The Code view's list: the components and the other files. Made again only when the files
 * change: the same arrays otherwise, so a folder the person closed stays closed.
 */
let codeTreeFor = null;
function codeTree() {
  if (state.mode !== 'folder') return { files: app.files, expanded: app.expanded };
  const all = [...state.keys, ...state.otherFiles];
  const id = all.join('\n');
  if (codeTreeFor?.id !== id) codeTreeFor = { id, files: treeOf(all), expanded: foldersOf(all) };
  return codeTreeFor;
}

/** The file open in the Code view: one of the app's other files, else the open component. */
const codeKey = () => state.codeEntry ?? state.entry;

/** List the app's other files (src/core/files.js): for the Code view. */
async function listOtherFiles() {
  state.otherFiles = state.mode === 'folder' && state.workspace?.store.files ? (await state.workspace.store.files()).filter(listedFile) : [];
  if (state.codeEntry && !state.otherFiles.includes(state.codeEntry)) state.codeEntry = null;
}

/** One of the app's other files: what it is for, and what is wrong with it (JSON). */
async function renderOther() {
  const view = codeView();
  const key = state.codeEntry;
  if (!view || !key) return;
  const text = await state.sources.text(key);
  const problems = problemsOf(key, text);
  editor.problems(problems);
  state.codeTab = 'explain';
  Object.assign(view, {
    file: key,
    dirty: state.sources.drafts().includes(key),
    notes: [],
    tabs: [],
    tab: 'explain',
    problems: problems.map((p, i) => ({ id: `${i}`, text: `Line ${p.line}: ${p.message}`, ...p })),
    about: aboutFile(key, text),
  });
}

/** Open one of the app's other files in the Code view (its typing kept as a draft, as a component's). */
async function openOther(key) {
  // Read first: a file that can't be read (gone, not UTF-8) leaves the open file as it is.
  try {
    // Changed by another editor since it was read, and nothing typed in it here: as it is now.
    if (!state.sources.drafts().includes(key) && (await state.workspace.sync(key)) === true) status(`${key} changed outside the Builder; it's shown as it is now.`);
    await state.sources.text(key);
  } catch (error) {
    status(`Can't open ${key}: ${unreadable(error)}`, 'danger');
    if (error?.name === 'NotFoundError') { await listOtherFiles(); if (state.view === 'code') await showCode(); }
    return;
  }
  state.codeEntry = key;
  if (!/changed outside/.test(app.status)) status(`Opened ${key}.`);
  await showCode();
}

/** The person typed: keep it as a draft, and show what it makes a moment after they stop. */
function codeChanged(text) {
  const key = codeKey();
  if (!key) return;
  state.sources.draft(key, text);
  codeView().dirty = state.sources.drafts().includes(key);
  clearTimeout(codeTimer);
  if (state.codeEntry) {
    codeTimer = setTimeout(() => renderOther(), 300);
    return;
  }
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
  if (state.codeEntry) return renderOther();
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
  Object.assign(view, { file: key, dirty: state.sources.drafts().includes(key), notes: explain(text, { interface: info }), tabs, tab: state.codeTab, problems });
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
  const key = codeKey();
  if (!key || !state.sources.drafts().includes(key)) return false;
  const text = await state.sources.text(key);
  try {
    const result = await state.workspace.replace(key, text, 'code');
    state.sources.draft(key, null);
    state.mapStale = true;
    syncButtons();
    if (codeView()) codeView().dirty = false;
    status(result.changed ? `Saved ${key}.` : 'No change.', 'success');
    return result.changed;
  } catch (error) {
    if (error instanceof Conflict) {
      // The file as it is now (another editor's), so a save is never stuck: the person's text stays
      // in the editor, and saving again writes it over theirs, knowingly.
      await state.workspace.reload(key);
      status(`${error.message}. Your text is still in the editor: Save again to write it over theirs, or copy it first to compare.`, 'danger');
    }
    else status(`Not saved: ${error.message}`, 'danger');
    return false;
  }
}

/** Save every draft (before leaving the code, or opening another file). */
async function saveDrafts(note) {
  const keys = state.sources?.drafts() ?? [];
  if (!keys.length) return;
  for (const key of keys) {
    const text = await state.sources.text(key);
    try {
      await state.workspace.replace(key, text, 'code');
      state.sources.draft(key, null);
    } catch (error) {
      status(`${key} wasn't saved: ${error.message}`, 'danger');
      return;
    }
  }
  state.mapStale = true;
  syncButtons();
  status(note);
}

/** Where a new component goes: beside the open file, else the app's components folder. */
function newFileFolder() {
  if (state.entry) return state.entry.split('/').slice(0, -1).join('/') || '/';
  return componentsFolder() ?? '/';
}

/**
 * The app's components folder: as the Map found it, else the folder of its one app.zb (the
 * router's shell), else `/components` if there is one; null if none of those.
 */
function componentsFolder() {
  if (state.mode !== 'folder') return null;
  if (state.map?.componentsRoot?.key && state.mapFor === state.workspace) return state.map.componentsRoot.key;
  const shells = state.keys.filter((key) => /\/app\.zb$/.test(key) && !/\/(?:tests?|e2e|fixtures?|examples?|spikes?)\//i.test(key));
  if (shells.length === 1 && shells[0] !== '/app.zb') return shells[0].replace(/\/app\.zb$/, '');
  return state.keys.some((key) => key.startsWith('/components/')) ? '/components' : null;
}

/** Where a new page or frame goes: the components folder (the router reads every page from it). */
const pagesFolder = () => componentsFolder() ?? newFileFolder();

/** The app's frame (its shell, app.zb), or null. */
function frameKey() {
  const folder = componentsFolder();
  return folder && state.keys.includes(`${folder}/app.zb`) ? `${folder}/app.zb` : null;
}

/**
 * The folder's building blocks, for a new file to use: every component that isn't a page, a
 * frame, the shell or the error page, by tag. (A file that can't be read is left out.)
 */
async function buildingBlocks() {
  if (state.mode !== 'folder') return [];
  const blocks = [];
  for (const key of state.keys) {
    if (isJsx(key) || /\/(?:app|error)\.zb$/.test(key)) continue;
    let text;
    try { text = await state.sources.text(key); } catch { continue; }
    if (/['"]use (?:route|layout)\b/.test(text)) continue;
    const doc = scan(text);
    const tag = doc.host?.name;
    // A form (a server function, and a `said` prop for the answer after a send without JavaScript):
    // a page that uses it passes it that answer from its load.
    const answers = serverFunctions(text).length > 0 && Boolean(findAttribute(text, doc.host, 'said'));
    if (tag && tag.includes('-')) blocks.push({ key, tag, answers });
  }
  return blocks;
}

/**
 * The app's records modules (records/<name>.js) that its components import, each with the fields
 * it says its records hold: `[{ key, name, fields }]`.
 */
async function recordsInFolder() {
  if (state.mode !== 'folder') return [];
  const found = new Map();
  for (const key of state.keys) {
    if (isJsx(key)) continue;
    let text;
    try { text = await state.sources.text(key); } catch { continue; }
    for (const { spec } of zbImports(text)) {
      if (!spec.startsWith('.')) continue;
      const at = resolveKey(key, spec);
      if (/^\/records\/[a-z][a-zA-Z0-9]*\.js$/.test(at) && !found.has(at)) found.set(at, null);
    }
  }
  const list = [];
  for (const at of found.keys()) {
    let text = null;
    try { text = await state.workspace.store.read(at); } catch { continue; }
    const fields = fieldsOfModule(text);
    if (fields?.length) list.push({ key: at, name: at.slice('/records/'.length, -'.js'.length), fields, removes: removesRecords(text) });
  }
  return list.sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * The changes that make the open app say where it keeps its records: `"zubra": { "data":
 * "DATA_DIR" }` in its package.json, and `data` in its .gitignore. None where they are already
 * there, or where there is no package.json (nothing runs it).
 */
async function declareData({ secrets = [] } = {}) {
  const store = state.workspace.store;
  const read = async (key) => { try { return await store.read(key); } catch { return null; } };
  const changes = [];
  const manifestText = await read('/package.json');
  if (manifestText === null) return changes;
  let manifest;
  try { manifest = JSON.parse(manifestText); } catch { return changes; }
  // And the secret settings it needs (SESSION_SECRET), which the helper makes up when it runs it.
  const had = Array.isArray(manifest?.zubra?.secrets) ? manifest.zubra.secrets : [];
  const wanted = [...new Set([...had, ...secrets])];
  if (manifest?.zubra?.data !== 'DATA_DIR' || wanted.length !== had.length) {
    const next = { ...manifest, zubra: { ...(manifest.zubra ?? {}), data: 'DATA_DIR', ...(wanted.length ? { secrets: wanted } : {}) } };
    const eol = manifestText.includes('\r\n') ? '\r\n' : '\n';
    changes.push({ key: '/package.json', text: `${JSON.stringify(next, null, 2).replace(/\n/g, eol)}${eol}`, from: manifestText });
  }
  const ignore = await read('/.gitignore');
  if (ignore === null) changes.push({ key: '/.gitignore', text: 'data\n', create: true });
  else if (!/^\/?data\/?\s*$/m.test(ignore)) changes.push({ key: '/.gitignore', text: `${ignore}${ignore.endsWith('\n') || ignore === '' ? '' : '\n'}data\n`, from: ignore });
  return changes;
}

/** Whether the open app has sign-in (people/people.js). */
const hasPeople = () => state.otherFiles.includes(PEOPLE);

/**
 * Sign-in for the app (src/core/people.js), as one change: the people module, the sign-in and
 * sign-up pages, server.js giving `context` to pages and actions, package.json saying the app
 * needs SESSION_SECRET (the helper makes one up when it runs it), and a "Sign in" link in the
 * menu. Nothing is written if server.js can't be wired, or a file is already there.
 */
async function createPeople() {
  if (state.mode !== 'folder') return;
  if (hasPeople()) { status('This app has sign-in already (people/people.js).', 'danger'); return; }
  await saveDrafts('Saved what you typed before adding sign-in.');
  if (state.sources.drafts().length) return;
  let server;
  try { server = await state.workspace.read('/server.js'); } catch { server = null; }
  if (server === null) { status('Sign-in goes in an app with a server.js (New app… makes one).', 'danger'); return; }
  const wired = wireServer(server);
  if (!wired.ok) {
    status(`server.js couldn't be wired: ${wired.why}. Nothing was written. To wire it yourself: import { context } from './people/people.js', and give context to createActions and createRouter.`, 'danger');
    return;
  }
  // Its pages' tags and addresses: none the app has already (two components of one tag, or two
  // pages at one address, and the server refuses to start or answers with one of them).
  const pages = peopleFiles().filter((made) => made.key.endsWith('.zb'));
  const routeOf = (text) => /['"]use route\s+(\/[^'"\s]*)['"]/.exec(text)?.[1] ?? null;
  for (const made of pages) {
    const tag = scan(made.text).host?.name;
    const owner = tag ? await tagOwner(tag) : null;
    if (owner && owner !== made.key) { status(`<${tag}> is already the component in ${owner}, and sign-in writes one of that name: rename yours first. Nothing was written.`, 'danger'); return; }
  }
  // The app's addresses as its router places them (a routes/ folder's bare 'use route' too).
  const wanted = new Set(pages.map((made) => routeOf(made.text)));
  const texts = {};
  for (const key of state.keys) {
    if (!/\.zb(?:\.[jt]sx)?$/.test(key)) continue;
    try { texts[key] = await state.sources.text(key); } catch { /* unreadable: not placed */ }
  }
  const clash = pagesOf(state.compiler, texts, componentsFolder() ?? '/components').pages.find((placed) => wanted.has(placed.pattern));
  if (clash) { status(`${clash.key} is already the page at ${clash.pattern}, and sign-in has a page there: move yours first. Nothing was written.`, 'danger'); return; }
  const changes = [
    ...peopleFiles().map((made) => ({ ...made, create: true })),
    { key: '/server.js', text: wired.text, from: server },
    ...await declareData({ secrets: ['SESSION_SECRET'] }),
  ];
  // The menu's link to sign in, where the frame has one place for it.
  const frame = frameKey();
  let linked = '';
  if (frame) {
    try {
      const before = await state.workspace.read(frame);
      const result = linkInFrame(before, { address: '/sign-in', title: 'Sign in' });
      if (result.ok && !addedErrors(state.compiler, frame, await closure(frame), before, result.text).length) {
        changes.push({ key: frame, text: result.text, from: before });
        linked = frame;
      }
    } catch { /* no link: the status says where sign-in is */ }
  }
  try {
    await state.workspace.change(changes, 'sign-in');
  } catch (error) {
    status(error instanceof Conflict ? `${error.key} ${peopleFiles().some((made) => made.key === error.key) ? 'is already there' : 'changed outside the Builder'}: nothing was written.` : `Couldn't add sign-in: ${error.message}. Nothing was written.`, 'danger');
    return;
  }
  await rescan();
  state.mapStale = true;
  syncButtons();
  if (codeView()) codeView().creating = false;
  await openFile(SIGN_IN);
  status(`Sign-in added: /sign-in, /sign-up, /account (a new password, Sign out everywhere) and /people (the owner's: links to set a new password), accounts in people/people.js (passwords hashed), and server.js tells every page and form who is signed in.${linked ? ` "Sign in" is in ${linked}'s menu.` : ''} New…, a page: "Who can see it". One Undo takes it all away.`, 'success');
}

/** The file whose component is `<tag>`, or null. */
async function tagOwner(tag) {
  for (const key of state.keys) {
    if (isJsx(key)) continue;
    try { if (scan(await state.sources.text(key)).host?.name === tag) return key; } catch { /* unreadable: opening it says why */ }
  }
  return null;
}

/** A page's words, from its tag: `order-history-page` → `Order history`. */
const titleOf = (tag) => {
  const words = tag.replace(/-page$/, '').replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * The New form: make a component, page or frame (src/core/scaffold.js), with the components it
 * uses imported and placed, and for a page, its link in the app's menu (src/core/starter.js
 * `linkInFrame`): one change, one undo step. Then open it. When what was typed is refused, the form
 * stays open, and the status line says why.
 */
async function createFile({ kind, name, address, props, fields = '', keep = '', shows = '', guard = false, folder, link = false, uses = [] } = {}) {
  if (kind === 'people') return createPeople();
  const tag = String(name ?? '').trim();
  const page = kind === 'page';
  const route = page ? String(address ?? '').trim() : '';
  const parsed = String(props ?? '').split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const [propName, propKind = 'text'] = part.split(':').map((s) => s.trim());
    return { name: propName, kind: propKind };
  });
  const key = `${!folder || folder === '/' ? '' : folder}/${tag}.zb`;
  if (page) {
    const problem = addressProblem(route);
    if (problem) { status(`The page's address: ${problem}`, 'danger'); return; }
  }
  // The person's typing first, so what is made next is made from the files as they now are.
  await saveDrafts('Saved what you typed before making the new file.');
  if (state.sources.drafts().length) return; // not saved: the status line says why
  // One tag, one component: the server refuses two files that define the same element.
  const taken = await tagOwner(tag);
  if (taken && taken !== key) { status(`<${tag}> is already the component in ${taken}: pick another name.`, 'danger'); return; }
  const blocks = await buildingBlocks();
  const used = (Array.isArray(uses) ? uses : []).map((use) => blocks.find((block) => block.key === use)).filter(Boolean)
    .map((block) => ({ path: relativeSpecifier(key, block.key), tag: block.tag, answers: block.answers }));
  // Records: a form that keeps what is sent (its records module made with it, unless there is one),
  // or a page that shows them (src/core/records.js).
  const keepName = kind === 'form' ? String(keep ?? '').trim() : '';
  let keeps = null;
  let newRecords = null;
  if (keepName) {
    const problem = recordsNameProblem(keepName);
    if (problem) { status(problem, 'danger'); return; }
    const at = recordsKey(keepName);
    let existing = null;
    try { existing = await state.workspace.store.read(at); } catch { existing = null; }
    const wanted = fieldsOf(fields).map((f) => f.name);
    if (existing === null) newRecords = { key: at, text: recordsModule({ name: keepName, fields: wanted }) };
    else {
      // Kept with records that already exist: they must keep every field this form sends.
      const have = fieldsOfModule(existing);
      const missing = have ? wanted.filter((name) => !have.includes(name)) : wanted;
      if (missing.length) {
        status(`${at} keeps ${have ? have.join(', ') : 'fields the Builder can\'t read'}, not ${missing.join(', ')}: add those to its fields, or keep this form's records under another name.`, 'danger');
        return;
      }
    }
    keeps = { name: keepName, path: relativeSpecifier(key, at) };
  }
  let showing = null;
  if (page && typeof shows === 'string' && shows) {
    const known = (await recordsInFolder()).find((r) => r.key === shows);
    if (!known) { status(`${shows} isn't a records module the Builder can read.`, 'danger'); return; }
    // Remove, for signed-in people: an app with sign-in, and records that can be removed.
    showing = { name: known.name, path: relativeSpecifier(key, known.key), fields: known.fields, remove: known.removes && hasPeople() };
  }
  if (page && guard && !hasPeople()) { status('A page for signed-in people needs sign-in: New…, Sign-in for people, first.', 'danger'); return; }
  const made = kind === 'form'
    ? formFile({ tag, fields: fieldsOf(fields), keep: keeps })
    : componentFile({ tag, props: parsed, slot: kind === 'component', route, layout: kind === 'frame' ? String(address ?? '').trim() || '/' : '', uses: used, title: page ? titleOf(tag) : '', shows: showing, guard: page && (guard === 'people' || guard === 'owner') ? guard : false });
  if (!made.ok) { status(made.error, 'danger'); return; }
  // What the Builder writes compiles, with the components it uses: else nothing is written.
  let around = {};
  for (const use of uses) {
    try { around = { ...around, ...(await closure(use)) }; } catch { /* a block that can't be read: the check below says what is wrong */ }
  }
  const broken = compileErrors(state.compiler, key, { ...around, [key]: made.text });
  if (broken.length) { status(`${key} wouldn't compile (${broken[0].message}), so nothing was written.`, 'danger'); return; }
  const changes = [{ key, text: made.text, create: true }];
  if (newRecords) {
    changes.push({ key: newRecords.key, text: newRecords.text, create: true });
    // The app's first records: it says where it keeps them (so the helper runs it on a copy), and
    // git leaves them out, if it doesn't already (an app made before records, or by hand).
    changes.push(...await declareData());
  }
  // The page's link in the app's menu, if the menu has one place for it and it still compiles.
  let linked = '';
  let unlinked = '';
  const frame = frameKey();
  if (page && link && frame && frame !== key) {
    try {
      const before = await state.workspace.read(frame);
      const result = linkInFrame(before, { address: route, title: titleOf(tag) });
      if (!result.ok) unlinked = result.why;
      else if (addedErrors(state.compiler, frame, await closure(frame), before, result.text).length) unlinked = 'it wouldn\'t compile with the link';
      else { changes.push({ key: frame, text: result.text, from: before }); linked = frame; }
    } catch (error) {
      unlinked = unreadable(error);
    }
  }
  try {
    await state.workspace.change(changes, `new ${tag}`);
  } catch (error) {
    status(error instanceof Conflict ? (error.key === key ? `${key} already exists: pick another name.` : `${error.message}. Nothing was made.`) : `Couldn't make ${key}: ${error.message}`, 'danger');
    return;
  }
  state.keys = [...new Set([...state.keys, key])].sort();
  if (newRecords) await listOtherFiles();
  state.sources.relist(state.keys);
  if (state.mode === 'folder') app.files = treeOf(state.keys);
  state.mapStale = true;
  if (codeView()) codeView().creating = false;
  const linkNote = linked ? ` Its link is in ${linked}'s menu.` : unlinked ? ` Its link wasn't added to ${frame}: ${unlinked}. Add <a href="${route}"> where you want it.` : '';
  await openFile(key);
  const kept = keeps ? ` What is sent is kept in ${keeps.name} (${recordsKey(keepName)}${newRecords ? ', made with it' : ''}): New…, A page, "It shows records" lists them.` : '';
  const next = kind === 'form' ? `${kept} To put it on a page: New…, A page, and tick <${tag}>. It works once the app runs (Run): the Builder's preview doesn't run the server.` : '';
  status(`Made ${key}.${linkNote} It's yours: edit it here. Undo takes it away${linked ? ', link and all' : ''}.${next}`, linked || !unlinked ? 'success' : 'neutral');
}

// ---- Start an app: a new app's files, from its name and pages (src/core/starter.js) ------------

const startView = () => app.querySelector('builder-start');
/** The files a new app can't be made over: if any is in the folder, say so before anything is written. */
const STARTER_FIXED = ['/package.json', '/server.js', '/README.md', '/.gitignore', '/components/app.zb', '/components/error.zb'];

/** The start of an app in the open folder: the answers so far (kept through an undo of the app). */
async function showStart() {
  const folder = state.folderHandle?.name ?? '';
  if (!state.start || state.start.workspace !== state.workspace) {
    const taken = [];
    for (const key of STARTER_FIXED) {
      try { await state.workspace.store.read(key); taken.push(key); } catch { /* not there: good */ }
    }
    state.start = { workspace: state.workspace, name: folder.replace(/[-_]+/g, ' ').trim(), pages: [{ id: 'p1', title: 'Home', address: '/', auto: true }], next: 2, taken };
  }
  renderStart();
  await setView('start');
}

/** Give the start view the answers, and the files they make or what is wrong with them. */
function renderStart() {
  const view = startView();
  if (!view || !state.start) return;
  const { name, pages, taken } = state.start;
  const plan = appPlan({ name, pages });
  const error = taken.length
    ? `This folder already has ${taken.map((key) => key.slice(1)).join(', ')}: the Builder only starts an app where it would write nothing over. Pick an empty folder with New app….`
    : plan.ok ? '' : plan.error;
  Object.assign(view, {
    folder: state.folderHandle?.name ?? '',
    name,
    pages: pages.map(({ id, title, address }, i) => ({ id, n: i + 1, title, address })),
    files: plan.ok ? plan.files.map(({ key, why }) => ({ key, why })) : [],
    error,
  });
}

function startAnswer(change) {
  if (!state.start) return;
  change(state.start);
  renderStart();
}

/** Write the app: every file as one change (one undo step), then show it on the Map. */
async function makeApp() {
  if (!state.start || state.mode !== 'folder') return;
  const { name, pages } = state.start;
  const plan = appPlan({ name, pages });
  if (!plan.ok || state.start.taken.length) return renderStart();
  const files = Object.fromEntries(plan.files.map(({ key, text }) => [key, text]));
  const broken = plan.files.filter(({ key }) => key.endsWith('.zb')).find(({ key }) => compileErrors(state.compiler, key, files).length);
  if (broken) {
    status(`${broken.key.slice(1)} wouldn't compile: ${compileErrors(state.compiler, broken.key, files)[0].message}. Nothing was written.`, 'danger');
    return;
  }
  const workspace = state.workspace;
  try {
    await workspace.change(plan.files.map(({ key, text }) => ({ key, text, create: true })), `new app ${name.trim()}`);
  } catch (error) {
    if (state.workspace === workspace) status(error instanceof Conflict ? `${error.key.slice(1)} is already in this folder, so nothing was written: start the app in an empty folder.` : `Couldn't make the app: ${error.message}. Nothing was written.`, 'danger');
    return;
  }
  // Another folder (or Zubra UI) opened meanwhile: the app is written, in its folder; this one is shown.
  if (state.workspace !== workspace) return;
  await rescan();
  app.expanded = foldersOf(state.keys);
  state.mapStale = true;
  syncButtons();
  const home = plan.pages.find((page) => page.address === '/');
  await openFile(home.key);
  state.mapSelected = home.key;
  await setView('map');
  status(`Made ${plan.files.length} files: your app is on the Map. One Undo takes them all away. To run it, in a terminal in this folder: npm install, then npm run dev.`, 'success');
}

// ---- Run: the open folder's app, on this computer, through the local helper (ADR 0006) ---------

const runView = () => app.querySelector('builder-run');
const PAIRING = 'zubra-builder:helper';
const RUN_LINES = 1000;
const ACTIVE = new Set(['running', 'ready']);
state.run = { client: null, same: null, helperFolder: '', actions: [], confirming: null, id: '', action: '', runState: '', url: '', lines: [], next: 0, error: '' };
let runPolling = false;
let runKeepalive = null;

/** The pairing the helper's link carried: from the address (then taken out of it), else this tab's. */
function readPairing() {
  const fromLink = pairingOf(location.hash);
  if (fromLink) {
    sessionStorage.setItem(PAIRING, `#helper=${fromLink.port}.${fromLink.token}`);
    // window.history: this module's own history() is undo and redo.
    window.history.replaceState(null, '', `${location.pathname}${location.search}`);
    return fromLink;
  }
  return pairingOf(sessionStorage.getItem(PAIRING) ?? '');
}

/** Pair with a helper (a link pasted, or opened), and ask it what it can run here. */
async function connectHelper(text) {
  const pairing = pairingOf(text);
  if (!pairing) {
    state.run.error = 'That isn\'t a link the helper printed: it looks like http://localhost:5173/#helper=…';
    return renderRun();
  }
  sessionStorage.setItem(PAIRING, `#helper=${pairing.port}.${pairing.token}`);
  state.run.client = helperClient(pairing);
  state.run.error = '';
  await helloHelper();
  clearInterval(runKeepalive);
  // Heard from every 30 seconds while paired: the helper stops what runs when the Builder goes quiet.
  runKeepalive = setInterval(() => { if (state.run.client) helloHelper({ quiet: true }); }, 30_000);
}

/** Ask the helper which folder it is on, and what it can run, for the folder open here. */
async function helloHelper({ quiet = false } = {}) {
  const run = state.run;
  if (!run.client) return renderRun();
  const fingerprint = state.mode === 'folder' && state.folderHandle ? await folderFingerprint(state.folderHandle) : '';
  try {
    const { status: code, body } = await run.client.hello(fingerprint);
    if (code === 401) {
      forgetHelper('The helper doesn\'t know this link: it was started again since. Use the link it printed this time.');
      return;
    }
    if (code !== 200 || !body) throw new Error(body?.error ?? `it answered ${code}`);
    run.helperFolder = body.folder;
    run.same = state.mode === 'folder' ? body.same : null;
    run.actions = body.actions;
    // A run still going from before (the page was reloaded): follow it again.
    const going = body.runs.findLast((r) => ACTIVE.has(r.state));
    if (going && !run.id) Object.assign(run, { id: going.id, action: going.action, runState: going.state, url: going.url ?? '', lines: [], next: 0 });
    if (!quiet) run.error = '';
    if (!quiet) status(run.same ? `Connected to the helper for ${body.folder}.` : `Connected to the helper for ${body.folder}: open that folder to run it.`);
  } catch (error) {
    if (!quiet) run.error = `The helper isn't answering (${error.message}). Start it again, and use the link it prints.`;
  }
  renderRun();
  if (run.id && ACTIVE.has(run.runState)) followRun();
}

function forgetHelper(why) {
  sessionStorage.removeItem(PAIRING);
  clearInterval(runKeepalive);
  Object.assign(state.run, { client: null, same: null, helperFolder: '', actions: [], confirming: null, error: why });
  renderRun();
}

function renderRun() {
  const view = runView();
  if (!view) return;
  const run = state.run;
  const label = (id) => run.actions.find((a) => a.id === id)?.label ?? id;
  Object.assign(view, {
    state: !run.client ? 'off' : run.same === false ? 'other' : 'on',
    folder: state.mode === 'folder' ? state.folderHandle?.name ?? '' : '',
    helperFolder: run.helperFolder,
    actions: run.actions.map((a) => ({ ...a, running: a.id === run.action && ACTIVE.has(run.runState) })),
    confirming: run.confirming,
    run: run.id,
    runAction: run.action ? label(run.action) : '',
    runState: run.runState,
    url: run.runState === 'ready' ? run.url : '',
    log: run.lines.join('\n'),
    error: run.error,
  });
}

/** Run one of the helper's actions; the first time, the person confirms it first. */
async function runAction(id, confirm = false) {
  const run = state.run;
  if (!run.client || state.mode !== 'folder') return;
  const fingerprint = await folderFingerprint(state.folderHandle);
  try {
    // Typed and not saved: the app runs what is in the files.
    await saveDrafts('Saved what you typed before running the app.');
    const { status: code, body } = await run.client.run(id, fingerprint, confirm);
    if (code === 409 && body?.confirm) {
      run.confirming = { id: body.action, label: run.actions.find((a) => a.id === body.action)?.label ?? body.action, command: body.command, script: body.script ?? '', npmrc: Boolean(body.npmrc), before: Array.isArray(body.before) ? body.before.map((step, i) => ({ id: i, command: String(step.command ?? ''), script: String(step.script ?? '') })) : [], testFile: typeof body.testFile === 'string' ? body.testFile : '' };
    } else if (code !== 200) {
      run.error = body?.error ?? `The helper refused (${code}).`;
    } else {
      Object.assign(run, { confirming: null, error: '', id: body.run, action: id, runState: 'running', url: '', lines: [], next: 0 });
      run.actions = run.actions.map((a) => (a.id === id ? { ...a, confirmed: true } : a));
      followRun();
    }
  } catch (error) {
    run.error = `The helper isn't answering (${error.message}). Start it again, and use the link it prints.`;
  }
  renderRun();
}

/** Follow the run's output while it runs (which also keeps the helper hearing from the Builder). */
async function followRun() {
  if (runPolling) return;
  runPolling = true;
  const run = state.run;
  try {
    while (run.client && run.id) {
      const id = run.id;
      const { status: code, body } = await run.client.output(id, run.next);
      if (id !== run.id) continue;
      if (code !== 200 || !body) break;
      run.lines.push(...body.lines);
      if (run.lines.length > RUN_LINES) run.lines.splice(0, run.lines.length - RUN_LINES);
      run.next = body.next;
      const was = run.runState;
      run.runState = body.state;
      // Only an address on this computer is opened.
      run.url = typeof body.url === 'string' && /^http:\/\/localhost:\d{1,5}\/$/.test(body.url) ? body.url : '';
      if (was !== body.state) renderMap();
      if (was !== 'ready' && body.state === 'ready') status(`${state.folderHandle?.name ?? 'The app'} is running: Open the app.`, 'success');
      if (was !== body.state && (body.state === 'failed' || body.state === 'done')) status(body.state === 'done' ? 'It finished.' : 'It stopped with an error: its output says why.', body.state === 'done' ? 'success' : 'danger');
      renderRun();
      if (!ACTIVE.has(body.state)) break;
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  } catch (error) {
    run.error = `The helper isn't answering (${error.message}). Start it again, and use the link it prints.`;
    renderRun();
  } finally {
    runPolling = false;
  }
}

function wire() {
  app.components = libraryIndex.components.map((component) => ({ value: component.name, label: component.name })).sort((a, b) => a.label.localeCompare(b.label));
  app.addEventListener('componentopen', (event) => openLibrary(event.detail));
  app.addEventListener('folderopen', async () => {
    if (!('showDirectoryPicker' in window)) { status('Opening a folder needs the File System Access API (Chrome, Edge).', 'danger'); return; }
    try { await openDirectory(await showDirectoryPicker({ mode: 'readwrite' })); } catch (error) { if (error.name !== 'AbortError') status(error.message, 'danger'); }
  });
  // A file picked in Design's tree (fileopen) or the Code view's list (codeopen).
  const pickFile = (event) => {
    if (typeof event.detail !== 'string' || !state.keys.includes(event.detail)) return;
    // The open file picked again: its component, as when it was opened.
    if (event.detail === state.entry) selectHost();
    else openFile(event.detail);
  };
  app.addEventListener('fileopen', pickFile);
  // The Code view's list: a component (as in Design), or one of the app's other files.
  app.addEventListener('codeopen', async (event) => {
    const key = event.detail;
    if (typeof key !== 'string') return;
    if (state.otherFiles.includes(key)) return openOther(key);
    if (!state.keys.includes(key)) return;
    // openFile leaves the Code view on the other file if the component can't be opened.
    if (key !== state.entry) return openFile(key);
    const fromOther = state.codeEntry !== null;
    state.codeEntry = null;
    if (fromOther) await showCode();
    else selectHost();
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
    state.previewer.tell({ picking: state.picking });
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
  app.addEventListener('newtoggle', () => { if (codeView()) codeView().creating = !codeView().creating; });
  // Start an app (builder-start.zb): the answers, then the files.
  app.addEventListener('startname', (event) => startAnswer((start) => { start.name = String(event.detail ?? ''); }));
  app.addEventListener('startpage', (event) => startAnswer((start) => {
    const { id, field, value } = event.detail ?? {};
    const page = start.pages.find((p) => p.id === id);
    if (!page || (field !== 'title' && field !== 'address')) return;
    page[field] = String(value ?? '');
    // The address follows the name until it is typed itself.
    if (field === 'address') page.auto = false;
    else if (page.auto) page.address = suggestedAddress(page.title, start.pages[0] === page);
  }));
  app.addEventListener('startadd', () => startAnswer((start) => {
    const id = `p${start.next++}`;
    start.pages.push({ id, title: '', address: '', auto: true });
  }));
  app.addEventListener('startremove', (event) => startAnswer((start) => {
    if (start.pages.length > 1) start.pages = start.pages.filter((p) => p.id !== event.detail);
  }));
  app.addEventListener('startmake', () => makeApp());
  // Run (builder-run.zb): the helper's link, its actions, a first run confirmed, stop, the app.
  app.addEventListener('helperlink', (event) => connectHelper(event.detail));
  app.addEventListener('runaction', (event) => { if (typeof event.detail === 'string') runAction(event.detail); });
  app.addEventListener('confirmrun', (event) => { if (typeof event.detail === 'string') runAction(event.detail, true); });
  app.addEventListener('cancelrun', () => { state.run.confirming = null; renderRun(); });
  app.addEventListener('stoprun', async (event) => {
    if (!state.run.client || event.detail !== state.run.id) return;
    try { await state.run.client.stop(state.run.id); } catch { /* not answering: followRun says so */ }
    followRun();
  });
  // A page of the running app, from the Map: its own address in the app's window.
  app.addEventListener('seepage', (event) => {
    const page = state.map?.pages.find((p) => p.key === event.detail);
    if (!page || state.run.runState !== 'ready' || !state.run.url) return;
    if (page.params.length) status(`${page.address} has a part to fill in, so the app opens at its home: add the part in the address bar.`);
    const path = page.params.length ? '' : page.pattern.replace(/^\//, '');
    // Only a page's own address, on the app's own origin.
    if (/^[A-Za-z0-9._~\/-]*$/.test(path)) window.open(`${state.run.url}${path}`, '_blank', 'noopener,noreferrer');
  });
  // The app in its own window: never framed in the Builder (ADR 0003, decision 2).
  app.addEventListener('openapp', (event) => {
    if (typeof event.detail === 'string' && /^http:\/\/localhost:\d{1,5}\/$/.test(event.detail)) window.open(event.detail, '_blank', 'noopener,noreferrer');
  });
  app.addEventListener('newapp', async () => {
    if (!('showDirectoryPicker' in window)) { status('Starting an app needs the File System Access API (Chrome, Edge).', 'danger'); return; }
    try {
      await openDirectory(await showDirectoryPicker({ mode: 'readwrite' }));
      if (state.view !== 'start') status('That folder already has Zubra components, so it is open as it is. To start a new app, pick an empty folder.');
    } catch (error) { if (error.name !== 'AbortError') status(error.message, 'danger'); }
  });
  app.addEventListener('framechange', (event) => {
    state.inFrame = Boolean(event.detail);
    app.inFrame = state.inFrame;
    refresh();
  });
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
    const origin = location.origin;
    const absolute = (map) => Object.fromEntries(Object.entries(map).map(([spec, url]) => [spec, origin + url]));
    state.previewer = createPreview({
      compiler: state.compiler,
      frames: iframeFrames(window),
      assets: { origin, runtime: absolute(previewImports.runtime), styles: [`${origin}/__preview/theme/default.css`, `${origin}/__preview/demo.css`], imports: absolute(previewImports.vendor) },
      demos,
      manifestOf,
      // A file gone: the folder is listed again (a Zubra UI copy is in memory: nothing to list).
      relist: () => rescan(),
      onPick,
      onNote: ({ text, tone }) => status(text, tone),
    });
    await customElements.whenDefined('builder-app');
    await customElements.whenDefined('builder-inspector');
    wire();
    // Opened from the helper's link: pair with it. The link opened where the Builder already is
    // changes only the address's #fragment (no reload): that pairs too.
    const pair = () => {
      const fresh = pairingOf(location.hash);
      const pairing = readPairing();
      if (pairing) connectHelper(`#helper=${pairing.port}.${pairing.token}`).then(() => { if (fresh && state.mode === 'folder' && state.run.same) setView('run'); });
    };
    pair();
    addEventListener('hashchange', () => { if (pairingOf(location.hash)) pair(); });
    document.documentElement.dataset.ready = '';
  })(),
  openLibrary: (name) => openLibrary(name),
  openDirectory: (handle) => openDirectory(handle),
  map: () => state.map,
  state: () => ({ view: state.view ?? 'design', mode: state.mode, entry: state.entry, selection: state.selection, canUndo: Boolean(state.workspace?.canUndo), canRedo: Boolean(state.workspace?.canRedo), text: state.entry ? state.workspace.files.get(state.entry) : null }),
};
