// The inspector: one Zubra UI control per prop of the selected component, from its manifest.
// A union of strings is a select-field, a boolean a toggle-switch, a number or string a
// text-field, anything else a text-field that takes a literal. A prop the Builder can't edit
// (an expression, a required prop, a two-way binding) is shown disabled, with the reason.
import { bindingOf, literalText, shownValue, valueFromInput } from '../core/props.js';

const make = (tag, props = {}, attrs = {}) => {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  Object.assign(element, props);
  return element;
};

/**
 * Fill `container` with a row per prop.
 * @param {object} options
 * @param {object} options.doc the scanned file the selected tag is in
 * @param {object} options.element the selected tag
 * @param {Array} options.props propsOf(manifest declaration)
 * @param {boolean} options.host whether the tag is the component's own host (its defaults)
 * @param {(prop, value) => void} options.onEdit
 * @param {(prop) => void} options.onReset
 */
export function renderInspector(container, { doc, element, props, host, onEdit, onReset }) {
  const rows = [];
  for (const prop of props) {
    const binding = bindingOf(doc, element, prop, { host });
    const value = shownValue(prop, binding);
    const row = make('div', {}, { class: 'prop', 'data-prop': prop.name, 'data-control': prop.control });
    const why = binding.editable ? '' : binding.reason;
    // On the component's own host tag the value is the default; elsewhere, say what it would be.
    const fallback = !host && prop.default !== null ? `default ${prop.default}` : '';
    const unset = !host && binding.current.kind === 'absent' ? 'not set' : '';
    const description = [prop.type, host ? 'default' : '', unset, fallback, why].filter(Boolean).join(' · ');
    row.dataset.state = host ? 'default' : binding.current.kind === 'absent' ? 'unset' : 'set';
    let control;
    if (prop.control === 'choice') {
      const options = prop.choices.map((choice) => ({ value: choice, label: choice === '' ? '(empty)' : choice }));
      control = make('select-field', { label: prop.name, description, options, value: String(value ?? ''), disabled: !binding.editable });
      control.addEventListener('valuechange', (event) => onEdit(prop, event.detail));
    } else if (prop.control === 'boolean') {
      control = make('toggle-switch', { label: prop.name, description, checked: Boolean(value), disabled: !binding.editable });
      control.addEventListener('checkedchange', (event) => onEdit(prop, event.detail));
    } else {
      const literal = prop.control === 'literal';
      const text = literal ? literalText(value) : value === undefined || value === null ? '' : String(value);
      control = make('text-field', { label: prop.name, description, value: text, type: prop.control === 'number' ? 'number' : 'text', disabled: !binding.editable, rows: literal && text.length > 40 ? 3 : 0 });
      // Commit when the field is left or Enter is pressed (the input's own `change`), not on every
      // keystroke: one edit, one undo step.
      control.addEventListener('change', () => {
        const parsed = valueFromInput(prop, control.value);
        if (parsed.error) {
          control.error = `Expected ${parsed.error}`;
          return;
        }
        control.error = '';
        onEdit(prop, parsed.value);
      });
    }
    row.append(control);
    if (!host && binding.attr && binding.editable) {
      const reset = make('action-button', { variant: 'ghost', size: 'sm', label: `Remove ${prop.name}, back to its default` }, { 'data-reset': prop.name });
      reset.textContent = 'Reset';
      reset.addEventListener('click', () => onReset(prop));
      row.append(reset);
    }
    rows.push(row);
  }
  container.replaceChildren(...rows);
}
