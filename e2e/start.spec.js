// A whole app from scratch (plan/decisions/0005-guided-start.md): an empty folder starts an app
// from its name and pages; the files are one undo step and land on the Map; then pages are added
// from the Code view, wired into the app's menu and using its building blocks.
import { expect, test } from '@playwright/test';
import { appPlan } from '../src/core/starter.js';
import { builderState, openBuilder, openFolder, stored, writeOutside } from './helpers.js';

/** Whether a path is in the private file system's project folder: a file, a folder, or nothing. */
const there = (page, path) => page.evaluate(async (path) => {
  let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
  const parts = path.split('/');
  for (const part of parts.slice(0, -1)) {
    dir = await dir.getDirectoryHandle(part).catch(() => null);
    if (!dir) return 'gone';
  }
  const name = parts.at(-1);
  if (await dir.getFileHandle(name).then(() => true, () => false)) return 'file';
  return (await dir.getDirectoryHandle(name).then(() => true, () => false)) ? 'folder' : 'gone';
}, path);

/** A made app's files, as `openFolder` takes them (no leading slash). */
const appFiles = (answers) => Object.fromEntries(appPlan(answers).files.map((file) => [file.key.slice(1), file.text]));

test('an empty folder starts an app: its name and pages, every file it will write, then one change on the Map; Undo takes it all away', async ({ page }) => {
  const errors = await openBuilder(page);
  await openFolder(page, {}, { preview: false });
  await expect(page.locator('#start-pane')).toBeVisible();
  expect((await builderState(page)).view).toBe('start');
  // Before anything is written: the files the answers make, each with what it is for.
  await page.locator('#start-name input').fill('Corner Bakery');
  await expect(page.locator('#start-files [data-file="/components/home-page.zb"]')).toContainText('The page at /');
  await page.locator('#start-add button').click();
  // A page with no name yet: what's missing, in words, and nothing can be made.
  await expect(page.locator('#start-error')).toContainText('Page 2 needs a name');
  await expect(page.locator('#start-make button')).toBeDisabled();
  const second = page.locator('#start-pages li').nth(1);
  await second.locator('.st-title input').fill('Our menu');
  // The address follows the name until it is typed.
  await expect(second.locator('.st-address input')).toHaveValue('/our-menu');
  await expect(page.locator('#start-files [data-file]')).toHaveCount(9);
  await expect(page.locator('#status')).toBeVisible();
  await page.locator('#start-make button').click();
  // Written, all of it, and the Map reads it as an app with its own server.
  await expect.poll(async () => (await builderState(page)).view).toBe('map');
  await expect(page.locator('#map [data-page]')).toHaveCount(2);
  await expect(page.locator('#map-heading')).toContainText('corner-bakery');
  await expect(page.locator('#status')).toContainText('npm install, then npm run dev');
  expect(JSON.parse(await stored(page, 'package.json')).dependencies['@zubra/router']).toMatch(/^\^6\./);
  expect(await stored(page, 'components/app.zb')).toContain('<a href="/our-menu"');
  expect(await stored(page, 'server.js')).toContain('createRouter');
  expect((await builderState(page)).entry).toBe('/components/home-page.zb');
  // Design this page: it runs, inside the app's frame.
  await page.locator('#design-page button').click();
  await expect(page.locator('#preview[data-ready]')).toBeAttached();
  await expect(page.frameLocator('#preview').locator('home-page h1')).toHaveText('Home');
  // One undo: every file, and the folders made for them, gone; the start again, the answers kept.
  await page.locator('#undo').click();
  // The last written is undone first: the frame, in components/, goes last, and its folder with it.
  await expect.poll(() => there(page, 'components')).toBe('gone');
  expect(await there(page, 'package.json')).toBe('gone');
  await expect.poll(async () => (await builderState(page)).view).toBe('start');
  await expect(page.locator('#start-name input')).toHaveValue('Corner Bakery');
  await expect(page.locator('#status')).toContainText('Undid new app Corner Bakery (9 files)');
  // One redo: all of it again, and the Map.
  await page.locator('#redo').click();
  await expect.poll(() => there(page, 'components/our-menu-page.zb')).toBe('file');
  await expect.poll(async () => (await builderState(page)).view).toBe('map');
  await expect(page.locator('#map [data-page]')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('a folder that has some of the files already: the start says which, and writes nothing', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, { 'package.json': '{ "name": "mine" }\n', 'notes.txt': 'mine\n' }, { preview: false });
  await expect(page.locator('#start-error')).toContainText('already has package.json');
  await expect(page.locator('#start-make button')).toBeDisabled();
  expect(await stored(page, 'package.json')).toBe('{ "name": "mine" }\n');
});

test('a new page from the Code view: it goes in the app\'s components folder, its link in the menu (over typing not yet saved), and it uses a building block, all one undo step', async ({ page }) => {
  await openBuilder(page);
  const files = appFiles({ name: 'Corner Bakery', pages: [{ title: 'Home', address: '/' }] });
  files['components/parts/opening-hours.zb'] = '<opening-hours>\n  <p>Open every day, 7 to 3.</p>\n</opening-hours>\n';
  await openFolder(page, files);
  await page.locator('#view-code button').click();
  // Typing in the frame, not saved: making the page saves it first, and the link goes in after it.
  await page.locator('#code-files').getByText('app.zb').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/app.zb');
  await page.locator('#code-host .cm-line', { hasText: '<main>' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' <p class="notice">Typed, not saved');
  await expect(page.locator('#code-dirty')).toBeVisible();
  // Open a building block in a folder of its own: the new page still goes in components/.
  await page.locator('#code-files').getByText('opening-hours.zb').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/parts/opening-hours.zb');
  await page.locator('#code-new button').click();
  await page.locator('#new-kind select').selectOption('page');
  await page.locator('#new-name input').fill('visit-page');
  await page.locator('#new-address input').fill('/visit');
  await expect(page.locator('#new-link')).toBeVisible();
  await page.locator('#new-uses [data-use="/components/parts/opening-hours.zb"] input').check();
  await page.locator('#new-make button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/visit-page.zb');
  const made = await stored(page, 'components/visit-page.zb');
  expect(made).toContain("import './parts/opening-hours.zb'");
  expect(made).toContain('<opening-hours></opening-hours>');
  expect(made).toContain("'use route /visit'");
  const frame = await stored(page, 'components/app.zb');
  expect(frame).toContain('<p class="notice">Typed, not saved</p>');
  expect(frame).toContain("<a href=\"/visit\" aria-current={route.path === '/visit' ? 'page' : null}>Visit</a>");
  await expect(page.locator('#status')).toContainText("Its link is in /components/app.zb's menu");
  // The Map has it, in the app's frame.
  await page.locator('#view-map button').click();
  await expect(page.locator('#map [data-page]')).toHaveCount(2);
  // One undo: the page and its link; the typing, saved as its own step before, stays.
  await page.locator('#undo').click();
  await expect.poll(() => there(page, 'components/visit-page.zb')).toBe('gone');
  await expect.poll(() => stored(page, 'components/app.zb')).not.toContain('/visit');
  expect(await stored(page, 'components/app.zb')).toContain('Typed, not saved');
});

test('a folder that was there before the app is left after its undo', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, { 'components/.keep': '' }, { preview: false });
  await page.locator('#start-name input').fill('Corner Bakery');
  await page.locator('#start-make button').click();
  await expect.poll(async () => (await builderState(page)).view).toBe('map');
  await page.locator('#undo').click();
  await expect.poll(() => there(page, 'components/app.zb')).toBe('gone');
  expect(await there(page, 'components')).toBe('folder');
  expect(await there(page, 'components/.keep')).toBe('file');
});

test('New: what can\'t be made says why where it was typed, and the form stays open to fix it', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, appFiles({ name: 'Corner Bakery', pages: [{ title: 'Home', address: '/' }] }));
  await page.locator('#view-code button').click();
  await page.locator('#code-new button').click();
  await page.locator('#new-name input').fill('Order');
  await page.locator('#new-make button').click();
  await expect(page.locator('#status')).toContainText('lower case with at least one dash');
  await expect(page.locator('#status')).toBeVisible();
  await expect(page.locator('#code-new-form')).toBeVisible();
  await page.locator('#new-name input').fill('order-card');
  await page.locator('#new-make button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/order-card.zb');
  await expect(page.locator('#code-new-form')).toHaveCount(0);
});

test('Design shows a page inside its frame, as the router draws it; a click in the frame says whose it is; the switch shows the page alone', async ({ page }) => {
  const errors = await openBuilder(page);
  await openFolder(page, appFiles({ name: 'Corner Bakery', pages: [{ title: 'Home', address: '/' }, { title: 'Our menu', address: '/menu' }] }));
  await page.locator('#files').getByText('our-menu-page.zb').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/our-menu-page.zb');
  // The Map is read in the background; then the page is drawn again, in its frame.
  const preview = page.frameLocator('#preview');
  await expect(preview.locator('[data-zb-frame="0"]')).toBeAttached();
  await expect(preview.locator('app-shell our-menu-page h1')).toHaveText('Our menu');
  await expect(preview.locator('app-shell .brand')).toHaveText('Corner Bakery');
  // The frame is given the page's route: its link is the one marked.
  await expect(preview.locator('app-shell nav a[aria-current="page"]')).toHaveText('Our menu');
  // A click in the frame: not the page's to edit, and the status says whose it is.
  const selected = (await builderState(page)).selection;
  await preview.locator('app-shell .brand').click();
  await expect(page.locator('#status')).toContainText('part of the frame around this page, /components/app.zb');
  expect((await builderState(page)).selection).toEqual(selected);
  // A click in the page still selects in the page.
  await preview.locator('our-menu-page h1').click();
  await expect(page.locator('#inspector')).toContainText('<h1>');
  // Show in its frame, off: the page alone.
  await page.locator('#in-frame [role=switch]').click();
  await expect(page.locator('#preview[data-ready]')).toBeAttached();
  await expect(preview.locator('our-menu-page h1')).toHaveText('Our menu');
  await expect(preview.locator('app-shell')).toHaveCount(0);
  // A component that isn't a page has no switch.
  await page.locator('#files').getByText('app.zb').click();
  await expect(page.locator('#in-frame')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a frame deleted outside the Builder: the page is still previewed, alone, and the Map is read again', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, appFiles({ name: 'Corner Bakery', pages: [{ title: 'Home', address: '/' }, { title: 'Our menu', address: '/menu' }] }));
  await page.locator('#files').getByText('home-page.zb').click();
  const preview = page.frameLocator('#preview');
  await expect(preview.locator('[data-zb-frame="0"]')).toBeAttached();
  await page.evaluate(async () => {
    const project = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
    await (await project.getDirectoryHandle('components')).removeEntry('app.zb');
  });
  await page.locator('#files').getByText('our-menu-page.zb').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/our-menu-page.zb');
  await expect(preview.locator('our-menu-page h1')).toHaveText('Our menu');
  await expect(preview.locator('app-shell')).toHaveCount(0);
  await expect(page.locator('#in-frame')).toHaveCount(0);
});

test('New: a form, whose answers go to a function on the server; then a page that uses it', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, appFiles({ name: 'Corner Bakery', pages: [{ title: 'Home', address: '/' }] }));
  await page.locator('#view-code button').click();
  await page.locator('#code-new button').click();
  await page.locator('#new-kind select').selectOption('form');
  await expect(page.locator('#new-props')).toHaveCount(0);
  await page.locator('#new-name input').fill('contact-form');
  await page.locator('#new-fields input').fill('name, email: email, message: long text');
  await page.locator('#new-make button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/contact-form.zb');
  const made = await stored(page, 'components/contact-form.zb');
  expect(made).toContain("'use server'");
  expect(made).toContain('<form action={send} onaction={answered}>');
  await expect(page.locator('#status')).toContainText('To put it on a page');
  // Explain: the server function and the form; the server half has the function.
  await expect(page.locator('#explain [data-note="action"]')).toHaveCount(2);
  await expect(page.locator('#explain [data-note="action"]').first()).toContainText('runs on the server');
  await page.locator('[data-tab="server"]').click();
  await expect(page.locator('#output-host .cm-content')).toContainText('Fill in email');
  // A page that uses it: imported, placed, and linked in the menu.
  await page.locator('#code-new button').click();
  await page.locator('#new-kind select').selectOption('page');
  await page.locator('#new-name input').fill('contact-page');
  await page.locator('#new-address input').fill('/contact');
  await page.locator('#new-uses [data-use="/components/contact-form.zb"] input').check();
  await page.locator('#new-make button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/contact-page.zb');
  const contact = await stored(page, 'components/contact-page.zb');
  expect(contact).toContain("import './contact-form.zb'");
  expect(contact).toContain('<contact-form said={said}></contact-form>');
  expect(contact).toContain('export async function load({ params, result })');
  expect(await stored(page, 'components/app.zb')).toContain('<a href="/contact"');
});

test('New: a form that keeps what is sent as records, and a page that shows them', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, appFiles({ name: 'Corner Bakery', pages: [{ title: 'Home', address: '/' }] }));
  await page.locator('#view-code button').click();
  await page.locator('#code-new button').click();
  await page.locator('#new-kind select').selectOption('form');
  await page.locator('#new-name input').fill('contact-form');
  await page.locator('#new-fields input').fill('name, message: long text');
  await page.locator('#new-keep input').fill('messages');
  await page.locator('#new-make button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/contact-form.zb');
  // The records module is made with it, in the same change.
  const records = await stored(page, 'records/messages.js');
  expect(records).toContain('export const fields = ["name","message"]');
  expect(await stored(page, 'components/contact-form.zb')).toContain('await messages.add({ name, message })');
  await expect(page.locator('#status')).toContainText('kept in messages (/records/messages.js, made with it)');
  // A page that shows them (and has the form).
  await page.locator('#code-new button').click();
  await page.locator('#new-kind select').selectOption('page');
  await page.locator('#new-name input').fill('messages-page');
  await page.locator('#new-address input').fill('/messages');
  await page.locator('#new-shows select').selectOption('/records/messages.js');
  await page.locator('#new-uses [data-use="/components/contact-form.zb"] input').check();
  await page.locator('#new-make button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/messages-page.zb');
  const shown = await stored(page, 'components/messages-page.zb');
  expect(shown).toContain("import * as messages from '../records/messages.js'");
  expect(shown).toContain('records: await messages.all()');
  expect(shown).toContain('<contact-form said={said}></contact-form>');
  // In Design, the page previews (its records empty: load runs on the server).
  await page.locator('#view-design button').click();
  await expect(page.frameLocator('#preview').locator('messages-page').getByText('No messages yet.')).toBeVisible();
  // Two undos: the page and its link; then the form and its records module, together.
  await page.locator('#undo').click();
  await expect.poll(() => there(page, 'components/messages-page.zb')).toBe('gone');
  await page.locator('#undo').click();
  await expect.poll(() => there(page, 'records/messages.js')).toBe('gone');
  expect(await there(page, 'components/contact-form.zb')).toBe('gone');
  // The records folder was the app's before (its README): it stays.
  expect(await there(page, 'records/README.md')).toBe('file');
});

test('records in an app that didn\'t say where its data is: it says so in the same change; a second form must send fields the records keep', async ({ page }) => {
  await openBuilder(page);
  const files = appFiles({ name: 'Corner Bakery', pages: [{ title: 'Home', address: '/' }] });
  // As an app made before records: no "zubra" in package.json, and git keeps data/.
  const manifest = JSON.parse(files['package.json']);
  delete manifest.zubra;
  files['package.json'] = `${JSON.stringify(manifest, null, 2)}\n`;
  files['.gitignore'] = 'node_modules\n';
  await openFolder(page, files);
  await page.locator('#view-code button').click();
  await page.locator('#code-new button').click();
  await page.locator('#new-kind select').selectOption('form');
  await page.locator('#new-name input').fill('contact-form');
  await page.locator('#new-fields input').fill('name');
  await page.locator('#new-keep input').fill('messages');
  await page.locator('#new-make button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/contact-form.zb');
  expect(JSON.parse(await stored(page, 'package.json')).zubra).toEqual({ data: 'DATA_DIR' });
  expect(await stored(page, '.gitignore')).toBe('node_modules\ndata\n');
  // Another form, keeping to the same records, with a field they don't keep: refused, nothing made.
  await page.locator('#code-new button').click();
  await page.locator('#new-kind select').selectOption('form');
  await page.locator('#new-name input').fill('rating-form');
  await page.locator('#new-fields input').fill('name, stars: number');
  await page.locator('#new-keep input').fill('messages');
  await page.locator('#new-make button').click();
  await expect(page.locator('#status')).toContainText('/records/messages.js keeps name, not stars');
  expect(await there(page, 'components/rating-form.zb')).toBe('gone');
  // One undo: the form, its records, and what the app says about them.
  await page.locator('#undo').click();
  await expect.poll(() => there(page, 'records/messages.js')).toBe('gone');
  expect(JSON.parse(await stored(page, 'package.json')).zubra).toBeUndefined();
  expect(await stored(page, '.gitignore')).toBe('node_modules\n');
});

test('Code opens the app\'s other files: server.js, package.json, records; edit, save, undo; a JSON mistake is shown where it is', async ({ page }) => {
  const errors = await openBuilder(page);
  const files = appFiles({ name: 'Corner Bakery', pages: [{ title: 'Home', address: '/' }] });
  files['.env'] = 'SECRET=ZB_CANARY_SECRET_7d1f\n';
  files['package-lock.json'] = '{}\n';
  await openFolder(page, files);
  const design = (await builderState(page)).entry;
  await page.locator('#view-code button').click();
  const list = page.locator('#code-files');
  for (const name of ['server.js', 'package.json', 'README.md', '.gitignore']) await expect(list.getByText(name, { exact: true }).first()).toBeVisible();
  // Never a secret, never the lock file.
  await expect(list.getByText('.env', { exact: true })).toHaveCount(0);
  await expect(list.getByText('package-lock.json', { exact: true })).toHaveCount(0);
  // server.js: its code, what it is for; no preview or outputs.
  await list.getByText('server.js', { exact: true }).click();
  await expect(page.locator('#code-file')).toHaveText('/server.js');
  await expect(page.locator('#code-host .cm-content')).toContainText('createRouter');
  await expect(page.locator('#output-about')).toContainText('The app\'s server');
  await expect(page.locator('[data-tab]')).toHaveCount(0);
  // Edit, save, undo: one step, the bytes back.
  const before = await stored(page, 'server.js');
  await page.locator('#code-host .cm-line', { hasText: 'const port = Number' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' // the port');
  await expect(page.locator('#code-dirty')).toBeVisible();
  await page.locator('#code-save button').click();
  await expect.poll(() => stored(page, 'server.js')).toContain('// the port');
  await page.locator('#undo').click();
  await expect.poll(() => stored(page, 'server.js')).toBe(before);
  await expect(page.locator('#code-host .cm-content')).not.toContainText('// the port');
  // package.json: a mistake is shown at its line, before saving.
  await list.getByText('package.json', { exact: true }).click();
  await expect(page.locator('#code-file')).toHaveText('/package.json');
  await page.locator('#code-host .cm-line', { hasText: '"private": true' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  // The comma gone at the end of line 3: line 4 is where it stops being JSON.
  await expect(page.locator('#code-problems')).toContainText('Line 4: Not valid JSON: "," or "}" expected');
  await page.keyboard.type(',');
  await expect(page.locator('#code-problems')).toHaveCount(0);
  // Ctrl+Z in the editor stays in the open file: it never brings back another file's text.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#code-host .cm-content')).toContainText('"private": true');
  await expect(page.locator('#code-host .cm-content')).not.toContainText('createRouter');
  // A file read, then changed by another editor: opened again as it is now.
  await list.getByText('README.md', { exact: true }).first().click();
  await expect(page.locator('#code-file')).toHaveText('/README.md');
  await writeOutside(page, 'README.md', '# Changed elsewhere\n');
  await list.getByText('package.json', { exact: true }).click();
  await expect(page.locator('#code-file')).toHaveText('/package.json');
  await list.getByText('README.md', { exact: true }).first().click();
  await expect(page.locator('#code-host .cm-content')).toContainText('Changed elsewhere');
  await expect(page.locator('#status')).toContainText('/README.md changed outside the Builder');
  // A file that can't be read (deleted outside): the open file stays open.
  await page.evaluate(async () => {
    const project = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
    await project.removeEntry('.gitignore');
  });
  await list.getByText('.gitignore', { exact: true }).click();
  await expect(page.locator('#status')).toContainText("Can't open /.gitignore");
  await expect(page.locator('#code-file')).toHaveText('/README.md');
  await expect(list.getByText('.gitignore', { exact: true })).toHaveCount(0);
  // Back to a component: its tabs again; Design still has the component it had.
  await list.getByText('home-page.zb', { exact: true }).click();
  await expect(page.locator('#code-file')).toHaveText('/components/home-page.zb');
  await expect(page.locator('[data-tab="explain"]')).toBeVisible();
  await page.locator('#view-design button').click();
  expect((await builderState(page)).entry).toBe('/components/home-page.zb');
  expect(design).toBeTruthy();
  expect(errors).toEqual([]);
});

test('New: sign-in for people, as one change; then a page only signed-in people see, with Remove for its records', async ({ page }) => {
  const errors = await openBuilder(page);
  await openFolder(page, appFiles({ name: 'Corner Bakery', pages: [{ title: 'Home', address: '/' }] }));
  const serverBefore = await stored(page, 'server.js');
  await page.locator('#view-code button').click();
  // Records to show: a form that keeps them.
  await page.locator('#code-new button').click();
  await page.locator('#new-kind select').selectOption('form');
  await page.locator('#new-name input').fill('contact-form');
  await page.locator('#new-fields input').fill('name, message: long text');
  await page.locator('#new-keep input').fill('messages');
  await page.locator('#new-make button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/contact-form.zb');
  // A page of the app's own at an address sign-in has a page at: sign-in writes nothing.
  await page.locator('#code-new button').click();
  await page.locator('#new-kind select').selectOption('page');
  await page.locator('#new-name input').fill('my-account-page');
  await page.locator('#new-address input').fill('/account');
  await page.locator('#new-make button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/my-account-page.zb');
  await page.locator('#code-new button').click();
  await page.locator('#new-kind select').selectOption('people');
  await page.locator('#new-make button').click();
  await expect(page.locator('#status')).toContainText('/components/my-account-page.zb is already the page at /account');
  expect(await there(page, 'people/people.js')).toBe('gone');
  await page.locator('#undo').click();
  await expect.poll(() => there(page, 'components/my-account-page.zb')).toBe('gone');
  // Sign-in for people: says what it writes; asks for nothing else.
  await page.locator('#new-kind select').selectOption('people');
  await expect(page.locator('#new-people')).toContainText('people/people.js');
  await expect(page.locator('#new-name')).toHaveCount(0);
  await page.locator('#new-make button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/sign-in-page.zb');
  await expect(page.locator('#status')).toContainText('Sign-in added');
  expect(await stored(page, 'people/people.js')).toContain('scrypt');
  expect(await stored(page, 'components/sign-up-page.zb')).toContain("'use route /sign-up'");
  expect(await stored(page, 'components/account-page.zb')).toContain('export async function signOutEverywhere');
  expect(await stored(page, 'components/people-page.zb')).toContain('if (!people.isOwner(person))');
  expect(await stored(page, 'components/reset-page.zb')).toContain("'use route /reset'");
  expect(await stored(page, 'people/reset-link.js')).toContain("import { resetLink } from './people.js';");
  expect(await stored(page, 'server.js')).toContain("import { context } from './people/people.js';");
  expect(JSON.parse(await stored(page, 'package.json')).zubra).toEqual({ data: 'DATA_DIR', secrets: ['SESSION_SECRET'] });
  expect(await stored(page, 'components/app.zb')).toContain('<a href="/sign-in"');
  // A page for signed-in people, showing the records, with Remove.
  await page.locator('#code-new button').click();
  await page.locator('#new-kind select').selectOption('page');
  await page.locator('#new-name input').fill('inbox-page');
  await page.locator('#new-address input').fill('/inbox');
  await page.locator('#new-shows select').selectOption('/records/messages.js');
  await page.locator('#new-guard select').selectOption('people');
  await page.locator('#new-make button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/components/inbox-page.zb');
  const inbox = await stored(page, 'components/inbox-page.zb');
  expect(inbox).toContain('if (!context.person) return redirect(`/sign-in?next=${encodeURIComponent(url.pathname)}`)');
  expect(inbox).toContain('export async function remove(formData, { person })');
  expect(inbox).toContain("if (person?.role !== 'owner')");
  // Sign-in again: there already, so nothing.
  await page.locator('#code-new button').click();
  await page.locator('#new-kind select').selectOption('people');
  await page.locator('#new-make button').click();
  await expect(page.locator('#status')).toContainText('has sign-in already');
  // Two undos: the page; then sign-in, all of it, server.js as it was.
  await page.locator('#undo').click();
  await expect.poll(() => there(page, 'components/inbox-page.zb')).toBe('gone');
  await page.locator('#undo').click();
  await expect.poll(() => there(page, 'people/people.js')).toBe('gone');
  for (const gone of ['components/sign-in-page.zb', 'components/account-page.zb', 'components/people-page.zb', 'components/reset-page.zb', 'people/reset-link.js']) expect(await there(page, gone)).toBe('gone');
  expect(await stored(page, 'server.js')).toBe(serverBefore);
  expect(await stored(page, 'components/app.zb')).not.toContain('/sign-in');
  expect(JSON.parse(await stored(page, 'package.json')).zubra).toEqual({ data: 'DATA_DIR' });
  expect(errors).toEqual([]);
});
