// Edits and previews wait for slow reads (a folder is on disk). What the user did in the meantime
// must not send an edit to another tag, or leave another file's preview up.
import { expect, test } from '@playwright/test';
import { scan } from '../src/core/scanner.js';
import { builderState, openBuilder, openFolder, stored } from './helpers.js';

/** Every file read in the Builder's page takes `ms` longer, as on a slow disk. */
const slowDisk = (page, ms) => page.evaluate((ms) => {
  const get = FileSystemFileHandle.prototype.getFile;
  FileSystemFileHandle.prototype.getFile = async function () {
    await new Promise((resolve) => setTimeout(resolve, ms));
    return get.call(this);
  };
}, ms);

/** A selection from the preview, as its bridge sends one after a click. */
const selectInPreview = (page, at) => page.frames().find((frame) => frame.url() === 'about:srcdoc').evaluate((at) => {
  const channel = document.querySelector('script:not([type])').textContent.match(/"channel":"([^"]+)"/)[1];
  parent.postMessage({ zb: 'select', chain: [at], channel }, '*');
}, at);

test('an edit waiting its turn goes to the tag that was shown when it was committed', async ({ page }) => {
  const card = '<x-card title="t">\n  <b>{title}</b>\n</x-card>\n';
  const pageText = "<script>\n  import './x-card.zb'\n</script>\n<x-page>\n  <x-card></x-card>\n  <x-card></x-card>\n</x-page>\n";
  const [first, second] = scan(pageText).elements.filter((e) => e.name === 'x-card').map((e) => e.start);
  await openBuilder(page);
  await openFolder(page, { 'x-page.zb': pageText, 'x-card.zb': card });
  await selectInPreview(page, `0:${first}`);
  await expect.poll(async () => (await builderState(page)).selection?.path).toEqual([1, 0]);
  await slowDisk(page, 400);
  // Two values committed for the first card; then, while they wait, the second card is selected.
  await page.evaluate(() => {
    const app = document.querySelector('builder-app');
    app.dispatchEvent(new CustomEvent('propedit', { detail: { name: 'title', input: 'first edit' } }));
    app.dispatchEvent(new CustomEvent('propedit', { detail: { name: 'title', input: 'second edit' } }));
  });
  await selectInPreview(page, `0:${second}`);
  const expected = pageText.replace('<x-card></x-card>', '<x-card title="second edit"></x-card>');
  await expect.poll(() => stored(page, 'x-page.zb'), { timeout: 20_000 }).toBe(expected);
  await page.waitForTimeout(1000);
  expect(await stored(page, 'x-page.zb')).toBe(expected);
});

test('opening two files quickly leaves the preview of the one that is open', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, {
    'a-page.zb': "<script>\n  import './x-1.zb'\n  import './x-2.zb'\n  import './x-3.zb'\n</script>\n<a-page>\n  <x-1></x-1><x-2></x-2><x-3></x-3>\n</a-page>\n",
    'b-page.zb': '<b-page>\n  <p>B</p>\n</b-page>\n',
    'x-1.zb': '<x-1>\n  <p>1</p>\n</x-1>\n',
    'x-2.zb': '<x-2>\n  <p>2</p>\n</x-2>\n',
    'x-3.zb': '<x-3>\n  <p>3</p>\n</x-3>\n',
  });
  await page.locator('#files').getByText('x-1.zb').click();
  await expect(page.locator('#preview')).toHaveAttribute('title', 'Preview of /x-1.zb');
  await slowDisk(page, 100);
  await page.locator('#files').getByText('a-page.zb').click();
  await page.locator('#files').getByText('b-page.zb').click();
  await expect(page.locator('#preview[data-ready]')).toHaveAttribute('title', 'Preview of /b-page.zb', { timeout: 20_000 });
  // The slower refresh of a-page, which started first, must not replace it afterwards.
  await page.waitForTimeout(2500);
  await expect(page.locator('#preview')).toHaveAttribute('title', 'Preview of /b-page.zb');
  expect((await builderState(page)).entry).toBe('/b-page.zb');
});
