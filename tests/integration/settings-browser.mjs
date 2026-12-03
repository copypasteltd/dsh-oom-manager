import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { discoverRuntime, discoverNode, startIsolatedHost, request, rpc, pluginRoot } from '../../scripts/integration-host.mjs';

const runtime = discoverRuntime();
if (!runtime) throw new Error('Real settings browser check requires unpacked DSH runtime');
const node = discoverNode(runtime);
const host = await startIsolatedHost(runtime, node, { settingsUi: true });
const output = path.join(pluginRoot, 'tests', 'integration', 'screenshots');
fs.mkdirSync(output, { recursive: true });
const candidates = [process.env.DSH_CHROME_EXECUTABLE, process.env.CHROME_PATH, process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'), 'C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean);
const executablePath = candidates.find(candidate => fs.existsSync(candidate));
let browser;
let context;
let page;
let success = false;
const errors = [];
const warnings = [];
const traffic = [];
const rpcResults = [];
const origin = new URL(host.ready.url).origin;
try {
  if (!executablePath) throw new Error('Chromium executable absent; set DSH_CHROME_EXECUTABLE');
  browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-background-networking', '--no-first-run', '--disable-extensions'] });
  context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, locale: 'en-US' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { traffic.push({ allowed: false, origin: url.origin }); return route.abort('blockedbyclient'); }
    return route.continue();
  });
  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (['warning', 'error'].includes(message.type())) warnings.push(message.text().slice(0, 1600)); });
  page.on('response', async response => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith('/dsh-oom-manager/')) return;
    let result;
    try { result = (await response.json()).result; } catch { /* HTTP-level refusal. */ }
    rpcResults.push({ method: url.pathname.slice('/dsh-oom-manager/'.length), http: response.status(), ok: result?.ok ?? false, error: result?.error?.code ?? null });
  });
  await page.goto(host.ready.url, { waitUntil: 'domcontentloaded' });
  await page.locator('.dsh-oom-panel').waitFor({ state: 'visible', timeout: 25000 });
  await page.getByText(node.nodeVersion, { exact: true }).first().waitFor({ state: 'visible', timeout: 15000 });
  const text = await page.locator('body').innerText();
  assert.match(text, /Isolated DSH test profile/);
  assert(text.includes(String(host.child.pid)), 'UI must show actual Host PID');
  assert(text.includes('24.21.0') || text.includes(node.nodeVersion), 'UI must show actual Host Node version');
  assert.match(text, /E_BRIDGE_UNAVAILABLE/);
  assert.equal(errors.length, 0, errors.join('; '));
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.getByText('Standalone Node', { exact: true }).first().waitFor();
  await page.screenshot({ path: path.join(output, 'real-dsh-settings-en.png'), fullPage: true });
  const boot = await page.evaluate(() => ({ plugins: window.__DSH_BOOT__?.entries?.map(row => row.id) ?? [], moduleLoader: typeof window.__ModuleLoader__?.create === 'function', title: document.title }));
  assert(boot.plugins.includes('dsh-oom-manager'));
  assert(boot.plugins.includes('@deepseek-ai/dsh-client-ui-settings-plugins'));
  assert.equal(boot.moduleLoader, true);
  // The visible panel uses the DSH Connection client and actual authenticated Host.
  const accepted = await request(host.ready.url);
  const cookie = accepted.headers['set-cookie'][0].split(';')[0];
  host.rememberSecret(cookie);
  const observed = await rpc(host, cookie, 'inspect');
  assert.equal(observed.envelope.result.value.host.pid, host.child.pid);
  assert.equal(observed.envelope.result.value.sample.heapSizeLimitBytes, host.probe.heapLimitBytes);
  const chinese = page.getByRole('button', { name: '中文', exact: true });
  const recording = path.join(pluginRoot, 'tests', 'integration', 'recording');
  const framesDirectory = path.join(recording, 'frames');
  fs.mkdirSync(framesDirectory, { recursive: true });
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const frames = [], actions = [];
  let recordingDone = false;
  let recordingError;
  const at = async seconds => { const remaining = seconds * 1000 - (performance.now() - started); if (remaining > 0) await page.waitForTimeout(remaining); };
  const mark = action => actions.push({ elapsedMs: Math.round(performance.now() - started), action });
  const capture = (async () => {
    while (!recordingDone && frames.length < 100) {
      const filename = 'frame-' + String(frames.length).padStart(3, '0') + '.png';
      const elapsedMs = Math.round(performance.now() - started);
      await page.screenshot({ path: path.join(framesDirectory, filename), fullPage: false });
      frames.push({ file: 'frames/' + filename, elapsedMs });
      await new Promise(resolve => setTimeout(resolve, 450));
    }
  })().catch(error => { recordingError = error; });
  try {
    mark('English overview shows actual Host process and heap');
    await at(2);
    await chinese.click();
    mark('Switch panel locale EN to Chinese');
    await page.screenshot({ path: path.join(output, 'real-dsh-settings-zh.png'), fullPage: true });
    await at(4);
    const interval = page.getByLabel('采样间隔 · 秒', { exact: true });
    await interval.scrollIntoViewIfNeeded();
    await interval.fill('15');
    mark('Change monitoring interval from 10 to 15 seconds');
    await at(5.5);
    const monitoringResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/dsh-oom-manager/updateMonitoringConfig');
    await page.getByRole('button', { name: '保存监测设置', exact: true }).click();
    const monitorResult = (await (await monitoringResponse).json()).result;
    assert.equal(monitorResult.ok, true);
    assert.equal(monitorResult.value.sampleIntervalMs, 15000);
    mark('Real Host confirms monitoring revision ' + monitorResult.value.revision);
    await at(8);
    const oldSpace = page.getByLabel('老生代目标', { exact: true });
    await oldSpace.scrollIntoViewIfNeeded();
    await oldSpace.selectOption('16384');
    mark('Choose 16 GiB old-space for saved draft only');
    await at(9.5);
    const draftResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/dsh-oom-manager/saveDraft');
    await page.getByRole('button', { name: '保存草稿', exact: true }).click();
    const draftResult = (await (await draftResponse).json()).result;
    assert.equal(draftResult.ok, true);
    assert.equal(draftResult.value.target.oldSpace.limitMiB, 16384);
    mark('Real Host confirms draft revision ' + draftResult.value.revision + '; no apply');
    await at(12);
    await page.getByRole('button', { name: '刷新读数', exact: true }).scrollIntoViewIfNeeded();
    const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === '/dsh-oom-manager/inspect');
    await page.getByRole('button', { name: '刷新读数', exact: true }).click();
    const refreshedReport = (await (await refreshed).json()).result;
    assert.equal(refreshedReport.ok, true);
    assert.equal(refreshedReport.value.host.pid, host.child.pid);
    assert.equal(refreshedReport.value.sample.heapSizeLimitBytes, host.probe.heapLimitBytes);
    assert.equal(refreshedReport.value.requestedOldSpaceMiB, host.oldSpaceMiB);
    mark('Refresh confirms actual Host and heap unchanged after saving draft');
    await at(15);
  } finally { recordingDone = true; await capture; }
  if (recordingError) throw recordingError;
  assert.equal(errors.length, 0, errors.join('; '));
  assert.equal(traffic.length, 0);
  assert(!rpcResults.some(row => ['apply', 'plan'].includes(row.method)), 'Recording must never call bridge apply or plan');
  const recordingEvidence = { schemaVersion: 1, startedAt, durationMs: Math.round(performance.now() - started), frameTiming: 'actual monotonic capture starts; no generated or simulated images', fpsTarget: 2, hostPid: host.child.pid, node: node.nodeVersion, heapLimitBytes: host.probe.heapLimitBytes, actions, frames, rpc: rpcResults, scope: 'real isolated DSH settings modules and plugin RPC; synthetic root chrome and absent Session adapter', noApply: true, externalBrowserRequests: traffic, pageErrors: errors };
  fs.writeFileSync(path.join(recording, 'manifest.json'), JSON.stringify(recordingEvidence, null, 2));
  fs.writeFileSync(path.join(output, '..', 'settings-evidence.public.json'), JSON.stringify({ ...recordingEvidence, frames: undefined, officialModules: boot.plugins }, null, 2));
  const concat = ['ffconcat version 1.0', ...frames.flatMap((frame, index) => ["file '" + frame.file + "'", 'duration ' + ((frames[index + 1]?.elapsedMs ?? recordingEvidence.durationMs) - frame.elapsedMs) / 1000]), "file '" + frames.at(-1).file + "'", ''].join('\n');
  fs.writeFileSync(path.join(recording, 'frames.ffconcat'), concat);
  success = true;
  console.log(JSON.stringify({ event: 'real-settings-browser', outcome: 'passed', hostPid: host.child.pid, node: node.nodeVersion, heapLimitBytes: host.probe.heapLimitBytes, officialModules: boot.plugins, rpc: rpcResults, externalBrowserRequests: traffic, pageErrors: errors, screenshots: ['tests/integration/screenshots/real-dsh-settings-en.png', ...(await chinese.count() ? ['tests/integration/screenshots/real-dsh-settings-zh.png'] : [])], scope: 'official DSH frontend + ModuleLoader + renderer + settings Plugins section + actual plugin; synthetic root chrome, isolated profile' }));
} catch (error) {
  if (page) {
    console.log(JSON.stringify({ event: 'real-settings-browser-failure', error: error.message, body: (await page.locator('body').innerText().catch(() => '')).slice(0, 5500), pageErrors: errors, console: warnings, rpc: rpcResults }));
    await page.screenshot({ path: path.join(output, 'real-dsh-settings-failure.png'), fullPage: true }).catch(() => {});
  }
  throw error;
} finally {
  await page?.close().catch(() => {});
  await context?.close().catch(() => {});
  await browser?.close().catch(() => {});
  const shutdown = await host.stop();
  fs.rmSync(host.scratch, { recursive: true, force: true });
  console.log(JSON.stringify({ event: 'settings-browser-cleanup', success, browserClosed: !browser?.isConnected(), code: shutdown.code, forced: shutdown.forced, shutdownComplete: shutdown.shutdownComplete, network: shutdown.network }));
  assert.equal(shutdown.code, 0);
  assert.equal(shutdown.forced, false);
  assert.equal(shutdown.shutdownComplete, true);
}
