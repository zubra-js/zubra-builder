// B2 in the browser: open, select, edit, undo, redo and reload.
//
// A folder is opened from the origin's private file system: a real FileSystemDirectoryHandle,
// handed to the same openDirectory the "Open folder…" button calls after the picker (a test
// can't click through the browser's own picker). What the Builder writes is read back from it.
import { expect, test } from '@playwright/test';
import { builderState, changedLines, openBuilder, openComponent, previewReady } from './helpers.js';

const CARD = [
  '<script>',
  "  import './x-badge.zb'",
  '</script>',
  '<x-card heading="Hello" tone="plain" count={1}>',
  '  <h2>{heading}</h2>',
  '  <!-- a comment the Builder never touches -->',
  '  <x-badge label="New"></x-badge>',
  '  <p class="body">{count} things</p>',
  '</x-card>',
  '',
].join('\r\n');
const BADGE = [
  '<x-badge label="" urgent={false}>',
  '  <b class:urgent={urgent}>{label}</b>',
  '</x-badge>',
  '',
].join('\r\n');

/** Write `files` into a fresh folder of the private file system and open it in the Builder. */
async function openFolder(page, files) {
  await page.evaluate(async (files) => {
    const root = await navigator.storage.getDirectory();
    for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
    const project = await root.getDirectoryHandle('project', { create: true });
    for (const [path, text] of Object.entries(files)) {
      const parts = path.split('/');
      let dir = project;
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
      const writable = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable();
      await writable.write(text);
      await writable.close();
    }
    await window.zubraBuilder.openDirectory(project);
  }, files);
  return previewReady(page);
}

/** A file's text as stored in the private file system. */
const stored = (page, path) => page.evaluate(async (path) => {
  let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
  const parts = path.split('/');
  for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
  // While the Builder's write is open the file can't be read: try again shortly.
  for (let tries = 0; ; tries++) {
    try {
      return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await (await (await dir.getFileHandle(parts.at(-1))).getFile()).arrayBuffer());
    } catch (error) {
      if (error.name !== 'NotReadableError' || tries > 40) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
}, path);

test('open a folder, select a tag, edit it, undo, redo, and reload', async ({ page }) => {
  const errors = await openBuilder(page);
  const preview = await openFolder(page, { 'components/x-card.zb': CARD, 'components/x-badge.zb': BADGE });
  await expect(page.locator('#title')).toHaveText('project');
  await expect(page.locator('#files')).toContainText('x-card.zb');
  await expect(preview.locator('x-card h2')).toHaveText('Hello');

  // Select: the <x-badge> written in x-card.zb, line 7.
  await preview.locator('x-badge').click();
  await expect(page.locator('#selected')).toHaveText('<x-badge>');
  await expect(page.locator('#where')).toHaveAttribute('data-line', '7');

  // Edit: its label prop, through the inspector's text field. One line changes, CRLF kept.
  const label = page.locator('#props [data-prop=label] input');
  await expect(label).toHaveValue('New');
  // Props from x-badge's manifest, with their types and defaults: `urgent` isn't written here.
  await expect(page.locator('#props [data-prop=label]')).toContainText('string · default ""');
  await expect(page.locator('#props [data-prop=urgent]')).toHaveAttribute('data-state', 'unset');
  await expect(page.locator('#props [data-prop=urgent]')).toContainText('boolean · not set · default false');
  await label.fill('Fresh');
  await label.press('Enter');
  await expect.poll(() => stored(page, 'components/x-card.zb')).toContain('label="Fresh"');
  const edited = await stored(page, 'components/x-card.zb');
  expect(changedLines(CARD, edited)).toEqual([['  <x-badge label="New"></x-badge>\r', '  <x-badge label="Fresh"></x-badge>\r']]);
  await expect((await previewReady(page)).locator('x-badge b')).toHaveText('Fresh');

  // A prop the tag doesn't have yet is added after the last attribute.
  await page.locator('#props [data-prop=urgent] [role=switch]').click();
  await expect.poll(() => stored(page, 'components/x-card.zb')).toContain('<x-badge label="Fresh" urgent={true}></x-badge>');

  // Undo twice (the button, then the keyboard), then redo.
  await page.locator('#undo').click();
  await expect.poll(() => stored(page, 'components/x-card.zb')).toBe(edited);
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await expect.poll(() => stored(page, 'components/x-card.zb')).toBe(CARD);
  await expect((await previewReady(page)).locator('x-badge b')).toHaveText('New');
  await page.locator('#redo').click();
  await expect.poll(() => stored(page, 'components/x-card.zb')).toBe(edited);

  // Reload: the edit is in the file, not in the Builder.
  await page.reload();
  await expect(page.locator('html[data-ready]')).toBeAttached();
  await page.evaluate(async () => window.zubraBuilder.openDirectory(await (await navigator.storage.getDirectory()).getDirectoryHandle('project')));
  await expect((await previewReady(page)).locator('x-badge b')).toHaveText('Fresh');
  expect(await stored(page, 'components/x-badge.zb')).toBe(BADGE);
  expect(errors).toEqual([]);
});

test('the component\'s own defaults: host props, a literal, and a refused value', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, { 'components/x-card.zb': CARD, 'components/x-badge.zb': BADGE });
  // Opening a file selects its host tag: its attributes are the props' defaults.
  await expect(page.locator('#selected')).toHaveText('<x-card>');
  const count = page.locator('#props [data-prop=count] input');
  await expect(count).toHaveValue('1');
  await count.fill('3');
  await count.press('Enter');
  await expect.poll(() => stored(page, 'components/x-card.zb')).toContain('count={3}');
  await expect((await previewReady(page)).locator('x-card p.body')).toHaveText('3 things');
  // Not a finite number: nothing is written, and the field says what it expects.
  await page.locator('#props [data-prop=count] input').fill('1e999');
  await page.locator('#props [data-prop=count] input').press('Enter');
  await expect(page.locator('#props [data-prop=count]')).toContainText('Expected a finite number');
  expect(await stored(page, 'components/x-card.zb')).toContain('count={3}');
  // The comment and the expressions are as they were.
  const text = await stored(page, 'components/x-card.zb');
  expect(text).toContain('<!-- a comment the Builder never touches -->');
  expect(text).toContain('<h2>{heading}</h2>');
});

test('a file changed by another editor is not overwritten', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, { 'components/x-card.zb': CARD, 'components/x-badge.zb': BADGE });
  const outside = CARD.replace('heading="Hello"', 'heading="Changed elsewhere"');
  await page.evaluate(async (text) => {
    const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('project')).getDirectoryHandle('components');
    const writable = await (await dir.getFileHandle('x-card.zb')).createWritable();
    await writable.write(text);
    await writable.close();
  }, outside);
  const heading = page.locator('#props [data-prop=heading] input');
  await heading.fill('From the Builder');
  await heading.press('Enter');
  await expect(page.locator('#status')).toContainText('changed outside the Builder');
  expect(await stored(page, 'components/x-card.zb')).toBe(outside);
  // Reloaded: the inspector shows the file as it is now.
  await expect(page.locator('#props [data-prop=heading] input')).toHaveValue('Changed elsewhere');
});

test('every Zubra UI component opens and runs in the preview', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = await openBuilder(page);
  const names = await page.locator('#component select option').evaluateAll((options) => options.map((option) => option.value).filter(Boolean));
  expect(names).toHaveLength(100);
  const failed = [];
  for (const name of names) {
    try {
      await openComponent(page, name);
      await expect(page.locator('#selected')).toHaveText(`<${name}>`);
    } catch (error) {
      failed.push({ name, error: error.message.split('\n')[0], status: await page.locator('#status').textContent() });
      continue;
    }
    const problem = (await page.locator('#problems').isVisible()) ? await page.locator('#problems').textContent() : null;
    const status = await page.locator('#status').textContent();
    const tags = await page.frameLocator('#preview').locator(`${name}`).evaluate((element) => element.matches(':defined')).catch(() => false);
    if (problem || /error/i.test(status) || !tags) failed.push({ name, problem, status, defined: tags });
  }
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);
});

test('Zubra UI by name: edit, undo, and the library copy is kept in memory', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'toggle-switch');
  const before = (await builderState(page)).text;
  await page.locator('#props [data-prop=label] input').fill('Dark mode');
  await page.locator('#props [data-prop=label] input').press('Enter');
  await expect.poll(async () => (await builderState(page)).canUndo).toBe(true);
  const after = (await builderState(page)).text;
  expect(changedLines(before, after)).toHaveLength(1);
  await expect((await previewReady(page)).locator('toggle-switch')).toContainText('Dark mode');
  await expect(page.locator('#save-as')).toBeVisible();
  await page.locator('#undo').click();
  await expect.poll(async () => (await builderState(page)).text).toBe(before);
});
