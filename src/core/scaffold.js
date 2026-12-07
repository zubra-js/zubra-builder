// New files for the Workbench: a component, a page or a frame, written the way Zubra expects, from
// a few answers. One function, componentFile. Pure: it returns text; the Workbench writes it.
// Every file it makes compiles (test/workbench.test.js).
import { writeValue } from './values.js';

/** The kinds of prop the form offers, and how each is written as a starting value. */
const KINDS = {
  // As the edit pipeline writes values (src/core/values.js): a host tag's text is taken literally,
  // so no entities: quotes when they fit, {"…"} when they don't.
  text: { type: 'string', start: (value = '') => writeValue(String(value), undefined, { useSite: false }) },
  number: { type: 'number', start: (value = 0) => `{${Number(value) || 0}}` },
  'yes/no': { type: 'boolean', start: (value = false) => `{${value === true || value === 'true'}}` },
  list: { type: 'unknown[]', start: () => '{[]}' },
};

/** A custom element's name: lower case, starting with a letter, with at least one dash. */
export const validTag = (tag) => /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(tag);
const validProp = (name) => /^[a-z][a-zA-Z0-9]*$/.test(name);
/**
 * Words to write as they are into markup, or into a '…' string: without what HTML, a {…}
 * expression or a quote would read as something else.
 */
export const plainText = (text) => String(text ?? '').replace(/[<>{}"'`&\\$]/g, '').replace(/\s+/g, ' ').trim();
const kebab = (name) =>name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * The text of a new `.zb` file.
 * - `tag`: the element's name (`order-card`);
 * - `props`: `[{ name, kind, start }]`, `kind` one of text, number, yes/no, list;
 * - `slot`: whether it has a place for its user's content;
 * - `route`: an address (`/orders/:id`) to make it a page; `layout`: a prefix to make it a frame
 *   (`root` to start over);
 * - `uses`: `[{ path, tag }]` components it uses (their imports, and one instance each);
 * - `title`: a page's title (what its `load` returns; by default, from its tag);
 * - `text`: a first paragraph, in plain words.
 * Returns `{ ok: true, text }`, or `{ ok: false, error }` in words.
 */
export function componentFile({ tag, props = [], slot = false, route = '', layout = '', root = false, uses = [], title = '', text: intro = '', shows = null, guard = false }) {
  // `guard`: a page only signed-in people see (src/core/people.js); its load sends anyone else to
  // sign in. `shows.remove`: its records can be removed, by signed-in people.
  // `true` (or 'people'): anyone signed in; 'owner': the app's owner only.
  if (guard === true) guard = 'people';
  if (guard && (guard !== 'people' && guard !== 'owner')) return { ok: false, error: 'A page is for signed-in people, or for the owner.' };
  if (guard && !route) return { ok: false, error: 'Only a page can be for signed-in people.' };
  // A form's server function answers anyone who posts to it, wherever its page is: a page that
  // keeps some people out can't hold one (its form would be open to them all the same).
  if (guard && uses.some((use) => use.answers)) return { ok: false, error: "A form on a page for signed-in people would still take anyone's sends (its server function answers whoever posts): put the form on a page for everyone." };
  // A page that shows records: `{ name, path, fields }` (src/core/records.js), read by its load.
  if (shows && (!route || !validProp(shows.name) || RESERVED.has(shows.name) || ['records', 'title', 'said', 'params', 'result', 'load', 'remove', 'context', 'url', 'redirect', 'canRemove'].includes(shows.name) || !/^\.{1,2}\/[^'\\\n]+\.js$/.test(shows.path) || !Array.isArray(shows.fields) || !shows.fields.every(validProp))) return { ok: false, error: 'Only a page can show records, from a records module of the app (records/<name>.js).' };
  if (!validTag(tag)) return { ok: false, error: 'A component\'s name is lower case with at least one dash, like order-card: that is what makes it a custom element.' };
  for (const prop of props) {
    if (!validProp(prop.name)) return { ok: false, error: `"${prop.name}" can't be a prop name: start with a lower-case letter, then letters and digits (camelCase).` };
    if (!KINDS[prop.kind]) return { ok: false, error: `"${prop.kind}" isn't a kind of prop the form knows.` };
  }
  if (route && !route.startsWith('/')) return { ok: false, error: 'A page\'s address starts with /, like /orders or /orders/:id.' };
  if (layout && !layout.startsWith('/')) return { ok: false, error: 'A frame\'s address starts with /, like / or /shop.' };
  for (const use of uses) {
    if (!validTag(use.tag) || !/^\.{1,2}\/[^'\\\n]+\.zb$/.test(use.path)) return { ok: false, error: `It can't use <${use.tag}> from ${use.path}.` };
  }
  const params = route ?[...route.matchAll(/:([A-Za-z_$][\w$]*)/g)].map((m) => m[1]) : [];
  const script = [];
  if (route) script.push(`  'use route ${route}'`);
  if (layout) script.push(`  'use layout ${layout}${root ? ' root' : ''}'`);
  for (const use of uses) script.push(`  import '${use.path}'`);
  if (guard) script.push(guard === 'owner' ? "  import { notFound, redirect } from '@zubra/router'" : "  import { redirect } from '@zubra/router'");
  if (shows) script.push(`  // ${shows.name}: the records this page shows (${shows.path}), read on the server by load.`, `  import * as ${shows.name} from '${shows.path}'`);
  const removes = Boolean(route && shows?.remove);
  // A page's title: what its load returns on the server, and its prop's default, which is what
  // the Builder's preview shows (it doesn't run load).
  const pageTitle = route ? plainText(title) || tag.replace(/-page$/, '').replace(/-/g, ' ') : '';
  // A page holding a form (a block that `answers`): a post without JavaScript comes back to the
  // page, and its load is given the form's answer (`result`) to pass on, as the form's `said`.
  const forms = route ? uses.filter((use) => use.answers) : [];
  if (route) {
    // A page's data comes from load, on the server: it returns the props (and the address's params).
    const returned = [`title: '${pageTitle}'`, ...params.map((p) => `${p}: params.${p}`), ...(forms.length ? ['said: result?.value?.error ?? result?.value?.message ?? \'\''] : []), ...(shows ? [`records: await ${shows.name}.all()`] : []), ...(removes ? ["canRemove: context.person?.role === 'owner'"] : [])].join(', ');
    const given = ['params', ...(guard || removes ? ['context'] : []), ...(guard ? ['url'] : []), ...(forms.length ? ['result'] : [])].join(', ');
    const notes = [
      ...(forms.length ? ['  // result: what a form on this page answered, after a send without JavaScript (else null).'] : []),
      ...(guard || removes ? ['  // context: who is signed in (server.js gives it, from people/people.js).'] : []),
    ];
    script.push('', '  // Runs on the server for each request; what it returns becomes the props.', ...notes, `  export async function load({ ${given} }) {`);
    // Signed out: to sign in, and back here after.
    if (guard) script.push('    if (!context.person) return redirect(`/sign-in?next=${encodeURIComponent(url.pathname)}`)');
    // The owner's page: anyone else signed in finds nothing here.
    if (guard === 'owner') script.push("    if (context.person.role !== 'owner') return notFound()");
    script.push(`    return { ${returned} }`, '  }');
    if (removes) {
      script.push(
        '',
        "  // Remove a record: the app's owner only (the first account), checked here on the server, whatever",
        "  // the page showed. person comes from server.js's context: its role is read from people.json.",
        '  export async function remove(formData, { person }) {',
        "    'use server'",
        "    if (person?.role !== 'owner') return { error: 'Only the owner of the app removes records.' }",
        `    await ${shows.name}.remove(String(formData.get('id') ?? ''))`,
        "    return { message: 'Removed.' }",
        '  }',
      );
    }
  }
  const allProps = [...props];
  if (route && !allProps.some((p) => p.name === 'title')) allProps.unshift({ name: 'title', kind: 'text', start: pageTitle });
  for (const p of params) if (!allProps.some((prop) => prop.name === p)) allProps.push({ name: p, kind: 'text' });
  if (forms.length && !allProps.some((p) => p.name === 'said')) allProps.push({ name: 'said', kind: 'text', hidden: true });
  if (shows && !allProps.some((p) => p.name === 'records')) allProps.push({ name: 'records', kind: 'list', hidden: true });
  if (removes) allProps.push({ name: 'canRemove', kind: 'yes/no', hidden: true });
  const attrs = allProps.map((prop) => ` ${kebab(prop.name)}=${KINDS[prop.kind].start(prop.start)}`).join('');
  const body = [];
  if (route) body.push('  <h1>{title}</h1>');
  if (plainText(intro)) body.push(`  <p>${plainText(intro)}</p>`);
  for (const prop of allProps) if (!(route && prop.name === 'title') && !prop.hidden) body.push(prop.kind === 'list' ? `  <p>{${prop.name}.length} ${prop.name}</p>` : `  <p>${prop.name}: {${prop.name}}</p>`);
  for (const use of uses) body.push(forms.includes(use) ? `  <${use.tag} said={said}></${use.tag}>` : `  <${use.tag}></${use.tag}>`);
  if (shows) {
    // Newest first; each record's fields, the first one in bold.
    const [first, ...rest] = shows.fields;
    body.push(
      `  <p zb-if={records.length === 0}>No ${shows.name} yet.</p>`,
      '  <ul zb-else>',
      '    <zb-each items={records.toReversed()} as="record" key={record.id}>',
      `      <li><strong>{record.${first}}</strong>${rest.map((field) => ` <span>{record.${field}}</span>`).join('')} <small>{record.added.slice(0, 16).replace('T', ' ')}</small>${removes ? ' <form zb-if={canRemove} action={remove} data-zb-native><input type="hidden" name="id" value={record.id}><button>Remove</button></form>' : ''}</li>`,
      '    </zb-each>',
      '  </ul>',
    );
  }
  if (slot || layout) body.push('  <zb-slot></zb-slot>');
  if (!body.length) body.push(`  <p>${tag}</p>`);
  const text = [
    ...(script.length ? ['<script>', ...script, '</script>'] : []),
    '<style>',
    '  :host { display: block; }',
    '</style>',
    `<${tag}${attrs}>`,
    ...body,
    `</${tag}>`,
    '',
  ].join('\n');
  return { ok: true, text };
}

/** Words JavaScript keeps for itself: never a variable's (or a prop's) name. */
export const RESERVED = new Set('arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'.split(' '));
/** The names a form's own code has (formFile below): a field can't have one. */
const FORM_NAMES = new Set(['formData', 'send', 'shown', 'said', 'answered', 'event', 'value', 'String', 'Number']);

/** The kinds of field a form offers: its input, and how the server function reads it. */
const FIELDS = {
  text: { input: (name, required) => `<input name="${name}"${required ? ' required' : ''}>` },
  email: { input: (name, required) => `<input name="${name}" type="email"${required ? ' required' : ''}>` },
  number: { input: (name, required) => `<input name="${name}" type="number"${required ? ' required' : ''}>`, number: true },
  'long text': { input: (name, required) => `<textarea name="${name}"${required ? ' required' : ''}></textarea>` },
  'yes/no': { input: (name) => `<input name="${name}" type="checkbox">`, check: true },
};
const words = (name) => {
  const spaced = name.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

/**
 * The text of a new form: a component whose `<form>` posts to a server function (`'use server'`,
 * served by @zubra/actions), which checks what was typed and answers; the form shows the answer.
 * - `tag`: the element's name (`contact-form`);
 * - `fields`: `[{ name, kind, optional }]`, `kind` one of text, email, number, long text, yes/no;
 * - `keep`: `{ name, path }` to keep what is sent, as records (src/core/records.js): the server
 *   function adds each send to them.
 * Returns `{ ok: true, text }`, or `{ ok: false, error }` in words.
 */
export function formFile({ tag, fields = [], keep = null }) {
  if (keep && (!validProp(keep.name) || RESERVED.has(keep.name) || FORM_NAMES.has(keep.name) || !/^\.{1,2}\/[^'\\\n]+\.js$/.test(keep.path))) return { ok: false, error: `"${keep?.name}" can't name the records it keeps: name them like a variable, in the plural (messages, orders).` };
  if (keep && fields.some((field) => field.name === keep.name)) return { ok: false, error: `"${keep.name}" is a field's name too: name the records another way.` };
  if (keep && fields.some((field) => field.name === 'id' || field.name === 'added')) return { ok: false, error: 'Every record keeps an "id" and when it was "added": name the field another way.' };
  if (!validTag(tag)) return { ok: false, error: 'A component\'s name is lower case with at least one dash, like contact-form: that is what makes it a custom element.' };
  if (!fields.length) return { ok: false, error: 'A form has at least one field: list them like name, email: email, message: long text.' };
  const seen = new Set();
  for (const field of fields) {
    if (!validProp(field.name)) return { ok: false, error: `"${field.name}" can't be a field's name: start with a lower-case letter, then letters and digits (camelCase).` };
    // Each field is a variable in the server function: not a word JavaScript or the form's own code has.
    if (RESERVED.has(field.name) || FORM_NAMES.has(field.name)) return { ok: false, error: `"${field.name}" can't be a field's name: JavaScript, or the form's own code, already uses that word.` };
    if (!FIELDS[field.kind]) return { ok: false, error: `"${field.kind}" isn't a kind of field the form knows: text, email, number, long text or yes/no.` };
    if (seen.has(field.name)) return { ok: false, error: `"${field.name}" is in the form twice.` };
    seen.add(field.name);
  }
  // A number left empty, or not sent at all, is null (Number('') and Number(null) would be 0).
  const reads = fields.map(({ name, kind }) => (FIELDS[kind].check
    ? `    const ${name} = formData.get('${name}') === 'on'`
    : FIELDS[kind].number
      ? `    const ${name} = String(formData.get('${name}') ?? '').trim() === '' ? null : Number(formData.get('${name}'))`
      : `    const ${name} = String(formData.get('${name}') ?? '').trim()`));
  const checks = fields.filter(({ kind }) => !FIELDS[kind].check).flatMap(({ name, kind, optional }) => {
    if (FIELDS[kind].number) {
      return [optional
        ? `    if (${name} !== null && !Number.isFinite(${name})) return { error: '${words(name)} needs a number.' }`
        : `    if (${name} === null || !Number.isFinite(${name})) return { error: '${words(name)} needs a number.' }`];
    }
    return optional ? [] : [`    if (!${name}) return { error: 'Fill in ${words(name).toLowerCase()}.' }`];
  });
  const labels = fields.map(({ name, kind, optional }) => (FIELDS[kind].check
    ? `    <label class="check">${FIELDS[kind].input(name)} ${words(name)}</label>`
    : `    <label>${words(name)}${optional ? ' (optional)' : ''} ${FIELDS[kind].input(name, !optional)}</label>`));
  const keeping = keep ? [
    `  // Where what is sent is kept: ${keep.name}, a list of records (${keep.path}). Only the server`,
    '  // function uses it, so it never reaches the browser.',
    `  import * as ${keep.name} from '${keep.path}'`,
    '',
  ] : [];
  const text = [
    '<script>',
    ...keeping,
    '  // What the server answered, shown under the form: `shown` after a send with JavaScript;',
    '  // `said` (a prop) after a send without, which the page holding the form gives it from its load.',
    '  let shown = \'\'',
    '',
    '  // Runs on the server when the form is sent (\'use server\'): none of it reaches the browser.',
    '  // formData holds what was typed, by each field\'s name. What it returns comes back to the form.',
    '  export async function send(formData) {',
    '    \'use server\'',
    ...reads,
    ...checks,
    ...(keep
      ? [`    await ${keep.name}.add({ ${fields.map(({ name }) => name).join(', ')} })`, '    // Your code: send it on, as well.']
      : ['    // Your code: save it, send it on.']),
    '    return { message: \'Thank you: it was sent.\' }',
    '  }',
    '',
    '  // The answer, in the browser: an error to fix, or the message.',
    '  function answered(event) {',
    '    const value = event.detail.value ?? {}',
    '    shown = event.detail.error ?? value.error ?? value.message ?? \'\'',
    '  }',
    '</script>',
    '<style>',
    '  :host { display: block; }',
    '  form { display: grid; gap: 0.75rem; max-width: 28rem; }',
    '  label { display: grid; gap: 0.25rem; }',
    '  label.check { display: flex; gap: 0.5rem; align-items: center; }',
    '</style>',
    `<${tag} said="">`,
    // A form that keeps records posts as a plain form (data-zb-native): the server comes back to
    // the page, whose load then reads the records, the new one with them, and passes the answer.
    ...(keep
      ? ['  <!-- Sent as a plain form: the page comes back with the new record listed, and the answer. -->', '  <form action={send} onaction={answered} data-zb-native>']
      : ['  <form action={send} onaction={answered}>']),
    ...labels,
    '    <button>Send</button>',
    '  </form>',
    '  <p role="status">{shown || said}</p>',
    `</${tag}>`,
    '',
  ].join('\n');
  return { ok: true, text };
}

/**
 * A form's fields as typed in the New form: `name, email: email, phone?: text`. Each is a name, a
 * `?` after it if it is optional, and its kind (text when left out).
 */
export function fieldsOf(typed) {
  return String(typed ?? '').split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const [rawName, kind = 'text'] = part.split(':').map((s) => s.trim());
    const optional = rawName.endsWith('?');
    return { name: optional ? rawName.slice(0, -1).trim() : rawName, kind: kind.toLowerCase(), optional };
  });
}
