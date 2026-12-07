// Regressions for what the sixth check found: a pick's press kept from the page, the keyboard's
// place after a pick, a trail step or Reset, and undo on a file deleted outside the Builder.
// (toast-region's variants draw at the page's edges: its toasts are in the browser's top layer,
// which no box on the page can hold; a limit in plan/evidence/b2-component-mode.md.)
import { expect, test } from '@playwright/test';
import { builderState, openBuilder, openComponent, openFolder, previewReady, stored } from './helpers.js';

const previewFrame = (page) => page.frames().find((frame) => frame.url() === 'about:srcdoc');
const focusedId = (page) => page.evaluate(() => {
  let node = document.activeElement;
  while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
  return node?.closest?.('[id], [data-prop], [data-trail]')?.getAttribute('data-trail') ?? node?.closest?.('[data-prop]')?.getAttribute('data-prop') ?? node?.closest?.('[id]')?.id ?? node?.tagName;
});

test('while picking, a press only selects: a range doesn\'t move, a panel doesn\'t resize', async ({ page }) => {
  await openBuilder(page);
  const preview = await openFolder(page, { 'r-x.zb': '<r-x>\n  <input id="range" type="range" min="0" max="100" value="10">\n</r-x>\n' });
  const range = preview.locator('#range');
  const box = await range.boundingBox();
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height / 2);
  await expect(page.locator('#selected')).toHaveText('<input>');
  expect(await range.evaluate((input) => input.value)).toBe('10');

  await openComponent(page, 'split-panel');
  const split = await previewReady(page);
  const bar = split.locator('split-panel .split-bar').first();
  const before = await split.locator('split-panel').evaluate((element) => element.position ?? getComputedStyle(element.shadowRoot?.firstElementChild ?? element).getPropertyValue('--split'));
  const at = await bar.boundingBox();
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x - 120, at.y + at.height / 2, { steps: 6 });
  await page.mouse.up();
  const after = await split.locator('split-panel').evaluate((element) => element.position ?? getComputedStyle(element.shadowRoot?.firstElementChild ?? element).getPropertyValue('--split'));
  expect(after).toEqual(before);
});

test('a pick from the keyboard keeps the user\'s place: the next Tab goes on from there', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, { 'my-page.zb': '<my-page>\n  <button id="b1">One</button>\n  <button id="b2">Two</button>\n  <button id="b3">Three</button>\n</my-page>\n' });
  await previewFrame(page).locator('#b2').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#where')).toHaveAttribute('data-line', '3');
  await page.keyboard.press('Tab');
  expect(await previewFrame(page).evaluate(() => document.activeElement?.id)).toBe('b3');
});

test('a trail step or Reset pressed from the keyboard leaves the focus in the inspector', async ({ page }) => {
  await openBuilder(page);
  const page_ = "<script>\n  import './x-tag.zb'\n</script>\n<x-page>\n  <x-tag label=\"Hi\"></x-tag>\n</x-page>\n";
  const preview = await openFolder(page, { 'x-page.zb': page_, 'x-tag.zb': '<x-tag label="Default">\n  <span>{label}</span>\n</x-tag>\n' });
  // The span is written in x-tag.zb: a click on it selects the <x-tag> written in the page.
  await preview.locator('x-tag span').click();
  await expect(page.locator('#selected')).toHaveText('<x-tag>');
  // Reset `label`: the button goes once the prop is unset.
  await page.locator('#props [data-prop=label] [data-reset] button, #props [data-reset=label] button').first().focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => stored(page, 'x-page.zb')).toContain('<x-tag></x-tag>');
  await expect.poll(() => focusedId(page)).toBe('label');
  // The trail: its first step, pressed from the keyboard, becomes the current one.
  await page.locator('#trail [data-trail="<x-page>"] button').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#selected')).toHaveText('<x-page>');
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true);
});

test('undo when its file was deleted outside the Builder: says so, and the rest of the history still works', async ({ page }) => {
  await openBuilder(page);
  const a = '<a-one label="a">\n  <b>{label}</b>\n</a-one>\n';
  const b = '<b-two label="b">\n  <b>{label}</b>\n</b-two>\n';
  await openFolder(page, { 'a-one.zb': a, 'b-two.zb': b });
  const field = page.locator('#props [data-prop=label] input');
  // Each time, wait for the inspector to show the file before typing (an edit goes to what it shows).
  await page.locator('#files').getByText('b-two.zb').click();
  await expect(page.locator('#where')).toContainText('/b-two.zb');
  await expect(field).toHaveValue('b');
  await field.fill('b2'); await field.press('Enter');
  await expect.poll(() => stored(page, 'b-two.zb')).toContain('label="b2"');
  await page.locator('#files').getByText('a-one.zb').click();
  await expect(page.locator('#where')).toContainText('/a-one.zb');
  await expect(field).toHaveValue('a');
  await field.fill('a2'); await field.press('Enter');
  await expect.poll(() => stored(page, 'a-one.zb')).toContain('label="a2"');
  await page.locator('#files').getByText('b-two.zb').click();
  await page.evaluate(async () => (await (await navigator.storage.getDirectory()).getDirectoryHandle('project')).removeEntry('a-one.zb'));
  await page.locator('#undo').click();
  await expect(page.locator('#status')).toContainText("Couldn't undo in /a-one.zb");
  await page.locator('#undo').click();
  await expect.poll(() => stored(page, 'b-two.zb')).toBe(b);
  expect((await builderState(page)).canUndo).toBe(false);
});

test('typing in the inspector right after opening a file isn\'t wiped when the preview is ready', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, { 'a-one.zb': '<a-one label="a">\n  <b>{label}</b>\n</a-one>\n', 'b-two.zb': '<b-two label="b">\n  <b>{label}</b>\n</b-two>\n' });
  // A slow disk: the preview is built well after the inspector first shows the file.
  await page.evaluate(() => {
    const get = FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile = async function () { await new Promise((resolve) => setTimeout(resolve, 300)); return get.call(this); };
  });
  await page.locator('#files').getByText('b-two.zb').click();
  const field = page.locator('#props [data-prop=label] input');
  await expect(field).toHaveValue('b');
  await field.fill('typed early');
  await expect(page.locator('#preview[data-ready]')).toHaveAttribute('title', 'Preview of /b-two.zb', { timeout: 20_000 });
  await page.waitForTimeout(500);
  await expect(field).toHaveValue('typed early');
});
