// What the preview renders for a component: its tag, with Zubra UI's demo content where the
// component's own file leaves a prop empty. A prop with a real default in the file is never
// overridden by the demo, so editing that default shows in the preview.
import { readValue } from '../core/values.js';

export const kebab = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * A default that renders nothing: empty text, null, an empty list, or an object whose every field
 * is itself a placeholder (chat-message's `{ id: "", author: "", text: "", time: 0, ... }`).
 */
const isEmpty = (value, nested = false) => {
  if (value === '' || value === null || value === undefined) return true;
  if (nested && (value === 0 || value === false)) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.values(value).every((field) => isEmpty(field, true));
  return false;
};

/** The host tag's props whose default is empty, by attribute name (kebab-case, no `:model`). */
export function emptyDefaults(doc) {
  const empty = new Set();
  if (!doc.host) return empty;
  for (const attr of doc.host.tag.attrs) {
    if (attr.spread) continue;
    const name = doc.src.slice(attr.name.start, attr.name.end).replace(/:model$/, '');
    const current = readValue(doc.src, attr);
    if ((current.kind === 'text' || current.kind === 'literal') && isEmpty(current.value)) empty.add(kebab(name));
  }
  return empty;
}

/**
 * The preview instance for the component in `doc`: `{ tag, at, attrs, props, html, opener,
 * trigger }`. `demo` is Zubra UI's demo for that tag (site/demos.js), or undefined.
 */
export function instanceFor(doc, demo, fileIndex = 0) {
  const tag = doc.host?.name ?? 'div';
  const at = `${fileIndex}:${doc.host?.start ?? 0}`;
  if (!demo) return { tag, at, attrs: {}, props: {}, html: '' };
  const empty = emptyDefaults(doc);
  const attrs = Object.fromEntries(Object.entries(demo.attrs ?? {}).filter(([name]) => empty.has(kebab(name))));
  const props = Object.fromEntries(Object.entries(demo.props ?? {}).filter(([name]) => empty.has(kebab(name))));
  return {
    tag,
    at,
    attrs,
    props,
    html: demo.html ?? '',
    opener: demo.opener ? { label: String(demo.opener).replace('Ctrl K', 'Open') } : null,
    trigger: demo.trigger ? { label: 'Show', event: demo.trigger.event, detail: demo.trigger.detail } : null,
  };
}
