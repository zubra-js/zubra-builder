// What the compiler makes of a component, every way it can: the Workbench's output tabs. One
// function, outputsOf. Pure: the compiler is passed in, nothing is written.
//
// Each output says, in plain words, what it is for, so someone who knows JavaScript but not Zubra
// can see what their `.zb` file becomes.
import { serverFunctions } from './explain.js';

/** The outputs, in the order the Workbench shows them. */
const OUTPUTS = [
  { id: 'html', emit: 'html', label: 'Server HTML', language: 'html', about: 'The HTML the server sends for this component, rendered with its default props. This is what people see before any JavaScript runs.' },
  { id: 'js', emit: 'js', label: 'Element module', language: 'javascript', about: 'The JavaScript module that defines the custom element in the browser (it uses @zubra/runtime). The app imports this.' },
  { id: 'element', emit: 'element', label: 'Standalone element', language: 'javascript', about: 'The same element as one plain class with no runtime import: what you would write by hand with customElements.define.' },
  { id: 'css', emit: 'css', label: 'CSS', language: 'css', about: 'The component\'s <style>, scoped so it only reaches this component.' },
  { id: 'dts', emit: 'dts', label: 'Types', language: 'typescript', about: 'TypeScript declarations for the element and its props, so editors can check code that uses it.' },
  { id: 'server', emit: 'server', label: 'Server half', language: 'javascript', about: 'What runs on the server, never in the browser: a page\'s `load` and route, and a component\'s \'use server\' functions (what its forms post to).', pagesOnly: true },
  { id: 'interface', emit: 'interface', label: 'Interface', language: 'json', about: 'What the router and tools read about the component: its tag, props, slots, events and route.' },
  { id: 'manifest', emit: 'manifest', label: 'Manifest', language: 'json', about: 'The component\'s description in the Custom Elements Manifest standard, read by documentation tools and IDEs.' },
  { id: 'html-data', emit: 'html-data', label: 'Editor data', language: 'json', about: 'Autocomplete data for HTML editors (VS Code\'s customData format): the tag and its attributes.' },
  { id: 'tsx', emit: 'tsx', label: 'Framework wrapper', language: 'typescript', about: 'A typed wrapper that lets React and other JSX frameworks use the element like their own component.' },
];

/**
 * Every output for component `key`, compiled from `files` (the component and what it imports, by
 * key; the component's text may be an unsaved draft). Returns
 * `[{ id, label, language, about, ok, text, problems }]`, one per output. A failed output says why
 * in `problems` (`[{ line, column, message, code }]`), never throws.
 */
export function outputsOf(compiler, key, files) {
  let isPage = false;
  try {
    const described = compiler.request({ emit: 'interface', path: key, files });
    isPage = described.ok && JSON.parse(described.output).route?.kind === 'page';
  } catch { isPage = false; }
  // A component with a server function (what a form posts to) has a server half too.
  if (serverFunctions(files[key] ?? '').length) isPage = true;
  return OUTPUTS.map(({ id, emit, label, language, about, pagesOnly }) => {
    if (pagesOnly && !isPage) return { id, label, language, about, ok: false, text: '', problems: [], note: 'Only pages, and components with a \'use server\' function, have a server half: this one has neither.' };
    let response;
    try {
      response = compiler.request({ emit, path: key, files });
    } catch (error) {
      response = { ok: false, error: error.message };
    }
    if (response.ok) return { id, label, language, about, ok: true, text: pretty(response.output, language), problems: warningsOf(response) };
    const problems = (response.diagnostics ?? []).map((d) => ({ line: d.line ?? 0, column: d.column ?? 0, message: d.message, code: d.code ?? '' }));
    if (!problems.length && response.error) problems.push({ line: 0, column: 0, message: response.error, code: '' });
    return { id, label, language, about, ok: false, text: '', problems };
  });
}

const warningsOf = (response) => (response.diagnostics ?? []).map((d) => ({ line: d.line ?? 0, column: d.column ?? 0, message: d.message, code: d.code ?? '', warning: true }));

/** JSON outputs indented; the rest as the compiler wrote them. */
function pretty(text, language) {
  if (language !== 'json') return text;
  try { return `${JSON.stringify(JSON.parse(text), null, 2)}\n`; } catch { return text; }
}
