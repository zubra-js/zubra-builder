// Regressions for what the third check found: getting back to the component after selecting
// inside it, Ctrl+Z right after an inspector edit, overlay variants and the selection box, a drag
// from the Builder, files deleted or not UTF-8.
import { expect, test } from '@playwright/test';
import { builderState, openBuilder, openComponent, openFolder, previewReady, stored } from './helpers.js';

const card = '<x-card heading="Hello">\n  <h3>{heading}</h3>\n  <p>Body</p>\n</x-card>\n';

test('after selecting inside a component, the trail, the stage, Escape and the tree select it again', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'text-field');
  const props = await page.locator('#props [data-prop]').count();
  expect(props).toBeGreaterThan(5);
  const preview = await previewReady(page);
  // The field covers the whole component: any click in it selects something inside.
  await preview.locator('text-field input').click();
  await expect(page.locator('#selected')).not.toHaveText('<text-field>');
  // The trail: the component first, each tag down to the selection.
  await expect(page.locator('#trail [data-trail]').first()).toHaveText('<text-field>');
  await page.locator('#trail [data-trail="<text-field>"]').click();
  await expect(page.locator('#selected')).toHaveText('<text-field>');
  await expect(page.locator('#props [data-prop]')).toHaveCount(props);
  // Escape: the parent, one step at a time, up to the component.
  await preview.locator('text-field input').click();
  await expect(page.locator('#selected')).toHaveText('<input>');
  const depth = (await builderState(page)).selection.path.length;
  await page.locator('#status').click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await builderState(page)).selection.path.length).toBe(depth - 1);
  // The stage around the component.
  await preview.locator('text-field input').click();
  await preview.locator('[data-preview]').click({ position: { x: 3, y: 3 } });
  await expect(page.locator('#selected')).toHaveText('<text-field>');
  // In a folder: the open file picked again in the tree.
  const folder = await openFolder(page, { 'x-card.zb': card });
  await folder.locator('h3').click();
  await expect(page.locator('#selected')).toHaveText('<h3>');
  await page.locator('#files').getByText('x-card.zb').click();
  await expect(page.locator('#selected')).toHaveText('<x-card>');
});

test('Ctrl+Z right after an inspector edit undoes it: a choice, and a text committed with Enter', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'status-badge');
  const before = (await builderState(page)).text;
  await page.locator('#props [data-prop=variant] select').selectOption('danger');
  await expect.poll(async () => (await builderState(page)).text).toContain('variant="danger"');
  await page.locator('#props [data-prop=variant] select').focus();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await builderState(page)).text).toBe(before);

  await openFolder(page, { 'x-card.zb': card });
  const field = page.locator('#props [data-prop=heading] input');
  await field.fill('Hello world');
  await field.press('Enter');
  await expect.poll(() => stored(page, 'x-card.zb')).toContain('heading="Hello world"');
  await expect(field).toHaveValue('Hello world');
  await field.press('Control+z');
  await expect.poll(() => stored(page, 'x-card.zb')).toBe(card);
  await expect(field).toHaveValue('Hello');
  // Typing not yet written is the field's own: Ctrl+Z there undoes the typing only.
  await field.fill('Draft');
  await field.press('Control+z');
  expect(await stored(page, 'x-card.zb')).toBe(card);
  expect((await builderState(page)).canRedo).toBe(true);
});

test('overlay variants each have an opener; the selection box is on the instance pressed', async ({ page }) => {
  await openBuilder(page);
  await page.locator('#variants [role=switch]').click();
  await openComponent(page, 'side-sheet');
  const preview = await previewReady(page);
  const openers = await preview.locator('[data-zb-variants] [data-zb-open]').count();
  expect(openers).toBe(await preview.locator('[data-zb-variant]').count());
  expect(openers).toBeGreaterThan(1);
  // Using the preview (not picking), a variant's opener opens that variant only.
  await page.locator('#picking [role=switch]').click();
  await preview.locator('[data-zb-variants] [data-zb-open]').last().click();
  const open = await preview.locator('body').evaluate(() => [...document.querySelectorAll('[data-zb-instance], [data-zb-variant]')].map((element) => Boolean(element.open)));
  expect(open.at(-1)).toBe(true);
  expect(open.filter(Boolean)).toHaveLength(1);
});

test('the selection box goes on the variant pressed, not the main instance', async ({ page }) => {
  await openBuilder(page);
  await page.locator('#variants [role=switch]').click();
  await openComponent(page, 'status-badge');
  const preview = await previewReady(page);
  const inner = preview.locator('[data-zb-variant]').last().locator('[data-zb-at^="0:"]').first();
  await inner.click();
  await expect.poll(() => preview.locator('[data-zb-box]').count()).toBe(1);
  const [box, target] = await Promise.all([preview.locator('[data-zb-box]').boundingBox(), inner.boundingBox()]);
  expect(Math.abs(box.x + 3 - target.x)).toBeLessThan(2);
  expect(Math.abs(box.y + 3 - target.y)).toBeLessThan(2);
});

test('a drag that starts in the Builder and ends over the preview selects nothing', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, { 'x-card.zb': card });
  await expect(page.locator('#selected')).toHaveText('<x-card>');
  // What Chromium sends the preview at the end of such a drag: a release, with no press before it.
  await page.frames().find((frame) => frame.url() === 'about:srcdoc').evaluate(() => {
    document.querySelector('h3').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, composed: true, isPrimary: true, button: 0, pointerId: 7 }));
  });
  await page.waitForTimeout(300);
  await expect(page.locator('#selected')).toHaveText('<x-card>');
  // A press and release in the preview still selects.
  await (await previewReady(page)).locator('h3').click();
  await expect(page.locator('#selected')).toHaveText('<h3>');
});

/** Remove a file of the opened folder, as another program would. */
const removeOutside = (page, name) => page.evaluate(async (name) => (await (await navigator.storage.getDirectory()).getDirectoryHandle('project')).removeEntry(name), name);

test('a file deleted outside the Builder: an import of it is a problem, and the open file going says so', async ({ page }) => {
  const errors = await openBuilder(page);
  const pageFile = "<script>\n  import './x-card.zb'\n</script>\n<x-page>\n  <x-card></x-card>\n</x-page>\n";
  await openFolder(page, { 'x-page.zb': pageFile, 'x-card.zb': card });
  await removeOutside(page, 'x-card.zb');
  // The next preview (here, after picking the variants switch) lists the folder again.
  await page.locator('#variants [role=switch]').click();
  await expect(page.locator('#problems')).toContainText('x-card.zb');
  await expect(page.locator('#files')).not.toContainText('x-card.zb');
  await removeOutside(page, 'x-page.zb');
  await page.locator('#variants [role=switch]').click();
  await expect(page.locator('#status')).toContainText('/x-page.zb is no longer in the folder');
  await expect(page.locator('#preview')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a .zb file that isn\'t UTF-8 doesn\'t stop the folder opening, and opening it says why', async ({ page }) => {
  const errors = await openBuilder(page);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
    const project = await root.getDirectoryHandle('project', { create: true });
    const write = async (name, data) => { const w = await (await project.getFileHandle(name, { create: true })).createWritable(); await w.write(data); await w.close(); };
    // Latin-1 "café": 0xE9 alone isn't UTF-8.
    await write('a-latin.zb', new Uint8Array([...new TextEncoder().encode('<a-latin label="caf'), 0xe9, ...new TextEncoder().encode('">\n  <p>{label}</p>\n</a-latin>\n')]));
    await write('b-good.zb', '<b-good>\n  <p>fine</p>\n</b-good>\n');
    await window.zubraBuilder.openDirectory(project);
  });
  await previewReady(page);
  expect((await builderState(page)).entry).toBe('/b-good.zb');
  await page.locator('#files').getByText('a-latin.zb').click();
  await expect(page.locator('#status')).toContainText("Can't open /a-latin.zb: it isn't UTF-8 text");
  expect((await builderState(page)).entry).toBe('/b-good.zb');
  await expect(page.locator('#preview')).toHaveAttribute('title', 'Preview of /b-good.zb');
  expect(errors).toEqual([]);
});
