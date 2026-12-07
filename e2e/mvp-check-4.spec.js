// Regressions for what the fourth check found: the history buttons from the keyboard, Escape and
// Enter in the Builder's controls, radio-group's variants, a drag in the preview, scripts and files
// changed or added outside, and a value that would stop a file compiling.
import { expect, test } from '@playwright/test';
import { builderState, openBuilder, openComponent, openFolder, previewReady, stored, writeOutside } from './helpers.js';

const card = '<x-card heading="Hello">\n  <h3>{heading}</h3>\n  <p>Body</p>\n</x-card>\n';

test('Tab reaches Undo once there is something to undo, and keyboard Undo leaves the focus on Redo', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'status-badge');
  await page.locator('#props [data-prop=variant] select').selectOption('danger');
  await expect.poll(async () => (await builderState(page)).canUndo).toBe(true);
  await page.locator('#open-folder button').focus();
  const stops = [];
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    stops.push(await page.evaluate(() => document.activeElement?.closest('[id]')?.id ?? document.activeElement?.tagName));
  }
  expect(stops).toContain('undo');
  await page.locator('#undo button').focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await builderState(page)).canUndo).toBe(false);
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[id]')?.id)).toBe('redo');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await builderState(page)).canRedo).toBe(false);
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[id]')?.id)).toBe('undo');
});

test('Escape in an inspector control is the control\'s; Enter on the open file in the tree selects its component', async ({ page }) => {
  await openBuilder(page);
  const preview = await openFolder(page, { 'x-card.zb': card });
  await preview.locator('h3').click();
  await expect(page.locator('#selected')).toHaveText('<h3>');
  await page.locator('#trail [data-trail="<x-card>"] button').focus();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await expect(page.locator('#selected')).toHaveText('<h3>');
  await page.locator('#files [role=treeitem]').filter({ hasText: 'x-card.zb' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#selected')).toHaveText('<x-card>');
  // A text field showing the file's value: Escape there doesn't move the selection either.
  await page.locator('#props [data-prop=heading] input').focus();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await expect(page.locator('#selected')).toHaveText('<x-card>');
});

test('radio-group with variants: every instance shows its own value', async ({ page }) => {
  await openBuilder(page);
  await page.locator('#variants [role=switch]').click();
  await openComponent(page, 'radio-group');
  const preview = await previewReady(page);
  await expect(preview.locator('[data-zb-variant]').first()).toBeAttached();
  const checked = await preview.locator('body').evaluate(() => [...document.querySelectorAll('[data-zb-instance], [data-zb-variant]')]
    .map((element) => ({ value: element.value, checked: element.querySelector('input[type=radio]:checked')?.value ?? null })));
  expect(checked.length).toBeGreaterThan(1);
  for (const instance of checked) expect(instance.checked).toBe(instance.value);
});

test('a drag inside the preview selects nothing; a click still does', async ({ page }) => {
  await openBuilder(page);
  const preview = await openFolder(page, { 'x-card.zb': card });
  const from = await preview.locator('h3').boundingBox();
  const to = await preview.locator('p').boundingBox();
  // (Boxes are in the page's coordinates, frame included.) Press on the heading, release on the paragraph.
  await page.mouse.move(from.x + 4, from.y + 4);
  await page.mouse.down();
  await page.mouse.move(to.x + 4, to.y + 4, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await expect(page.locator('#selected')).toHaveText('<x-card>');
  await preview.locator('p').click();
  await expect(page.locator('#selected')).toHaveText('<p>');
});

test('a script changed outside, and a component added outside, show in the next preview', async ({ page }) => {
  await openBuilder(page);
  const preview = await openFolder(page, {
    'x-page.zb': "<script>\n  import { word } from './words.js'\n</script>\n<x-page>\n  <p>{word}</p>\n</x-page>\n",
    'words.js': "export const word = 'first';\n",
  });
  await expect(preview.locator('p')).toHaveText('first');
  await writeOutside(page, 'words.js', "export const word = 'second';\n");
  // A new component, and the page importing it, both written by another editor.
  await page.evaluate(async () => {
    const project = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
    const w = await (await project.getFileHandle('x-new.zb', { create: true })).createWritable();
    await w.write('<x-new>\n  <b>new</b>\n</x-new>\n');
    await w.close();
  });
  await writeOutside(page, 'x-page.zb', "<script>\n  import { word } from './words.js'\n  import './x-new.zb'\n</script>\n<x-page>\n  <p>{word}</p>\n  <x-new></x-new>\n</x-page>\n");
  await page.locator('#variants [role=switch]').click(); // any action that previews again
  const next = await previewReady(page);
  await expect(next.locator('p').first()).toHaveText('second');
  await expect(next.locator('x-new b')).toHaveText('new');
  await expect(page.locator('#problems')).toHaveCount(0);
  await expect(page.locator('#files')).toContainText('x-new.zb');
});

test('a value that would stop the file compiling is refused, and nothing is written', async ({ page }) => {
  await openBuilder(page);
  const page_ = "<script>\n  import './x-list.zb'\n</script>\n<x-page>\n  <x-list items={[1, 2]}></x-list>\n</x-page>\n";
  const preview = await openFolder(page, { 'x-page.zb': page_, 'x-list.zb': '<x-list items={[]}>\n  <b>{items.length}</b>\n</x-list>\n' });
  await preview.locator('x-list').click();
  await expect(page.locator('#selected')).toHaveText('<x-list>');
  const field = page.locator('#props [data-prop=items] textarea, #props [data-prop=items] input').first();
  await field.fill('"three"');
  await field.press('Enter');
  await expect(page.locator('#status')).toContainText('Not written: the edit would stop the file compiling');
  expect(await stored(page, 'x-page.zb')).toBe(page_);
  expect((await builderState(page)).canUndo).toBe(false);
});
