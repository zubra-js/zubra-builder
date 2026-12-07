// Regressions for what the MVP check found by using the Builder (each was reproduced before it was
// fixed): a file that doesn't compile, JSX components, files changed by another editor, undo from
// the preview, the history buttons and a pending field, the library kept across a folder, and the
// hover outline.
import { expect, test } from '@playwright/test';
import { builderState, openBuilder, openComponent, openFolder, previewReady, stored, writeOutside } from './helpers.js';

const previewFrame = (page) => page.frames().find((frame) => frame !== page.mainFrame() && frame.url() === 'about:srcdoc');

test('a file that doesn\'t compile replaces the preview with a note, and its props still show', async ({ page }) => {
  const errors = await openBuilder(page);
  await openFolder(page, {
    'a-good.zb': '<a-good word="hi">\n  <p>{word}</p>\n</a-good>\n',
    'c-two.zb': "<script>\n  import { y } from './missing2.js'\n</script>\n<c-two gamma={3}>\n  <p>{gamma}{y}</p>\n</c-two>\n",
  });
  await expect(page.locator('#title')).toHaveText('project');
  await page.locator('#files').getByText('c-two.zb').click();
  await expect(page.locator('#problems')).toContainText('missing2.js');
  await expect(page.locator('#preview')).toHaveCount(0);
  await expect(page.locator('#preview-host')).toContainText("doesn't compile as it is");
  await expect(page.locator('#selected')).toHaveText('<c-two>');
  await expect(page.locator('#props [data-prop=gamma] input')).toHaveValue('3');
  expect(errors).toEqual([]);
});

test('a .zb that uses a JSX component previews it; the JSX file is listed and left alone', async ({ page }) => {
  await openBuilder(page);
  const preview = await openFolder(page, {
    'app-page.zb': "<script>\n  import './star-rating.zb.tsx'\n</script>\n<app-page>\n  <star-rating value={1} />\n</app-page>\n",
    'star-rating.zb.tsx': 'export default function StarRating({ value = 0 }) { return <output>{value} stars</output> }\n',
  });
  await expect(preview.locator('star-rating output')).toHaveText('1 stars');
  await page.locator('#files').getByText('star-rating.zb.tsx').click();
  await expect(page.locator('#status')).toContainText('JSX component');
  expect((await builderState(page)).entry).toBe('/app-page.zb');
});

test('a file changed by another editor is shown as it is now when it is opened', async ({ page }) => {
  await openBuilder(page);
  const card = "<script>\n  import './x-badge.zb'\n</script>\n<x-card>\n  <x-badge></x-badge>\n</x-card>\n";
  await openFolder(page, { 'x-card.zb': card, 'x-badge.zb': '<x-badge label="Old">\n  <b>{label}</b>\n</x-badge>\n' });
  await writeOutside(page, 'x-badge.zb', '<x-badge label="Changed elsewhere">\n  <b>{label}</b>\n</x-badge>\n');
  await page.locator('#files').getByText('x-badge.zb').click();
  await expect(page.locator('#props [data-prop=label] input')).toHaveValue('Changed elsewhere');
  await expect((await previewReady(page)).locator('x-badge b')).toHaveText('Changed elsewhere');
  // And an edit now builds on that text: nothing is refused or lost.
  await page.locator('#props [data-prop=label] input').fill('From the Builder');
  await page.locator('#props [data-prop=label] input').press('Enter');
  await expect.poll(() => stored(page, 'x-badge.zb')).toContain('label="From the Builder"');
});

test('Ctrl+Z works after a click in the preview', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'status-badge');
  const before = (await builderState(page)).text;
  await page.locator('#props [data-prop=variant] select').selectOption('danger');
  await expect.poll(async () => (await builderState(page)).canUndo).toBe(true);
  await (await previewReady(page)).locator('status-badge span').click();
  // The selection arriving is when the Builder takes the focus back (a person is never faster).
  await expect(page.locator('#selected')).not.toHaveText('<status-badge>');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await builderState(page)).text).toBe(before);
});

test('pressing Redo with a field half-typed redoes, and drops what was typed', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'toggle-switch');
  const label = page.locator('#props [data-prop=label] input');
  await label.fill('Dark mode');
  await label.press('Enter');
  await expect.poll(async () => (await builderState(page)).canUndo).toBe(true);
  const edited = (await builderState(page)).text;
  await page.locator('#undo').click();
  await expect.poll(async () => (await builderState(page)).canRedo).toBe(true);
  await page.locator('#props [data-prop=label] input').fill('Typed, never committed');
  await page.locator('#redo').click();
  await expect.poll(async () => (await builderState(page)).text).toBe(edited);
});

test('the library copy and its history are kept while a folder is open', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'toggle-switch');
  await page.locator('#props [data-prop=label] input').fill('Dark mode');
  await page.locator('#props [data-prop=label] input').press('Enter');
  await expect.poll(async () => (await builderState(page)).canUndo).toBe(true);
  await openFolder(page, { 'x-a.zb': '<x-a>\n  <p>a</p>\n</x-a>\n' });
  await expect(page.locator('#component select')).toHaveValue('');
  await openComponent(page, 'toggle-switch');
  const state = await builderState(page);
  expect(state.text).toContain('label="Dark mode"');
  expect(state.canUndo).toBe(true);
});

test('the hover outline is on what a click would select, and goes when the pointer leaves', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'signin-block');
  const preview = await previewReady(page);
  // Inside the <toggle-switch> (whose own elements are another file's): the tag in signin-block.
  await preview.locator('toggle-switch button').hover();
  const frame = previewFrame(page);
  await expect.poll(() => frame.evaluate(() => [...document.querySelectorAll('[data-zb-hover]')].map((e) => e.localName))).toEqual(['toggle-switch']);
  await page.locator('#selected').hover();
  await expect.poll(() => frame.evaluate(() => document.querySelectorAll('[data-zb-hover]').length)).toBe(0);
});

test('an edit committed by opening another file is written to its own file, and the status says which', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, {
    'a-first.zb': '<a-first word="one">\n  <p>{word}</p>\n</a-first>\n',
    'b-second.zb': '<b-second>\n  <p>two</p>\n</b-second>\n',
  });
  await expect(page.locator('#props [data-prop=word] input')).toHaveValue('one');
  // Typed, not committed: the field is left by clicking another file in the tree.
  await page.locator('#props [data-prop=word] input').fill('typed');
  await page.locator('#files').getByText('b-second.zb').click();
  await expect.poll(() => stored(page, 'a-first.zb')).toBe('<a-first word="typed">\n  <p>{word}</p>\n</a-first>\n');
  await expect(page.locator('#status')).toContainText('Wrote /a-first.zb');
  expect(await stored(page, 'b-second.zb')).toBe('<b-second>\n  <p>two</p>\n</b-second>\n');
  expect((await builderState(page)).entry).toBe('/b-second.zb');
});
