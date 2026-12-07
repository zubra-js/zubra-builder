// The Workbench's code editor and output viewers: CodeMirror 6 behind a small interface, so the
// controller never deals with CodeMirror itself. A `.zb` file is edited as HTML (CodeMirror's
// HTML mode reads <script> as JavaScript and <style> as CSS); Zubra's `{…}` expressions in the
// template are marked so they stand out.
import { basicSetup } from 'codemirror';
import { EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, keymap } from '@codemirror/view';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { css } from '@codemirror/lang-css';
import { json } from '@codemirror/lang-json';
import { lintGutter, setDiagnostics } from '@codemirror/lint';

const LANGUAGES = {
  zubra: () => html({ autoCloseTags: true, selfClosingTags: false }),
  html: () => html(),
  javascript: () => javascript(),
  typescript: () => javascript({ typescript: true }),
  css: () => css(),
  json: () => json(),
  text: () => [],
};

/** `{…}` in a template: marked as code, so the HTML around it reads as markup. */
const braces = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.find(view); }
  update(update) { if (update.docChanged || update.viewportChanged) this.decorations = this.find(update.view); }
  find(view) {
    const marks = [];
    const text = view.state.doc.toString();
    const scriptEnd = text.lastIndexOf('</script>');
    const styleEnd = text.lastIndexOf('</style>');
    const from = Math.max(scriptEnd, styleEnd, 0);
    let depth = 0;
    let start = -1;
    for (let i = from; i < text.length; i++) {
      if (text[i] === '{') { if (depth++ === 0) start = i; } else if (text[i] === '}' && depth > 0 && --depth === 0) marks.push(Decoration.mark({ class: 'cm-zb-expression' }).range(start, i + 1));
    }
    return Decoration.set(marks, true);
  }
}, { decorations: (plugin) => plugin.decorations });

/** A line picked in the Explain panel, shown briefly. */
const flash = StateEffect.define();
const flashField = StateField.define({
  create: () => Decoration.none,
  update(marks, transaction) {
    marks = marks.map(transaction.changes);
    for (const effect of transaction.effects) if (effect.is(flash)) marks = effect.value === null ? Decoration.none : Decoration.set([Decoration.line({ class: 'cm-zb-flash' }).range(effect.value)]);
    return marks;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13px' },
  '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
  '.cm-zb-expression': { backgroundColor: 'color-mix(in srgb, #6366f1 12%, transparent)', borderRadius: '2px' },
  '.cm-zb-flash': { backgroundColor: 'color-mix(in srgb, #f59e0b 22%, transparent)' },
});

/**
 * An editor in `host` (an element). `onChange(text)` after each change; `onSave()` on Ctrl+S or
 * Cmd+S. Returns `{ get(), set(text, language), goTo(line), problems(list), focus(), destroy() }`;
 * `language` is zubra (the default), javascript, typescript, json, css, html or text;
 * `problems` takes `[{ line, column, message, warning }]` (1-based lines).
 */
export function createEditor(host, { onChange = () => {}, onSave = () => {} } = {}) {
  // The file's language (`{…}` marked in .zb only).
  let current = 'zubra';
  const modeFor = (language) => (language === 'zubra' ? [LANGUAGES.zubra(), braces] : (LANGUAGES[language] ?? LANGUAGES.text)());
  const stateFor = (text, language) => EditorState.create({
    doc: text,
    extensions: [
      keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => { onSave(); return true; } }]),
      basicSetup,
      modeFor(language),
      flashField,
      lintGutter(),
      theme,
      EditorView.updateListener.of((update) => { if (update.docChanged) onChange(update.state.doc.toString()); }),
    ],
  });
  const view = new EditorView({ parent: host, state: stateFor('', current) });
  return {
    get: () => view.state.doc.toString(),
    /**
     * Show a file's text (opened, or changed by an undo): not reported as a change, and with an
     * editing history of its own, so Ctrl+Z in the editor never brings back another file's text.
     */
    set(text, language = 'zubra') {
      if (text === view.state.doc.toString() && language === current) return;
      current = language;
      view.setState(stateFor(text, language));
    },
    goTo(line) {
      const at = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines))).from;
      view.dispatch({ selection: { anchor: at }, effects: [EditorView.scrollIntoView(at, { y: 'center' }), flash.of(at)] });
      view.focus();
      setTimeout(() => view.dispatch({ effects: flash.of(null) }), 1200);
    },
    problems(list) {
      const doc = view.state.doc;
      const diagnostics = list.filter((p) => p.line > 0).map((p) => {
        const line = doc.line(Math.min(p.line, doc.lines));
        const from = Math.min(line.from + Math.max(0, (p.column ?? 1) - 1), line.to);
        return { from, to: Math.max(from, line.to), severity: p.warning ? 'warning' : 'error', message: p.message };
      });
      view.dispatch(setDiagnostics(view.state, diagnostics));
    },
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}

/** A read-only viewer in `host` for an output. Returns `{ show(text, language) }`. */
export function createViewer(host) {
  let view = null;
  return {
    show(text, language) {
      view?.destroy();
      view = new EditorView({ parent: host, state: EditorState.create({ doc: text, extensions: [basicSetup, (LANGUAGES[language] ?? LANGUAGES.html)(), EditorState.readOnly.of(true), EditorView.editable.of(false), theme] }) });
    },
  };
}
