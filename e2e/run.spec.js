// Run (ADR 0006): the Builder and its local helper, as the person uses them: the helper started on
// a folder (here by the test, as `npm run helper -- <folder>` would), its link pasted or opened,
// the folder's actions, a first run confirmed, the app answering in its own window, stop; another
// folder open in the Builder runs nothing.
import { expect, test } from '@playwright/test';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHelper } from '../helper/main.js';
import { builderState, openBuilder, openFolder } from './helpers.js';

const FIXTURE = join(process.cwd(), 'test', 'fixtures', 'runnable-app');
const ORIGIN = `http://localhost:${Number(process.env.BUILDER_TEST_PORT ?? 5173)}`;

/** The fixture's files, as openFolder writes them into the browser's private folder. */
const filesOf = (dir) => Object.fromEntries(readdirSync(dir).filter((name) => statSync(join(dir, name)).isFile()).map((name) => [name, readFileSync(join(dir, name), 'utf8')]));

let folder;
let helper;
test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'zb-run-'));
  cpSync(FIXTURE, folder, { recursive: true });
  helper = await startHelper({ folder, builderOrigin: ORIGIN });
});
test.afterEach(async () => {
  await helper.close();
  rmSync(folder, { recursive: true, force: true });
});

test('the link pasted: the folder\'s actions; the first run confirmed; the app answers in its own window; stop', async ({ page }) => {
  const errors = await openBuilder(page);
  await openFolder(page, filesOf(FIXTURE), { preview: false });
  await page.locator('#view-run button').click();
  await expect.poll(async () => (await builderState(page)).view).toBe('run');
  await expect(page.locator('#run-command')).toContainText('npm run helper -- "path/to/project"');
  await page.locator('#run-link input').fill(helper.link);
  await page.locator('#run-connect button').click();
  await expect(page.locator('#run-actions [data-action]')).toHaveCount(5);
  await expect(page.locator('#run-actions [data-action="install"]')).toContainText('npm install --ignore-scripts');
  await expect(page.locator('#run-actions [data-action="deploy"]')).toHaveCount(0);
  // The first run of an action: what it runs, then the person's yes.
  await page.locator('#run-actions [data-action="start"] button').click();
  await expect(page.locator('#run-confirm')).toContainText('node server.js');
  await page.locator('#run-yes button').click();
  await expect(page.locator('#run-state')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('#run-log')).toContainText(/listening on \d+/);
  const url = (await page.locator('#run-url').textContent()).trim();
  expect(url).toMatch(/^http:\/\/localhost:\d+\/$/);
  expect(await (await fetch(url.replace('localhost', '127.0.0.1'))).text()).toBe('runnable-app at /');
  // Open the app: its own window, never in the Builder.
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#run-open button').click()]);
  await expect.poll(() => popup.url()).toBe(url);
  await popup.close();
  await expect(page.locator('#preview-host iframe, #code-preview-host iframe')).toHaveCount(0);
  // Stop: the app no longer answers.
  await page.locator('#run-stop button').click();
  await expect(page.locator('#run-state')).toHaveAttribute('data-state', 'stopped');
  await expect.poll(() => fetch(url.replace('localhost', '127.0.0.1')).then(() => 'answers', () => 'gone')).toBe('gone');
  expect(errors).toEqual([]);
});

test('another folder open in the Builder: the helper says whose it is, and runs nothing', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, { ...filesOf(FIXTURE), 'other.js': '// not the helper\'s folder\n' }, { preview: false });
  await page.locator('#view-run button').click();
  await page.locator('#run-link input').fill(helper.link);
  await page.locator('#run-connect button').click();
  await expect(page.locator('#run-other')).toContainText('not on the folder open here');
  await expect(page.locator('#run-actions')).toHaveCount(0);
});

test('opened from its link: paired, and the token taken out of the address', async ({ page }) => {
  await openBuilder(page);
  await page.goto(helper.link);
  await expect(page.locator('html[data-ready]')).toBeAttached();
  await expect(page.locator('#status')).toContainText('Connected to the helper for');
  expect(new URL(page.url()).hash).toBe('');
  expect(await page.evaluate(() => sessionStorage.getItem('zubra-builder:helper'))).toBe(`#helper=${helper.port}.${helper.token}`);
  // The folder opened afterwards: its actions.
  await openFolder(page, filesOf(FIXTURE), { preview: false });
  await page.locator('#view-run button').click();
  await expect(page.locator('#run-actions [data-action]')).toHaveCount(5);
});

test('a link that isn\'t the helper\'s says so', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, filesOf(FIXTURE), { preview: false });
  await page.locator('#view-run button').click();
  await page.locator('#run-link input').fill('http://localhost:5173/#nothing');
  await page.locator('#run-connect button').click();
  await expect(page.locator('#run-error')).toContainText('isn\'t a link the helper printed');
});

test('the app running: the Map\'s page opens its own address in the running app', async ({ page }) => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const pages = {
    'components/app.zb': '<app-shell>\n  <zb-slot></zb-slot>\n</app-shell>\n',
    'components/menu-page.zb': "<script>\n  'use route /menu'\n</script>\n<menu-page>\n  <h1>Menu</h1>\n</menu-page>\n",
  };
  mkdirSync(join(folder, 'components'));
  for (const [path, text] of Object.entries(pages)) writeFileSync(join(folder, path), text);
  await openBuilder(page);
  await openFolder(page, { ...filesOf(FIXTURE), ...pages });
  await page.locator('#view-run button').click();
  await page.locator('#run-link input').fill(helper.link);
  await page.locator('#run-connect button').click();
  await page.locator('#run-actions [data-action="dev"] button').click();
  await page.locator('#run-yes button').click();
  await expect(page.locator('#run-state')).toHaveAttribute('data-state', 'ready');
  const url = (await page.locator('#run-url').textContent()).trim();
  await page.locator('#view-map button').click();
  await page.locator('#map [data-page="/components/menu-page.zb"]').click();
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#see-page button').click()]);
  await expect.poll(() => popup.url()).toBe(`${url}menu`);
  await expect(popup.locator('body')).toHaveText('runnable-app at /menu');
  await popup.close();
  await page.locator('#view-run button').click();
  await page.locator('#run-stop button').click();
  await expect(page.locator('#run-state')).toHaveAttribute('data-state', 'stopped');
  await page.locator('#view-map button').click();
  await expect(page.locator('#see-page')).toHaveCount(0);
});
