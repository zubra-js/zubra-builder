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

/**
 * Write `files` into a fresh folder of the private file system and open it in the Builder. Waits
 * for the preview unless `{ preview: false }` (a file that doesn't compile has none).
 */
export async function openFolder(page, files, { preview = true } = {}) {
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
  return preview ? previewReady(page) : page.frameLocator('#preview');
}

/** A file's text as stored in the private file system. */
export const stored = (page, path) => page.evaluate(async (path) => {
  let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
  const parts = path.split('/');
  for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
  // While the Builder's write is open the file can't be read: try again shortly.
  for (let tries = 0; ; tries++) {
    try {
      return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await (await (await dir.getFileHandle(parts.at(-1))).getFile()).arrayBuffer());
    } catch (error) {
      if (!['NotReadableError', 'NotFoundError'].includes(error.name) || tries > 40) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
}, path);

/** Change a file in the private file system behind the Builder's back, as another editor would. */
export const writeOutside = (page, path, text) => page.evaluate(async ({ path, text }) => {
  let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
  const parts = path.split('/');
  for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
  const writable = await (await dir.getFileHandle(parts.at(-1))).createWritable();
  await writable.write(text);
  await writable.close();
}, { path, text });
