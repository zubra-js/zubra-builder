// The Map (plan/decisions/0003-system-mode.md) and the Workbench (plan/decisions/0004-workbench.md),
// in the browser: read an app's pages, design one and come back; write a component's code, see it
// run and see what the compiler makes of it, save it, undo, and make a new component.
import { expect, test } from '@playwright/test';
import { builderState, openBuilder, openFolder, stored } from './helpers.js';

const APP = {
  'src/app.zb': "<script>\n  'use layout /'\n</script>\n<app-shell>\n  <zb-slot></zb-slot>\n</app-shell>\n",
  'src/home/ui/home-page.zb': "<script>\n  'use route /'\n  export async function load() { return { title: 'Welcome' } }\n  let count = 0\n</script>\n<home-page title=\"\">\n  <h1>{title}</h1>\n  <button onclick={() => count++}>Clicked {count}</button>\n</home-page>\n",
  'src/orders/ui/order-page.zb': "<script>\n  'use route /orders/:id'\n  export async function load({ context, params }) { const stop = context.guard(); if (stop) return stop; return { title: `Order ${params.id}` } }\n</script>\n<order-page title=\"\">\n  <h1>{title}</h1>\n</order-page>\n",
  'src/shop/ui/shop-layout.zb': "<script>\n  'use layout /shop root'\n</script>\n<shop-frame>\n  <zb-slot></zb-slot>\n</shop-frame>\n",
  'src/shop/ui/shop-page.zb': "<script>\n  'use route /shop'\n</script>\n<shop-page>\n  <h1>Shop</h1>\n</shop-page>\n",
};

test('the Map: the app\'s pages by frame, in plain words; Design this page, and back', async ({ page }) => {
  const errors = await openBuilder(page);
  await openFolder(page, APP);
  await page.locator('#view-map button').click();
  await expect(page.locator('#map-heading')).toContainText('A site');
  await expect(page.locator('[data-lane="people-see"]')).toContainText('3 pages in 2 frames');
  const order = page.locator('[data-page="/src/orders/ui/order-page.zb"]');
  await expect(order).toContainText('/orders/[an order]');
  await expect(order).toContainText('Signed-in people');
  await expect(page.locator('[data-frame="/src/shop/ui/shop-layout.zb"]')).toContainText('its own frame');
  await order.click();
  await expect(page.locator('#map-about')).toContainText('People reach it at /orders/[an order].');
  await page.locator('#design-page button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/src/orders/ui/order-page.zb');
  expect((await builderState(page)).view).toBe('design');
  await page.locator('#back-to-map button').click();
  await expect(page.locator('[data-page="/src/orders/ui/order-page.zb"][aria-pressed="true"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('the Workbench: write code, see it run before saving, read its outputs, save, undo, explain', async ({ page }) => {
  const errors = await openBuilder(page);
  await openFolder(page, APP);
  await page.locator('#files').getByText('home-page.zb').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/src/home/ui/home-page.zb');
  await page.locator('#view-code button').click();
  await expect(page.locator('#code-host .cm-editor')).toBeVisible();
  await expect(page.locator('#explain [data-note="page"]')).toContainText('A page at /');
  await expect(page.locator('#explain [data-note="state"]')).toContainText('State count');
  // Type a paragraph after the heading (the editor closes the tag itself).
  await page.locator('#code-host .cm-line', { hasText: '<h1>{title}</h1>' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' <p>Typed in the Workbench');
  await expect(page.locator('#code-dirty')).toBeVisible();
  // The preview runs the unsaved code.
  await page.locator('[data-tab="preview"]').click();
  await expect(page.frameLocator('#code-preview-host iframe').locator('home-page p')).toHaveText('Typed in the Workbench');
  // Each output says what it is and shows the code.
  await page.locator('[data-tab="html"]').click();
  await expect(page.locator('#output-about')).toContainText('HTML the server sends');
  await expect(page.locator('#output-host .cm-content')).toContainText('<p>Typed in the Workbench</p>');
  await page.locator('[data-tab="server"]').click();
  await expect(page.locator('#output-host .cm-content')).toContainText('load');
  expect(await stored(page, 'src/home/ui/home-page.zb')).toBe(APP['src/home/ui/home-page.zb']);
  // Save: written, one undo step.
  await page.locator('#code-save button').click();
  await expect.poll(() => stored(page, 'src/home/ui/home-page.zb')).toContain('<p>Typed in the Workbench</p>');
  await expect(page.locator('#code-dirty')).toHaveCount(0);
  await page.locator('#undo').click();
  await expect.poll(() => stored(page, 'src/home/ui/home-page.zb')).toBe(APP['src/home/ui/home-page.zb']);
  await expect(page.locator('#code-host .cm-content')).not.toContainText('Typed in the Workbench');
  // A note in Explain takes the editor to its line.
  await page.locator('[data-tab="explain"]').click();
  await page.locator('#explain [data-note="handler"]').click();
  await expect(page.locator('#code-host .cm-activeLine')).toContainText('onclick');
  // Code that doesn't compile: the problems, in words, with the line.
  await page.locator('#code-host .cm-line', { hasText: '<h1>{title}</h1>' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' {');
  await expect(page.locator('#code-problems')).toBeVisible();
  expect(errors).toEqual([]);
});

test('New: a component made from a few answers is written, compiles, and opens in the editor', async ({ page }) => {
  await openBuilder(page);
  await openFolder(page, APP);
  await page.locator('#files').getByText('home-page.zb').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/src/home/ui/home-page.zb');
  await page.locator('#view-code button').click();
  await page.locator('#code-new button').click();
  await page.locator('#new-name input').fill('order-card');
  await page.locator('#new-props input').fill('title: text, total: number');
  await page.locator('#new-make button').click();
  await expect.poll(async () => (await builderState(page)).entry).toBe('/src/home/ui/order-card.zb');
  await expect(page.locator('#code-host .cm-content')).toContainText('<order-card title="" total={0}>');
  await expect(page.locator('#explain [data-note="prop"]')).toHaveCount(2);
  expect(await stored(page, 'src/home/ui/order-card.zb')).toContain('<order-card title="" total={0}>');
  // One undo step: undo removes it.
  await page.locator('#undo').click();
  await expect.poll(() => page.evaluate(async () => {
    const ui = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('project')).getDirectoryHandle('src')).getDirectoryHandle('home').then((h) => h.getDirectoryHandle('ui'));
    return ui.getFileHandle('order-card.zb').then(() => 'there', () => 'gone');
  })).toBe('gone');
});
