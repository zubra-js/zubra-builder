// The rest of the roadmap's component mode: "see every variant", and "copy the usage snippet or
// `shadcn add` command".
import { expect, test } from '@playwright/test';
import { builderState, openBuilder, openComponent, openFolder, previewReady } from './helpers.js';

/** What the preview shows as variants: each one's prop, value, whether it is defined, and the value it has. */
const shownVariants = (page) => page.frameLocator('#preview').locator('body').evaluate(() => [...document.querySelectorAll('[data-zb-variant]')].map((element) => {
  const name = element.closest('section').querySelector('h2').textContent;
  const caption = element.closest('figure').querySelector('figcaption').textContent;
  const value = caption === '(empty)' ? '' : caption;
  return { name, value, defined: element.matches(':defined'), has: element[name] };
}));

test('every Zubra UI component shows every variant', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = await openBuilder(page);
  await page.locator('#variants [role=switch]').click();
  const names = await page.locator('#component select option').evaluateAll((options) => options.map((option) => option.value).filter(Boolean));
  expect(names).toHaveLength(100);
  const failed = [];
  let total = 0;
  let withVariants = 0;
  for (const name of names) {
    try {
      await openComponent(page, name);
    } catch (error) {
      failed.push({ name, error: error.message.split('\n')[0] });
      continue;
    }
    await expect(page.frameLocator('#preview').locator('[data-zb-variants]')).toBeAttached();
    const variants = await shownVariants(page);
    total += variants.length;
    if (variants.length) withVariants++;
    const wrong = variants.filter((variant) => !variant.defined || variant.has !== variant.value);
    const status = await page.locator('#status').textContent();
    if (wrong.length || /error/i.test(status)) failed.push({ name, wrong, status });
  }
  console.log(JSON.stringify({ components: names.length, withVariants, variants: total }));
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);
  expect(withVariants).toBeGreaterThan(0);
});

test('each variant has its value; a click in one selects as in the main instance', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'status-badge');
  await expect(page.frameLocator('#preview').locator('[data-zb-variants]')).toHaveCount(0);
  await page.locator('#variants [role=switch]').click();
  const preview = await previewReady(page);
  await expect(preview.locator('[data-zb-variants]')).toBeAttached();
  const variants = await shownVariants(page);
  const choices = (await page.locator('#props [data-prop=variant] select option').allTextContents()).filter(Boolean);
  expect(variants.filter((variant) => variant.name === 'variant').map((variant) => variant.value === '' ? '(empty)' : variant.value)).toEqual(choices);
  // An edit to the default still lands in the file, and the variants stay on after the reload.
  await page.locator('#props [data-prop=variant] select').selectOption('danger');
  await expect.poll(async () => (await builderState(page)).text).toContain('variant="danger"');
  await expect((await previewReady(page)).locator('[data-zb-variants]')).toBeAttached();
  // A click inside the last variant selects what it would select in the main instance: the
  // element of the component's template that was clicked, at its line in the file.
  const inner = page.frameLocator('#preview').locator('[data-zb-variant]').last().locator('[data-zb-at^="0:"]').first();
  const at = Number((await inner.getAttribute('data-zb-at')).split(':')[1]);
  const text = (await builderState(page)).text;
  await inner.click();
  await expect(page.locator('#where')).toHaveAttribute('data-line', String(text.slice(0, at).split('\n').length));
  await expect(page.locator('#selected')).not.toHaveText('<status-badge>');
});

test('a component with no fixed-value props says it has no variants', async ({ page }) => {
  await openBuilder(page);
  await page.locator('#variants [role=switch]').click();
  await openFolder(page, { 'x-plain.zb': '<x-plain label="hi">\n  <p>{label}</p>\n</x-plain>\n' });
  await expect(page.frameLocator('#preview').locator('[data-zb-variants]')).toContainText('has no variants');
});

test('use it: a Zubra UI component gives its shadcn command and a snippet; a folder\'s file, a snippet', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'toggle-switch');
  await expect(page.locator('#install')).toHaveText('npx shadcn add https://zubra-js.github.io/zubra-ui/r/src/toggle-switch.json');
  await expect(page.locator('#snippet')).toHaveText("<script>\n  import './components/toggle-switch.zb'\n</script>\n<toggle-switch></toggle-switch>\n");
  await expect(page.locator('#usage copy-button')).toHaveCount(2);
  await openFolder(page, { 'parts/x-badge.zb': '<x-badge label="hi">\n  <b>{label}</b>\n</x-badge>\n' });
  await expect(page.locator('#snippet')).toHaveText("<script>\n  import './parts/x-badge.zb'\n</script>\n<x-badge></x-badge>\n");
  await expect(page.locator('#install')).toHaveCount(0);
});
