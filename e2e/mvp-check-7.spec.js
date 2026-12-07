// Regressions for what the seventh check found: the page scrolling away under a long inspector,
// typing carried to the next pick, the focus after a pick, and double and right clicks.
import { expect, test } from '@playwright/test';
import { builderState, openBuilder, openComponent, openFolder, previewReady, stored } from './helpers.js';

const previewFrame = (page) => page.frames().find((frame) => frame.url() === 'about:srcdoc');

test('a long inspector scrolls inside its pane; the page itself never scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await openBuilder(page);
  await openComponent(page, 'action-button');
  const box = await page.locator('#inspector').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 600);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => ({ height: document.scrollingElement.scrollHeight, scrollY }))).toEqual({ height: 700, scrollY: 0 });
});

test('text typed but not committed goes to the tag it was typed for, not the one picked next', async ({ page }) => {
  await openBuilder(page);
  const pageText = "<script>\n  import './x-card.zb'\n</script>\n<x-page>\n  <x-card title=\"Same\"></x-card>\n  <x-card title=\"Same\"></x-card>\n  <p>after</p>\n</x-page>\n";
  const preview = await openFolder(page, { 'x-page.zb': pageText, 'x-card.zb': '<x-card title="">\n  <b>{title}</b>\n</x-card>\n' });
  await preview.locator('x-card b').first().click();
  await expect(page.locator('#where')).toHaveAttribute('data-line', '5');
  const field = page.locator('#props [data-prop=title] input');
  await field.fill('Changed');
  // Without Enter, pick the second card.
  await preview.locator('x-card b').nth(1).click();
  await expect(page.locator('#where')).toHaveAttribute('data-line', '6');
  await expect.poll(() => stored(page, 'x-page.zb')).toBe(pageText.replace('<x-card title="Same"></x-card>', '<x-card title="Changed"></x-card>'));
  await expect(field).toHaveValue('Same');
});

test('after a click in the preview, Escape acts on the selection, not on the control that had the focus', async ({ page }) => {
  await openBuilder(page);
  const preview = await openFolder(page, { 'x-card.zb': '<x-card>\n  <div>\n    <p>Body</p>\n  </div>\n</x-card>\n' });
  await page.locator('#files [role=treeitem]').filter({ hasText: 'x-card.zb' }).focus();
  await preview.locator('p').click();
  await expect(page.locator('#selected')).toHaveText('<p>');
  await page.keyboard.press('Escape');
  await expect(page.locator('#selected')).toHaveText('<div>');
});

test('while picking, a double click or a right click doesn\'t reach the component', async ({ page }) => {
  await openBuilder(page);
  const preview = await openFolder(page, { 'x-card.zb': '<x-card>\n  <p>Body</p>\n</x-card>\n' });
  await previewFrame(page).evaluate(() => {
    window.seen = [];
    for (const type of ['dblclick', 'contextmenu', 'auxclick']) document.querySelector('p').addEventListener(type, () => window.seen.push(type));
  });
  await preview.locator('p').dblclick();
  await preview.locator('p').click({ button: 'right' });
  await preview.locator('p').click({ button: 'middle' });
  await page.waitForTimeout(200);
  expect(await previewFrame(page).evaluate(() => window.seen)).toEqual([]);
  expect((await builderState(page)).selection).toBeTruthy();
});
