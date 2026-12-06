// B1d: the same pages in each shell this machine has. For each engine:
//
// 1. spikes/shell-parity/: the platform features the preview depends on (probe.js).
// 2. The Builder itself: open a Zubra UI component, wait for the sandboxed preview to say it is
//    ready, click the component in it, and check the Builder selected it with its file and line.
//
// Engines: Playwright's Chromium, Microsoft Edge (installed), Playwright's WebKit (a WebKit
// build, not Apple's WKWebView), and the system WebView2 through spikes/shell-parity/webview2
// (built with `dotnet build -c Release -o .shells/webview2`), driven over CDP.
//
// Run with the dev server up (`npm run dev`): `node scripts/parity.mjs [base URL]`.
// Results: test-results/parity.json, and a table on standard output.
import { chromium, webkit } from '@playwright/test';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = process.argv[2] ?? 'http://localhost:5173';

async function run(page) {
  await page.goto(`${base}/spikes/shell-parity/`);
  await page.waitForSelector('html[data-done]', { timeout: 30_000 });
  const { userAgent, results } = await page.evaluate(() => window.parity);
  const flow = { opened: false, previewReady: false, selected: false, line: null, devtools: false };
  try {
    await page.goto(`${base}/`);
    await page.waitForSelector('html[data-ready]', { timeout: 60_000 });
    await page.evaluate(() => window.zubraBuilder.openLibrary('status-badge'));
    flow.opened = true;
    await page.waitForSelector('#preview[data-ready]', { timeout: 30_000 });
    flow.previewReady = true;
    // The opened file is status-badge.zb, so a click on its badge selects the <span> written in it.
    await page.frameLocator('#preview').locator('status-badge span').click();
    await page.waitForFunction(() => document.querySelector('#selected')?.textContent === '<span>', null, { timeout: 10_000 });
    flow.selected = true;
    flow.line = Number(await page.getAttribute('#where', 'data-line'));
    flow.devtools = (await page.textContent('#where')).includes('DevTools: <status-badge> in /components/status-badge.zb');
  } catch (error) {
    flow.error = error.message.split('\n')[0];
  }
  return { userAgent, results, flow };
}

async function withBrowser(launch) {
  const browser = await launch();
  try {
    return await run(await browser.newPage());
  } finally {
    await browser.close();
  }
}

async function webview2() {
  const exe = join(root, '.shells', 'webview2', 'WebView2Host.exe');
  if (!existsSync(exe)) return { skipped: `not built: dotnet build spikes/shell-parity/webview2 -c Release -o .shells/webview2` };
  const port = 9333;
  const child = spawn(exe, [`${base}/`], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` }, stdio: 'ignore' });
  try {
    let browser;
    for (let tries = 0; tries < 60 && !browser; tries++) {
      try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); } catch { await new Promise((resolve) => setTimeout(resolve, 500)); }
    }
    if (!browser) return { skipped: 'WebView2 did not open its debugging port' };
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? (await context.waitForEvent('page'));
    const result = await run(page);
    await browser.close();
    return result;
  } finally {
    child.kill();
  }
}

const engines = {
  'Chromium (Playwright)': () => withBrowser(() => chromium.launch()),
  'Microsoft Edge': () => withBrowser(() => chromium.launch({ channel: 'msedge' })),
  'WebKit (Playwright build)': () => withBrowser(() => webkit.launch()),
  'WebView2 (system)': webview2,
};

const report = {};
for (const [name, start] of Object.entries(engines)) {
  try {
    report[name] = await start();
  } catch (error) {
    report[name] = { skipped: error.message.split('\n')[0] };
  }
  console.error(`${name}: ${report[name].skipped ?? 'done'}`);
}
mkdirSync(join(root, 'test-results'), { recursive: true });
writeFileSync(join(root, 'test-results', 'parity.json'), `${JSON.stringify(report, null, 2)}\n`);

const names = Object.keys(engines).filter((name) => !report[name].skipped);
const features = Object.keys(report[names[0]]?.results ?? {});
const mark = (value) => (value ? 'yes' : '**no**');
const lines = [`| | ${names.join(' | ')} |`, `|---|${names.map(() => '---').join('|')}|`];
for (const feature of features) lines.push(`| ${feature} | ${names.map((name) => mark(report[name].results[feature])).join(' | ')} |`);
lines.push(`| Builder: preview ready | ${names.map((name) => mark(report[name].flow.previewReady)).join(' | ')} |`);
lines.push(`| Builder: click selects, file and line | ${names.map((name) => (report[name].flow.selected ? `yes (line ${report[name].flow.line})` : '**no**')).join(' | ')} |`);
lines.push(`| Builder: DevTools hook answers | ${names.map((name) => mark(report[name].flow.devtools)).join(' | ')} |`);
console.log(lines.join('\n'));
for (const name of names) console.log(`${name}: ${report[name].userAgent}${report[name].flow.error ? `\n  flow error: ${report[name].flow.error}` : ''}`);
for (const name of Object.keys(engines).filter((n) => report[n].skipped)) console.log(`${name}: skipped, ${report[name].skipped}`);
