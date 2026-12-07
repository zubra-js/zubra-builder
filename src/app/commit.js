// What a committed inspector control turns into: the edit for the tag the inspector showed. The
// controller (main.js) runs these through Workspace.edit, and so does the acceptance test
// (test/components.test.js): one code path. Pure, no DOM.
import { EditRefused, addedErrors, compileErrors, errorsAdded } from '../core/edit.js';
import { propEdit, resetEdit, valueFromInput } from '../core/props.js';
import { elementAtPath } from '../core/scanner.js';

/**
 * What the inspector shows, as an edit target: `{ key, path, tag, props, host }`. `path` finds
 * the tag again in the file's current text (scanner.js pathOf / elementAtPath).
 */

/**
 * A change to the target's tag. Edits wait their turn, and the selection may move meanwhile: the
 * edit still goes to that tag, and is refused if the tag at that place is no longer the one shown.
 */
export function onTag(target, change) {
  return (current) => {
    const element = elementAtPath(current, target.path);
    if (!element || element.name !== target.tag) throw new EditRefused(`<${target.tag}> is no longer where it was in ${target.key}; select it again`);
    return change(current, element);
  };
}

/**
 * A control's input for prop `name`, as the inspector sends it (a choice's string, a switch's
 * boolean, a field's text). Returns `{ error }` (nothing to write), or `{ label, value, make }`
 * for Workspace.edit.
 */
export function propCommit(target, name, input) {
  const prop = target?.props.find((p) => p.name === name);
  if (!prop) return { error: `no prop ${name}` };
  const read = valueFromInput(prop, input);
  if (read.error) return { error: `Expected ${read.error}`, prop };
  return { prop, label: name, value: read.value, make: onTag(target, (current, element) => propEdit(current, element, prop, read.value, { host: target.host })) };
}

/**
 * The Workspace's `verify` step: an edit may add no compile error, to its own file or to any file
 * that uses it (a component's new default changes what its users may pass). The pipeline already
 * refuses one that wouldn't parse; this catches a value the compiler rejects, such as a literal of
 * the wrong kind for a prop. Errors a file already had don't count.
 *
 * - `filesFor(key)`: the file and what it imports, by key.
 * - `importersOf(key)`: the keys of the files that import `key`, directly or not.
 *
 * Returns a warning (a string) when the edit couldn't be checked: the compiler reports only a
 * file's first error, so in a file that already has one, a new error can't be seen.
 */
export function verifier(compiler, filesFor, importersOf = async () => []) {
  return async (key, before, after) => {
    const own = await filesFor(key);
    const added = addedErrors(compiler, key, own, before, after);
    if (added.length) throw new EditRefused('the edit would stop the file compiling', added);
    for (const user of await importersOf(key)) {
      const files = await filesFor(user);
      const broken = errorsAdded(compiler, user, { ...files, [key]: before }, { ...files, [key]: after });
      if (broken.length) throw new EditRefused(`the edit would stop ${user}, which uses this file, compiling`, broken);
    }
    if (compileErrors(compiler, key, own, before).length) return `the Builder couldn't check this edit: ${key} already has a compile error, and the compiler reports only the first.`;
    return null;
  };
}

/** Reset for prop `name`: `{ label, make }`, or null if the target has no such prop. */
export function resetCommit(target, name) {
  const prop = target?.props.find((p) => p.name === name);
  return prop ? { prop, label: `reset ${name}`, make: onTag(target, (current, element) => resetEdit(current, element, prop)) } : null;
}
