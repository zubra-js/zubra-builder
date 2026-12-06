// The inspector's rows: one per prop of the selected component, from its manifest, saying what
// control it gets, what it shows, and whether (and why not) it can be edited. Pure data, for
// <builder-inspector> (src/app/views/builder-inspector.zb) and for the tests.
//
// A union of strings is a select of its values, a boolean a switch, a number or string a text
// field, anything else a text field that takes a literal.
import { bindingOf, literalText, shownValue } from '../core/props.js';

/**
 * @param {object} doc the scanned file the selected tag is in
 * @param {object} element the selected tag
 * @param {Array} props propsOf(manifest declaration)
 * @param {boolean} host whether the tag is the component's own host (its attributes are defaults)
 * @param {object} [errors] a message per prop name, for a value the Builder refused
 */
export function inspectorRows(doc, element, props, host, errors = {}) {
  return props.map((prop) => {
    const binding = bindingOf(doc, element, prop, { host });
    const value = shownValue(prop, binding);
    const unset = !host && binding.current.kind === 'absent';
    const state = host ? (binding.editable ? 'default' : 'read-only') : unset ? 'unset' : binding.editable ? 'set' : 'read-only';
    const description = [
      prop.type,
      host && binding.editable ? 'default' : '',
      unset ? 'not set' : '',
      !host && prop.default !== null ? `default ${prop.default}` : '',
      binding.editable ? '' : binding.reason,
    ].filter(Boolean).join(' · ');
    const row = { name: prop.name, control: prop.control, state, description, editable: binding.editable, resettable: !host && Boolean(binding.attr) && binding.editable, error: errors[prop.name] ?? '' };
    if (prop.control === 'choice') {
    const choices = prop.choices.map((choice) => ({ value: choice, label: choice === '' ? '(empty)' : choice }));
    // A value written that isn't one of its type's (the compiler takes it): shown as written, not
    // as a blank choice.
    if (typeof value === 'string' && !prop.choices.includes(value)) choices.unshift({ value, label: `${value} (not one of its values)` });
    return { ...row, choices, value: String(value ?? '') };
  }
    if (prop.control === 'boolean') return { ...row, value: Boolean(value) };
    const text = prop.control === 'literal' ? literalText(value) : value === undefined || value === null ? '' : String(value);
    return { ...row, value: text, inputType: prop.control === 'number' ? 'number' : 'text', lines: prop.control === 'literal' && text.length > 40 ? 3 : 0 };
  });
}
