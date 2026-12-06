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

/** A demo value that names a file of Zubra UI's site (`gallery/gallery.json`): not in the package, so not in the preview. */
const siteFile = (value) => typeof value === 'string' && /^(?![a-z]+:|\/)[^\s]+\.json$/i.test(value);

/** A placeholder photo: an SVG `data:` URL, which the preview's Content Security Policy allows. */
const photo = (hue, width, height, alt) => ({
  src: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="hsl(${hue} 45% 62%)"/><circle cx="${width * 0.7}" cy="${height * 0.3}" r="${Math.min(width, height) / 8}" fill="hsl(${hue} 70% 88%)"/></svg>`)}`,
  alt, width, height, caption: alt,
});

/** Demo content the Builder adds where Zubra UI's demo needs a file of its site. */
const BUILDER_DEMOS = {
  'image-gallery': { props: { items: [photo(200, 640, 420, 'Sample photo 1'), photo(28, 420, 560, 'Sample photo 2'), photo(140, 600, 400, 'Sample photo 3'), photo(270, 480, 480, 'Sample photo 4')] } },
};

/**
 * The preview instance for the component in `doc`: `{ tag, at, attrs, props, html, opener,
 * trigger }`. `demo` is Zubra UI's demo for that tag (site/demos.js), or undefined.
 */
export function instanceFor(doc, demo, fileIndex = 0) {
  const tag = doc.host?.name ?? 'div';
  const at = `${fileIndex}:${doc.host?.start ?? 0}`;
  if (!demo) return { tag, at, attrs: {}, props: {}, html: '' };
  const empty = emptyDefaults(doc);
  const extra = BUILDER_DEMOS[tag] ?? {};
  const attrs = Object.fromEntries(Object.entries(demo.attrs ?? {}).filter(([name, value]) => empty.has(kebab(name)) && !siteFile(value)));
  const props = Object.fromEntries(Object.entries({ ...demo.props, ...extra.props }).filter(([name]) => empty.has(kebab(name))));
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
