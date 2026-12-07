// A whole app from scratch (plan/decisions/0005-guided-start.md): every file a new full-stack Zubra
// app needs, from a name and a list of pages. Pure: it returns texts; the Builder writes them, as
// one undo step. Every file it makes compiles, and Zubra's router accepts the app
// (test/starter.test.js).
//
// What it writes follows Zubra's own conventions (docs/router.md, and create-zubra's server
// starter): `package.json`, a Node `server.js` with `@zubra/server` and `@zubra/router`, and in
// `components/` the app's frame (`app.zb`, the router's shell, with a link to each page), the
// error page (`error.zb`) and one file per page (`'use route /address'`).
import { componentFile, plainText, RESERVED, validTag } from './scaffold.js';
import { findAttribute } from './edit.js';
import { scan } from './scanner.js';

/** The Zubra version a new app asks for: the one the Builder's own compiler is. */
export const ZUBRA_VERSION = '6.0.6';
/** Where the components go: the router's default, and the folder the Map looks for. */
export const COMPONENTS = '/components';

const SHELL_TAG = 'app-shell';
const ERROR_TAG = 'error-page';

/**
 * What is wrong with a page's address, in words, or null. An address is `/`, or parts between
 * slashes: plain words (`menu`, `opening-hours`), or one `:param` (`:id`), the part of the address
 * the page reads, which becomes a prop: so it is named like one (camelCase), once, and not `title`
 * (the page's own) or `route` (the router's).
 */
export function addressProblem(address) {
  const words = 'An address starts with /, then words or :params between slashes, like /menu or /orders/:id';
  if (address === '/') return null;
  if (!address.startsWith('/') || address.endsWith('/')) return `${words}.`;
  const params = new Set();
  for (const part of address.slice(1).split('/')) {
    if (part.startsWith(':')) {
      const name = part.slice(1);
      if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) return `:${name} can't name a part of the address: start with a lower-case letter, then letters and digits, like :id or :orderId.`;
      if (RESERVED.has(name) || name === 'title' || name === 'route' || name === 'said') return `:${name} can't name a part of the address: JavaScript, the page's title or the router already use that name.`;
      if (params.has(name)) return `:${name} is in the address twice: name each part once.`;
      params.add(name);
    } else if (!/^[A-Za-z0-9._~-]+$/.test(part) || /^\.+$/.test(part)) {
      return `${words}; "${part}" isn't a word an address can have (letters, digits, and - . _ ~).`;
    }
  }
  return null;
}
const validAddress = (address) => addressProblem(address) === null;
/** The addresses a page answers: its address with each :param as any part (/a/:id and /a/:code answer the same). */
const shapeOf = (address) => address.replace(/:[^/]+/g, ':');
const hasParams = (address) => /(?:^|\/):/.test(address);
const slug = (words) => String(words ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** A page's tag, from its name: `About us` → `about-us-page`. */
export function pageTag(title) {
  let base = slug(title);
  if (!base || base === 'page') base = 'main';
  if (/^[0-9]/.test(base)) base = `page-${base}`;
  return base.endsWith('-page') ? base : `${base}-page`;
}

/** The address a page is offered, from its name: the first page is `/`, the others `/its-name`. */
export const suggestedAddress = (title, first) => (first ? '/' : `/${slug(title) || 'page'}`);

/** An npm package's name, from the app's name. */
const packageName = (name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9._~-]+/g, '-').replace(/^[-._]+|[-._]+$/g, '') || 'zubra-app';

/**
 * Every file of a new app, or what is wrong with the answers, in words.
 * - `name`: the app's name (its title, and its package's name);
 * - `pages`: `[{ title, address }]`, one of them at `/` (where the app starts).
 * Returns `{ ok: true, files: [{ key, text, why }], pages: [{ key, tag, title, address }] }`, the
 * files in the order they are best read, or `{ ok: false, error }`.
 */
export function appPlan({ name, pages = [] } = {}) {
  const title = plainText(name);
  if (!title) return { ok: false, error: 'Give the app a name, like Corner Bakery: it is its title, and its package\'s name.' };
  if (!pages.length) return { ok: false, error: 'An app has at least one page.' };
  const planned = [];
  for (const [i, page] of pages.entries()) {
    const pageTitle = plainText(page.title);
    const address = String(page.address ?? '').trim();
    if (!pageTitle) return { ok: false, error: `Page ${i + 1} needs a name, like Menu: it is its title, and its link in the menu.` };
    const problem = addressProblem(address);
    if (problem) return { ok: false, error: `${pageTitle}'s address: ${problem}` };
    const tag = pageTag(pageTitle);
    if (!validTag(tag)) return { ok: false, error: `${pageTitle} can't be made into a tag name: start its name with a letter.` };
    if (tag === SHELL_TAG || tag === ERROR_TAG) return { ok: false, error: `${pageTitle}'s tag would be <${tag}>, which the app's frame or error page has: give it another name.` };
    const same = planned.find((other) => other.tag === tag);
    if (same) return { ok: false, error: `${same.title} and ${pageTitle} would both be <${tag}>: give one another name.` };
    const at = planned.find((other) => other.address === address);
    if (at) return { ok: false, error: `${at.title} and ${pageTitle} both have the address ${address}: each page has its own.` };
    const like = planned.find((other) => shapeOf(other.address) === shapeOf(address));
    if (like) return { ok: false, error: `${like.title} (${like.address}) and ${pageTitle} (${address}) answer the same addresses, so one would never be shown: give one a word of its own, like /orders/:id and /receipts/:id.` };
    planned.push({ key: `${COMPONENTS}/${tag}.zb`, tag, title: pageTitle, address });
  }
  if (!planned.some((page) => page.address === '/')) return { ok: false, error: 'One page has the address /: the home page, where the app starts.' };

  const files = [];
  const add = (key, text, why) => files.push({ key, text, why });
  add(`${COMPONENTS}/app.zb`, shellText(title, planned), 'The app\'s frame, drawn around every page, with a link to each. The page goes where <zb-slot> is. The router finds it by its name, app.zb.');
  for (const page of planned) {
    const made = componentFile({ tag: page.tag, route: page.address, title: page.title, text: `This is the ${page.title} page, at ${page.address}. Change it in Design, or write it in Code.` });
    if (!made.ok) return { ok: false, error: made.error };
    add(page.key, made.text, `The page at ${page.address}. Its load runs on the server for each visit; what it returns becomes its props.`);
  }
  add(`${COMPONENTS}/error.zb`, errorText(), 'What people see at an address with no page, or when a page fails. The router finds it by its name, error.zb.');
  add('/server.js', serverText(title), 'The server: Node\'s http module. Zubra\'s server compiles the components and sends them to the browser; its router sends each address to its page; its actions run what a form sends.');
  add('/package.json', packageText(packageName(title), title), 'What npm installs (Zubra\'s compiler, runtime, server, router and actions), and the commands: npm run dev, npm start.');
  add('/records/README.md', RECORDS_README, 'Where the app\'s records modules go: what it keeps (messages, orders), each a list in a JSON file in data/.');
  add('/README.md', readmeText(title, files.map((file) => ({ key: file.key, why: file.why }))), 'How to run the app, and what each file is.');
  add('/.gitignore', 'node_modules\ndata\n', 'Tells git to leave out what npm installs, and the records the app keeps (data/).');
  return { ok: true, files, pages: planned };
}

const RECORDS_README = `# Records

What the app keeps: one module per kind of record (\`messages.js\`, \`orders.js\`), each a list in a
JSON file in \`data/\` (or in the folder \`DATA_DIR\` names). A module has \`fields\`, \`all()\` and
\`add(values)\`.

- A form keeps what is sent by calling \`add\` in its \`'use server'\` function.
- A page shows records by calling \`all()\` in its \`load\`.
- Only server code imports these modules, so they never reach the browser.

In the Builder, **New…** makes them: a form with "Keep what is sent, as records named", and a page
with "It shows records". When the Builder runs the app, it uses a copy of \`data/\`, so trying it
never changes the real records.
`;

const link = (page, route) => (route
  ? `<a href="${page.address}" aria-current={route.path === '${page.address}' ? 'page' : null}>${page.title}</a>`
  : `<a href="${page.address}">${page.title}</a>`);

function shellText(title, pages) {
  const links = pages.filter((page) => !hasParams(page.address)).map((page) => `      ${link(page, true)}`);
  return [
    '<!--',
    '  The app\'s frame: the router draws it around every page (it finds it by its name, app.zb). The',
    '  page goes where <zb-slot> is. `route` is the page being shown: { path, pattern, params }.',
    '-->',
    '<style>',
    '  :host { display: block; font-family: system-ui, sans-serif; line-height: 1.5; }',
    '  header { display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; align-items: baseline; padding: 1rem 1.5rem; border-bottom: 1px solid #d6d3d1; }',
    '  .brand { font-weight: 700; color: inherit; text-decoration: none; }',
    '  nav { display: flex; flex-wrap: wrap; gap: 1rem; }',
    '  nav a[aria-current="page"] { font-weight: 600; }',
    '  main { max-width: 60rem; margin: 0 auto; padding: 1.5rem; }',
    '</style>',
    `<app-shell route={{ path: '/' }}>`,
    '  <header>',
    `    <a class="brand" href="/">${title}</a>`,
    '    <nav aria-label="Pages">',
    ...links,
    '    </nav>',
    '  </header>',
    '  <main>',
    '    <zb-slot></zb-slot>',
    '  </main>',
    '</app-shell>',
    '',
  ].join('\n');
}

function errorText() {
  return [
    '<!--',
    '  What people see when an address has no page (status 404), or when a page\'s load fails (500).',
    '  The router finds it by its name (error.zb), and draws it inside the app\'s frame.',
    '-->',
    '<error-page status={404}>',
    `  <h1>{status === 404 ? 'There is no page here' : 'Something went wrong'}</h1>`,
    '  <p><a href="/">Go to the home page</a></p>',
    '</error-page>',
    '',
  ].join('\n');
}

function serverText(title) {
  return `// ${title}'s server. Start it with npm run dev (it restarts when a file changes), or npm start.
import { createServer } from 'node:http';
import { createZubra } from '@zubra/server';
import { createRouter } from '@zubra/router';
import { createActions } from '@zubra/actions';

if (process.argv.includes('--dev')) process.env.NODE_ENV = 'development';
const development = process.env.NODE_ENV === 'development';
const components = 'components';

// Compiles every component in components/, and sends the browser what it runs (under /_zubra/).
const zubra = createZubra({ components, cache: true, reload: development });
// Every page: a component that says 'use route /its-address'. app.zb is drawn around each one,
// and error.zb is shown when an address has no page.
// Forms: a component's function that says 'use server' runs here when its form is sent; the
// script put on every page sends those forms without leaving the page.
const actions = await createActions({ components });
const router = await createRouter({ zubra, components, actions, head: actions.script() });

const server = createServer(async (req, res) => {
  if (await actions.handle(req, res)) return;
  if (zubra.handle(req, res)) return;
  if (await router.handle(req, res)) return;
  await router.notFound(req, res);
});

const port = Number(process.env.PORT ?? 3000);
// This computer only. To serve other machines (a server you deploy to), set HOST=0.0.0.0.
const host = process.env.HOST ?? '127.0.0.1';
server.listen(port, host, () => console.log(\`${title}: http://localhost:\${port}\`));
`;
}

function packageText(name, title) {
  const manifest = {
    name,
    private: true,
    type: 'module',
    description: `${title}: a Zubra app.`,
    scripts: {
      dev: 'node --watch-path=components --watch-path=records --watch-path=server.js server.js --dev',
      start: 'node server.js',
    },
    dependencies: Object.fromEntries(['actions', 'compiler', 'router', 'runtime', 'server'].map((part) => [`@zubra/${part}`, `^${ZUBRA_VERSION}`])),
    engines: { node: '>=20.19.0' },
    // Where the app keeps its records (src/core/records.js): the DATA_DIR setting, else data/. The
    // Builder's helper reads this, and runs the app on a copy of that folder.
    zubra: { data: 'DATA_DIR' },
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function readmeText(title, files) {
  return [
    `# ${title}`,
    '',
    'A Zubra app: pages rendered on a Node server, as web components the browser keeps running.',
    '',
    '## Run it',
    '',
    '```sh',
    'npm install',
    'npm run dev     # http://localhost:3000, restarted when a file changes',
    '```',
    '',
    '## What each file is',
    '',
    ...files.map((file) => `- \`${file.key.slice(1)}\`: ${file.why}`),
    '',
    'A page is a component whose script says `\'use route /its-address\'`. To add one, write a',
    'component in `components/`, give it that line, and add a link to it in `components/app.zb`.',
    '',
  ].join('\n');
}

/**
 * A frame's text with a link to a new page added to its menu: before its one `</nav>` (written on a
 * line of its own), indented like the line above. Returns `{ ok: true, text }`, or `{ ok: false,
 * why }` when there is no single place for it: the person adds the link themselves.
 */
export function linkInFrame(text, { address, title }) {
  const label = plainText(title);
  if (!validAddress(address) || hasParams(address) || !label) return { ok: false, why: `there is no one address to link to for ${label || 'it'}` };
  // The menu as the scanner reads the file: a <nav> in a comment, a script or a style isn't one.
  const doc = scan(text);
  const navs = doc.elements.filter((element) => element.name.toLowerCase() === 'nav');
  if (navs.length !== 1) return { ok: false, why: navs.length ? 'it has more than one menu (<nav>)' : 'it has no menu (<nav>)' };
  const nav = navs[0];
  if (!nav.close) return { ok: false, why: 'its <nav> isn\'t closed' };
  const linksTo = (element) => {
    const href = element.name.toLowerCase() === 'a' && element.start > nav.start && element.end <= nav.end ? findAttribute(text, element, 'href') : null;
    return Boolean(href?.value) && text.slice(href.value.start, href.value.end).replace(/^["']|["']$/g, '') === address;
  };
  if (doc.elements.some(linksTo)) return { ok: false, why: `it already links to ${address}` };
  const at = nav.close.start;
  const lineStart = text.lastIndexOf('\n', at - 1) + 1;
  const indent = text.slice(lineStart, at);
  if (!/^[ \t]*$/.test(indent)) return { ok: false, why: 'its </nav> isn\'t on a line of its own' };
  const above = text.slice(text.lastIndexOf('\n', lineStart - 2) + 1, lineStart - 1);
  const inner = /^[ \t]*<a\b/.test(above) ? above.match(/^[ \t]*/)[0] : `${indent}  `;
  // A link that says which page is shown, where the frame knows (it has a `route` prop).
  const route = Boolean(doc.host && findAttribute(text, doc.host, 'route'));
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return { ok: true, text: `${text.slice(0, lineStart)}${inner}${link({ address, title: label }, route)}${eol}${text.slice(lineStart)}` };
}
