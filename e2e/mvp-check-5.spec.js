// Regressions for what the fifth check found: the preview's scrollbar, an edit typed right after
// Undo, Enter in a form in the preview, and a commented-out import.
import { expect, test } from '@playwright/test';
import { openBuilder, openFolder, previewReady, stored } from './helpers.js';

const previewFrame = (page) => page.frames().find((frame) => frame.url() === 'about:srcdoc');


test('an edit typed right after Undo is written; only the field left by pressing Undo is dropped', async ({ page }) => {
  await openBuilder(page);
  const card = '<x-card heading="Hello" sub="S">\n  <h3>{heading}</h3>\n  <p>{sub}</p>\n</x-card>\n';
  await openFolder(page, { 'x-card.zb': card });
  const heading = page.locator('#props [data-prop=heading] input');
  const sub = page.locator('#props [data-prop=sub] input');
  await heading.fill('One');
  await heading.press('Enter');
  await expect.poll(() => stored(page, 'x-card.zb')).toContain('heading="One"');
  await page.locator('#undo').click();
  await expect.poll(() => stored(page, 'x-card.zb')).toBe(card);
  // Straight away, at a person's pace: a new edit in another field.
  await sub.click();
  await sub.press('Control+a');
  await sub.pressSequentially('Hi', { delay: 60 });
  await sub.press('Enter');
  await expect.poll(() => stored(page, 'x-card.zb')).toContain('sub="Hi"');
  // The field that had the focus when Undo was pressed: its typing is dropped, and the undo takes
  // back the last edit written (sub="Hi"). Had the typing been written first, the undo would have
  // taken back that instead, leaving sub="Hi".
  await sub.fill('Typed, not kept');
  await page.locator('#undo').click();
  await expect.poll(() => stored(page, 'x-card.zb')).toBe(card);
});

test('Enter in a form field in the preview doesn\'t select the form\'s submit button', async ({ page }) => {
  await openBuilder(page);
  const preview = await openFolder(page, { 'x-form.zb': '<x-form>\n  <p>Search</p>\n  <form><input name="q" value=""><button type="submit">Go</button></form>\n</x-form>\n' });
  await preview.locator('p').click();
  await expect(page.locator('#selected')).toHaveText('<p>');
  await previewFrame(page).evaluate(() => document.querySelector('input').focus());
  await previewFrame(page).locator('input').press('Enter');
  await page.waitForTimeout(300);
  await expect(page.locator('#selected')).toHaveText('<p>');
});

test('a commented-out import in a component\'s script doesn\'t stop the preview', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, {
    'my-page.zb': "<script>\n  // import './fancy-box.zb'\n  // import { helper } from './util.js'\n</script>\n<my-page>\n  <p>Plain</p>\n</my-page>\n",
    // Doesn't compile: were the commented import followed, the page's preview would fail with it.
    'fancy-box.zb': '<fancy-box>\n  <p>{missing}</p>\n</fancy-box>\n',
  }, { preview: false });
  await page.locator('#files').getByText('my-page.zb').click();
  const preview = await previewReady(page);
  await expect(preview.locator('p')).toHaveText('Plain');
  await expect(page.locator('#problems')).toHaveCount(0);
});
