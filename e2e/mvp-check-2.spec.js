// Regressions for what the second MVP check found by using the Builder: a click on a disabled
// control, components imported from a package, a demo that needed a file of Zubra UI's site, a
// file with a byte-order mark, and edits to the in-memory Zubra UI copy.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { builderState, openBuilder, openComponent, openFolder, previewReady } from './helpers.js';

test('a click on a disabled button in the preview selects it', async ({ page }) => {
  await openBuilder(page);
  const preview = await openFolder(page, { 'x-nav.zb': '<x-nav>\n  <p>Page 1</p>\n  <button disabled>Next <b>›</b></button>\n</x-nav>\n' });
  await preview.locator('p').click();
  await expect(page.locator('#where')).toHaveAttribute('data-line', '2');
  // Chromium sends no click to a disabled button or anything in it; the press still selects.
  await preview.locator('button b').click({ force: true });
  await expect(page.locator('#selected')).toHaveText('<b>');
  await expect(page.locator('#where')).toHaveAttribute('data-line', '3');
});

test('components imported from a package: the folder\'s own node_modules, else the Builder\'s Zubra UI', async ({ page }) => {
  await openBuilder(page);
  const pageFile = "<script>\n  import 'zubra-ui/components/action-button.zb'\n</script>\n<x-page>\n  <action-button variant=\"outline\">Hi</action-button>\n</x-page>\n";
  // Nothing installed in the folder: Zubra UI from the Builder, said so.
  let preview = await openFolder(page, { 'x-page.zb': pageFile });
  await expect(page.locator('#problems')).toHaveCount(0);
  await expect(preview.locator('action-button')).toContainText('Hi');
  expect(await preview.locator('action-button').evaluate((element) => element.matches(':defined'))).toBe(true);
  await expect(page.locator('#status')).toContainText("isn't in this folder's node_modules");
  // Its props are the package's, on the tag in the folder's file.
  await preview.locator('action-button').click();
  await expect(page.locator('#selected')).toHaveText('<action-button>');
  await expect(page.locator('#props [data-prop=variant] select')).toHaveValue('outline');
  // Installed in the folder: that copy, as the project builds it.
  const original = readFileSync(new URL('../node_modules/zubra-ui/components/action-button.zb', import.meta.url), 'utf8');
  const close = original.lastIndexOf('</action-button>');
  const installed = `${original.slice(0, close)}  <i data-installed>installed copy</i>\n${original.slice(close)}`;
  expect(installed).toContain('data-installed');
  preview = await openFolder(page, { 'x-page.zb': pageFile, 'node_modules/zubra-ui/components/action-button.zb': installed });
  await expect(preview.locator('action-button [data-installed]')).toHaveText('installed copy');
  await expect(page.locator('#status')).not.toContainText("isn't in this folder's node_modules");
  // A package's files are previewed, never listed to open.
  await expect(page.locator('#files')).not.toContainText('action-button.zb');
});

test('image-gallery by name shows photos, and nothing is blocked', async ({ page }) => {
  const blocked = [];
  page.on('console', (message) => { if (/Content Security Policy|Couldn't load|unsafe URL/i.test(message.text())) blocked.push(message.text()); });
  await openBuilder(page);
  await openComponent(page, 'image-gallery');
  const preview = await previewReady(page);
  await expect(preview.locator('image-gallery img')).toHaveCount(4);
  // Drawn, not just there: each photo loaded.
  await expect.poll(() => preview.locator('image-gallery img').evaluateAll((images) => images.map((image) => image.complete && image.naturalWidth > 0))).toEqual([true, true, true, true]);
  await expect(preview.locator('image-gallery')).not.toContainText("Couldn't load");
  expect(blocked).toEqual([]);
});

test('a file with a byte-order mark: the note says why, and doesn\'t offer what it can\'t do', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, { 'x-plain.zb': `${String.fromCharCode(0xfeff)}<x-plain label="hi">\n  <p>{label}</p>\n</x-plain>\n` }, { preview: false });
  await expect(page.locator('#preview-host')).toContainText('byte-order mark');
  await expect(page.locator('#preview-host')).not.toContainText('can still be edited');
  await expect(page.locator('#where')).toContainText('/x-plain.zb:1:1');
});

test('edits to the Zubra UI copy: the status says where they are, and leaving asks first', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'status-badge');
  await page.locator('#props [data-prop=variant] select').selectOption('danger');
  await expect(page.locator('#status')).toContainText('in the in-memory copy (Save as… keeps it)');
  const dialog = new Promise((resolve) => page.once('dialog', (d) => { resolve(d.type()); d.dismiss(); }));
  await page.close({ runBeforeUnload: true });
  expect(await dialog).toBe('beforeunload');
});

test('the Zubra UI copy with every edit undone leaves without asking', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'status-badge');
  await page.locator('#props [data-prop=variant] select').selectOption('danger');
  await expect.poll(async () => (await builderState(page)).canUndo).toBe(true);
  await page.locator('#undo').click();
  await expect.poll(async () => (await builderState(page)).canUndo).toBe(false);
  let asked = false;
  page.once('dialog', (d) => { asked = true; d.dismiss(); });
  await page.close({ runBeforeUnload: true });
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(asked).toBe(false);
});

test('a package component that imports its siblings previews (Zubra UI\'s pricing-block uses segmented-control)', async ({ page }) => {
  await openBuilder(page);
  const preview = await openFolder(page, { 'x-page.zb': "<script>\n  import 'zubra-ui/components/pricing-block.zb'\n</script>\n<x-page>\n  <pricing-block></pricing-block>\n</x-page>\n" });
  await expect(page.locator('#problems')).toHaveCount(0);
  await expect.poll(() => preview.locator('pricing-block').evaluate((element) => element.matches(':defined'))).toBe(true);
  // The sibling it imports is defined too (pricing-block shows it only in some states).
  await expect.poll(() => preview.locator('body').evaluate(() => Boolean(customElements.get('segmented-control')))).toBe(true);
});

test('a package\'s own script comes from its node_modules folder, not a file of the same path in the project', async ({ page }) => {
  await openBuilder(page);
  const preview = await openFolder(page, {
    'x-page.zb': "<script>\n  import 'mypkg/x-widget.zb'\n</script>\n<x-page>\n  <x-widget></x-widget>\n</x-page>\n",
    'node_modules/mypkg/x-widget.zb': "<script>\n  import { word } from './helper.js'\n</script>\n<x-widget>\n  <p>{word}</p>\n</x-widget>\n",
    'node_modules/mypkg/helper.js': "export const word = 'from the package';\n",
    'mypkg/helper.js': "export const word = 'the wrong file';\n",
  });
  await expect(page.locator('#problems')).toHaveCount(0);
  await expect(preview.locator('x-widget p')).toHaveText('from the package');
});
