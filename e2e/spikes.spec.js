// B1b and B1c in the browser: the wasm compiler, the sandboxed preview, click to source, and one
// edit through the inspector.
import { expect, test } from '@playwright/test';
import { builderState, changedLines, lineOf, openBuilder, openComponent, previewReady } from './helpers.js';

test('B1b: clicking a component host in the preview reports its file and line', async ({ page }) => {
  const errors = await openBuilder(page);
  await openComponent(page, 'signin-block');
  const { text } = await builderState(page);
  const preview = page.frameLocator('#preview');
  // A <toggle-switch> written in signin-block.zb: the Builder's mark gives the tag in this file,
  // the runtime's DevTools hook gives the component's own definition.
  await preview.locator('toggle-switch').click();
  await expect(page.locator('#selected')).toHaveText('<toggle-switch>');
  const line = lineOf(text, '<toggle-switch name="remember"');
  await expect(page.locator('#where')).toHaveAttribute('data-line', String(line));
  await expect(page.locator('#where')).toContainText(`/components/signin-block.zb:${line}:`);
  await expect(page.locator('#where')).toContainText('DevTools: <toggle-switch> in /components/toggle-switch.zb:');
  // Its props come from toggle-switch's manifest; `checked` is an expression here, so read-only.
  await expect(page.locator('#props [data-prop=label] input')).toHaveValue('Keep me signed in');
  await expect(page.locator('#props [data-prop=checked] [role=switch]')).toBeDisabled();
  // The preview marks what is selected.
  await expect(preview.locator('toggle-switch[data-zb-selected]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('B1b: static markup is located too (the Builder\'s marks, not DevTools)', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'signin-block');
  const { text } = await builderState(page);
  await page.frameLocator('#preview').locator('form').click({ position: { x: 4, y: 4 } });
  await expect(page.locator('#selected')).toHaveText('<form>');
  await expect(page.locator('#where')).toHaveAttribute('data-line', String(lineOf(text, '<form method="post"')));
});

test('B1c: one prop edit is a one-line diff, and the preview reloads with it', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'status-badge');
  const before = (await builderState(page)).text;
  const first = await page.locator('#preview').elementHandle();
  await page.locator('#props [data-prop=variant] select').selectOption('danger');
  await expect.poll(async () => (await builderState(page)).canUndo).toBe(true);
  const after = (await builderState(page)).text;
  expect(changedLines(before, after)).toEqual([['<status-badge variant="neutral" dot={false}>', '<status-badge variant="danger" dot={false}>']]);
  // A fresh iframe, rendering the new default.
  const preview = await previewReady(page);
  expect(await first.evaluate((frame) => frame.isConnected)).toBe(false);
  await expect(preview.locator('status-badge span').first()).toHaveClass(/badge-danger/);
  await expect(page.locator('#status')).toHaveText('Wrote /components/status-badge.zb in the in-memory copy (Save as… keeps it): variant, 1 line changed.');
});
