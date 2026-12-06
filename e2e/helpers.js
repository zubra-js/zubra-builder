import { expect } from '@playwright/test';

/** Load the Builder and wait for its compiler. */
export async function openBuilder(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('html[data-ready]')).toBeAttached();
  return errors;
}

/** Open a Zubra UI component from the picker, as a user does, and wait for its preview. */
export async function openComponent(page, name) {
  await page.locator('#component select').selectOption(name);
  await expect(page.locator('#title')).toHaveText(`Zubra UI · ${name}`);
  await previewReady(page);
}

/** Wait for a preview iframe whose bridge has said it is ready. */
export async function previewReady(page) {
  await expect(page.locator('#preview[data-ready]')).toBeAttached();
  return page.frameLocator('#preview');
}

/** The Builder's view of the open file. */
export const builderState = (page) => page.evaluate(() => window.zubraBuilder.state());

/** The 1-based line of the first occurrence of `needle` in `text`. */
export const lineOf = (text, needle) => text.slice(0, text.indexOf(needle)).split('\n').length;

/** Lines that differ, as [before, after] pairs, for texts with the same number of lines. */
export function changedLines(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  if (a.length !== b.length) return null;
  return a.flatMap((line, i) => (line === b[i] ? [] : [[line, b[i]]]));
}
