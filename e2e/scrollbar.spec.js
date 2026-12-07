// The fifth check: using the preview's scrollbar must not change the selection. Its own file:
// Playwright starts headless Chromium with --hide-scrollbars, and drawing them needs a launch
// option, which Playwright allows only at a file's top level.
import { expect, test } from '@playwright/test';
import { openBuilder, openFolder } from './helpers.js';

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const previewFrame = (page) => page.frames().find((frame) => frame.url() === 'about:srcdoc');

test('using the preview\'s scrollbar leaves the selection alone', async ({ page }) => {
  await openBuilder(page);
  const rows = Array.from({ length: 40 }, (_, i) => `  <p>Row ${i}</p>`).join('\n');
  const preview = await openFolder(page, { 'x-long.zb': `<x-long>\n  <h3>Long</h3>\n${rows}\n</x-long>\n` });
  // Headless Chromium draws no scrollbar unless one is styled: give the page a classic one.
  await previewFrame(page).evaluate(() => {
    const style = document.createElement('style');
    style.textContent = 'html { overflow-y: scroll; } ::-webkit-scrollbar { width: 16px; height: 16px; background: #eee; } ::-webkit-scrollbar-thumb { background: #888; }';
    document.head.append(style);
  });
  await preview.locator('p').nth(3).click();
  await expect(page.locator('#selected')).toHaveText('<p>');
  const frame = await page.locator('#preview').boundingBox();
  const width = await previewFrame(page).evaluate(() => document.documentElement.clientWidth);
  // The track, below the thumb: a click there scrolls the page.
  const x = frame.x + width + 8;
  await page.mouse.click(x, frame.y + frame.height - 40);
  await expect.poll(() => previewFrame(page).evaluate(() => document.scrollingElement.scrollTop)).toBeGreaterThan(0);
  await page.waitForTimeout(200);
  await expect(page.locator('#selected')).toHaveText('<p>');
  // The thumb, dragged.
  await page.mouse.move(x, frame.y + 20);
  await page.mouse.down();
  await page.mouse.move(x, frame.y + 120, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  await expect(page.locator('#selected')).toHaveText('<p>');
  // And a click in the page still selects.
  await preview.locator('h3').click();
  await expect(page.locator('#selected')).toHaveText('<h3>');
});
