// A workspace: the files the Builder has open, the one way they change (an edit through the
// pipeline in edit.js), and the history of those changes. The UI and the tests both go through
// `Workspace.edit`, `undo` and `redo`, so what the tests check is what the UI does.
import { applyEdit } from './edit.js';
import { scan } from './scanner.js';
import { Conflict } from './stores.js';

export class Workspace extends EventTarget {
  /**
   * @param {object} options
   * @param {ReturnType<import('./compiler.js').compilerFrom>} options.compiler
   * @param {Store} options.store where the files live (stores.js)
   * @param {'if-clean' | 'always' | 'never'} [options.format] when edited lines are laid out
   */
  constructor({ compiler, store, format = 'if-clean', verify = null }) {
    super();
    this.compiler = compiler;
    this.store = store;
    this.format = format;
    // `verify(key, before, after)`, before an edit is written: throws EditRefused to refuse it
    // (the controller checks that the edit adds no compile error).
    this.verify = verify;
    this.files = new Map();
    this.done = [];
    this.undone = [];
    this.queue = Promise.resolve();
  }

  /**
   * Run changes one after another: an edit made while another is being written starts from the
   * text that one wrote, never from the text before it.
   */
  serial(step) {
    const run = this.queue.then(step, step);
    this.queue = run.catch(() => {});
    return run;
  }

  /** Every `.zb` file's key in the store. */
  keys() {
    return this.store.keys();
  }

  /** A file's text, read once and then kept in step with every edit. */
  async read(key) {
    if (!this.files.has(key)) this.files.set(key, await this.store.read(key));
    return this.files.get(key);
  }

  /** The text the workspace holds for a file (read, then kept in step with every change), or undefined. */
  held(key) {
    return this.files.get(key);
  }

  /** A file's scanned document, from the text the workspace holds. */
  async doc(key) {
    return scan(await this.read(key));
  }

  /** Every file the workspace has read, as the compiler's `files`. */
  async filesFor(keys) {
    const files = {};
    for (const key of keys) files[key] = await this.read(key);
    return files;
  }

  /**
   * Make one edit: `make(doc)` returns `{ start, end, text, region? }` for the file as it is now,
   * or null. The edit goes through the pipeline (edit.js `applyEdit`), the file is written, and
   * the change goes on the undo stack. Returns `{ changed, formatted, before, after }`.
   */
  edit(key, make, label = 'edit') {
    return this.serial(() => this.#edit(key, make, label));
  }

  async #edit(key, make, label) {
    const before = await this.read(key);
    const edit = make(scan(before));
    const result = applyEdit(this.compiler, key, before, edit, { format: this.format });
    if (!result.changed) return { changed: false, formatted: false, before, after: before };
    // A warning when the edit could not be checked (the file already has a compile error).
    const warning = this.verify ? (await this.verify(key, before, result.text)) ?? null : null;
    await this.store.write(key, result.text, before);
    this.files.set(key, result.text);
    this.done.push({ key, before, after: result.text, label });
    this.undone.length = 0;
    this.#changed(key, 'edit');
    return { changed: true, formatted: result.formatted, before, after: result.text, warning };
  }

  /**
   * Save a whole new text for a file, as written by the person in the code editor: one undo step.
   * Unlike `edit`, nothing is laid out and nothing is refused for not compiling (the person is
   * writing; the Workbench shows the problems). Another editor's change is still never overwritten
   * (a Conflict). Returns `{ changed, before, after }`.
   */
  replace(key, text, label = 'save') {
    return this.serial(async () => {
      const before = await this.read(key);
      if (before === text) return { changed: false, before, after: before };
      await this.store.write(key, text, before);
      this.#record(key, before, text, label, 'edit');
      return { changed: true, before, after: text };
    });
  }

  /**
   * Make a new file: one undo step (undo removes it, if nobody changed it since). Throws a
   * Conflict if a file is already there.
   */
  create(key, text, label = `new ${key}`) {
    return this.serial(async () => {
      await this.store.write(key, text, null);
      this.#record(key, null, text, label, 'create');
      return { changed: true, before: null, after: text };
    });
  }

  /**
   * Write several files as one change: one undo step, all or nothing (a new app, or a new page
   * and the link to it in the app's frame). `changes` is `[{ key, text, create, from }]`: with
   * `create`, the file must not exist yet; without, `from` is the text the new one was made from,
   * and if the file isn't that any more (a save, another editor) it is a Conflict: nothing is
   * written over a change the new text didn't see. If any write fails, the ones made before it
   * are put back, and the error is thrown (a Conflict names its file). Returns `{ changed, keys }`.
   */
  change(changes, label) {
    return this.serial(async () => {
      const written = [];
      try {
        for (const { key, text, create = false, from } of changes) {
          const before = create ? null : await this.read(key);
          if (!create && from !== undefined && from !== before) throw new Conflict(key);
          await this.store.write(key, text, before);
          written.push({ key, before, after: text });
        }
      } catch (error) {
        for (const step of written.reverse()) {
          try { await this.store.write(step.key, step.before, step.after); } catch { /* as much as can be put back */ }
        }
        throw error;
      }
      const group = { label };
      for (const step of written) {
        this.#hold(step.key, step.after);
        this.done.push({ ...step, label, group });
      }
      this.undone.length = 0;
      if (written.length) this.#changed(written[0].key, 'change');
      return { changed: written.length > 0, keys: written.map((step) => step.key) };
    });
  }

  #record(key, before, after, label, cause) {
    this.#hold(key, after);
    this.done.push({ key, before, after, label });
    this.undone.length = 0;
    this.#changed(key, cause);
  }

  /** The held text of a file; null: it doesn't exist (any more). */
  #hold(key, text) {
    if (text === null) this.files.delete(key);
    else this.files.set(key, text);
  }

  get canUndo() { return this.done.length > 0; }
  get canRedo() { return this.undone.length > 0; }

  /**
   * Put the last change's files back as they were. Returns its step (`keys`: every file it put
   * back), or null.
   */
  undo() {
    return this.serial(() => this.#move(this.done, this.undone, 'undo'));
  }

  /** The steps on top of `stack` that are one change: the top one, and those in its group. */
  #top(stack) {
    const top = stack.at(-1);
    if (!top) return [];
    let i = stack.length - 1;
    while (i > 0 && top.group && stack[i - 1].group === top.group) i--;
    return stack.slice(i).reverse(); // the last written first
  }

  /**
   * Undo (or redo) the change on top of `from`: each of its files written back, the last written
   * first (redo: the first). If one can't be, those already written back are put forward again, so
   * a change is never left half undone.
   */
  async #move(from, to, direction) {
    const undo = direction === 'undo';
    const steps = undo ? this.#top(from) : this.#top(from).reverse();
    if (!steps.length) return null;
    const moved = [];
    try {
      for (const step of steps) {
        await this.#writeBack(step, undo ? step.before : step.after, undo ? step.after : step.before);
        moved.push(step);
      }
    } catch (error) {
      for (const step of moved.reverse()) {
        try { await this.store.write(step.key, undo ? step.after : step.before, undo ? step.before : step.after); } catch { /* as much as can be put back */ }
      }
      throw error;
    }
    for (const step of steps) this.#hold(step.key, undo ? step.before : step.after);
    from.splice(from.length - steps.length, steps.length);
    // Kept in the order they were written, whichever stack: the next move takes them as one again.
    to.push(...(undo ? [...steps].reverse() : steps));
    this.#changed(steps[0].key, direction);
    return { ...steps[0], keys: steps.map((step) => step.key) };
  }

  /**
   * Write a history step's text back. A file another editor changed is a Conflict (the caller
   * reloads it). One that can't be written at all (deleted, renamed, no longer UTF-8) would leave
   * the step on top for good: its history is dropped, and the error says which file (`key`).
   */
  async #writeBack(step, text, expected) {
    try {
      await this.store.write(step.key, text, expected);
    } catch (error) {
      if (!(error instanceof Conflict)) {
        this.files.delete(step.key);
        this.done = this.done.filter((s) => s.key !== step.key);
        this.undone = this.undone.filter((s) => s.key !== step.key);
        this.#changed(step.key, 'gone');
        if (error && typeof error === 'object') error.key = step.key;
      }
      throw error;
    }
  }

  /** Make the last undone change again. Returns its step (`keys`: every file), or null. */
  redo() {
    return this.serial(() => this.#move(this.undone, this.done, 'redo'));
  }

  /**
   * Re-read a held file. If another editor changed it, take its new text and drop its history
   * (those steps no longer apply). Returns whether it had changed: `true`, `false`, or `'gone'`
   * if it was deleted or renamed (it is forgotten, with its history).
   */
  sync(key) {
    return this.serial(async () => {
      if (!this.files.has(key)) return false;
      let now;
      try {
        now = await this.store.read(key);
      } catch (error) {
        if (error?.name !== 'NotFoundError') throw error;
        this.files.delete(key);
        this.done = this.done.filter((step) => step.key !== key);
        this.undone = this.undone.filter((step) => step.key !== key);
        this.#changed(key, 'gone');
        return 'gone';
      }
      if (now === this.files.get(key)) return false;
      this.files.set(key, now);
      this.done = this.done.filter((step) => step.key !== key);
      this.undone = this.undone.filter((step) => step.key !== key);
      this.#changed(key, 'outside');
      return true;
    });
  }

  /** Forget the held copy of a file (it changed outside the Builder) and its history. */
  reload(key) {
    return this.serial(() => this.#reload(key));
  }

  async #reload(key) {
    this.files.delete(key);
    this.done = this.done.filter((step) => step.key !== key);
    this.undone = this.undone.filter((step) => step.key !== key);
    await this.read(key);
    this.#changed(key, 'reload');
  }

  #changed(key, cause) {
    this.dispatchEvent(new CustomEvent('change', { detail: { key, cause } }));
  }
}
