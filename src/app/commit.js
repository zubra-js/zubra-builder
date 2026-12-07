// What a committed inspector control turns into: the edit for the tag the inspector showed. The
// controller (main.js) runs these through Workspace.edit, and so does the acceptance test
// (test/components.test.js): one code path. Pure, no DOM.
import { EditRefused, addedErrors } from '../core/edit.js';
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
 * The Workspace's `verify` step: an edit may add no compile error to its file (the pipeline
 * already refuses one that wouldn't parse; this catches a value the compiler rejects, such as a
 * literal of the wrong kind for a prop). Errors the file already had don't count.
 * `filesFor(key)` gives the file and what it imports, by key.
 */
export function verifier(compiler, filesFor) {
  return async (key, before, after) => {
    const added = addedErrors(compiler, key, await filesFor(key), before, after);
    if (added.length) throw new EditRefused('the edit would stop the file compiling', added);
  };
}

/** Reset for prop `name`: `{ label, make }`, or null if the target has no such prop. */
export function resetCommit(target, name) {
  const prop = target?.props.find((p) => p.name === name);
  return prop ? { prop, label: `reset ${name}`, make: onTag(target, (current, element) => resetEdit(current, element, prop)) } : null;
}
