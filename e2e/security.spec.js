// The preview runs project code: what it can and can't reach (plan/decisions/0001, decision 5).
// Each probe runs inside the preview's own frame, as a component's script would.
import { expect, test } from '@playwright/test';
import { openBuilder, openComponent, previewReady } from './helpers.js';

const previewFrame = (page) => page.frames().find((frame) => frame !== page.mainFrame() && frame.url() === 'about:srcdoc');

test('the preview can\'t read the Builder, its files or its window', async ({ page, baseURL }) => {
  await openBuilder(page);
  await openComponent(page, 'status-badge');
  const frame = previewFrame(page);
  const results = await frame.evaluate(async (origin) => {
    const attempt = async (probe) => {
      try {
        await probe();
        return 'reached';
      } catch (error) {
        return 'blocked';
      }
    };
    return {
      origin: self.origin,
      fetchSource: await attempt(() => fetch(`${origin}/src/app/main.js`)),
      importSource: await attempt(() => import(`${origin}/src/app/main.js`)),
      importFs: await attempt(() => import(`${origin}/@fs/${location.pathname}`)),
      importTraversal: await attempt(() => import(`${origin}/__preview/vendor/%2e%2e/%2e%2e/package.json`)),
      fetchElsewhere: await attempt(() => fetch('https://example.com/')),
      parentDocument: await attempt(async () => parent.document.title),
      parentBuilder: await attempt(async () => { if (!parent.zubraBuilder) throw new Error('none'); }),
      storage: await attempt(async () => localStorage.length),
      runtime: await attempt(() => import(`${origin}/__preview/runtime/index.js`)),
    };
  }, baseURL);
  expect(results).toEqual({
    origin: 'null',
    fetchSource: 'blocked',
    importSource: 'blocked',
    importFs: 'blocked',
    importTraversal: 'blocked',
    fetchElsewhere: 'blocked',
    parentDocument: 'blocked',
    parentBuilder: 'blocked',
    storage: 'blocked',
    runtime: 'reached', // the one thing it may load: the runtime, from /__preview/
  });
});

test('a forged selection names nothing the Builder doesn\'t have', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'status-badge');
  await expect(page.locator('#selected')).toHaveText('<status-badge>');
  const frame = previewFrame(page);
  // Not on the preview's channel, then on it but pointing at no element: both ignored.
  await frame.evaluate(() => {
    parent.postMessage({ zb: 'select', chain: ['0:1'], channel: 'guess' }, '*');
    const channel = document.querySelector('script:not([type])').textContent.match(/"channel":"([^"]+)"/)[1];
    parent.postMessage({ zb: 'select', chain: ['0:999999', 'x', { toString: null }], channel }, '*');
  });
  await page.waitForTimeout(300);
  await expect(page.locator('#selected')).toHaveText('<status-badge>');
});

test('a preview that navigates away is no longer listened to', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'status-badge');
  await previewFrame(page).evaluate(() => { location.href = 'about:blank'; });
  await expect(page.locator('#status')).toContainText('stopped listening');
  await expect(page.locator('#preview[data-ready]')).toHaveCount(0);
});

test('selection is shown inside a shadow-DOM component', async ({ page }) => {
  await openBuilder(page);
  await openComponent(page, 'flip-card');
  const preview = await previewReady(page);
  await preview.locator('flip-card [data-zb-at]').first().click({ force: true });
  await expect(page.locator('#selected')).not.toHaveText('<flip-card>');
  const shown = await previewFrame(page).evaluate(() => ({
    marked: document.querySelector('flip-card').shadowRoot.querySelectorAll('[data-zb-selected]').length,
    box: document.querySelector('[data-zb-box]')?.getBoundingClientRect().width ?? 0,
  }));
  expect(shown.marked).toBe(1);
  expect(shown.box).toBeGreaterThan(0);
});
