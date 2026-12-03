import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { discoverRuntime, discoverNode, startIsolatedHost, request, rpc, pluginRoot } from '../../scripts/integration-host.mjs';

// Runtime absence is the sole skip condition. A bad configured/present runtime fails.
test('real DSH Host loads the plugin in a disposable profile', { timeout: 60000 }, async t => {
  const runtime = discoverRuntime();
  if (!runtime) { t.skip('Unpacked DSH runtime absent; set DSH_RUNTIME_ROOT (and DSH_NODE_EXECUTABLE for bundled Node 24). No mock substituted.'); return; }
  const node = discoverNode(runtime);
  const host = await startIsolatedHost(runtime, node);
  const evidence = { schemaVersion: 1, generatedAt: new Date().toISOString(), runtimeVersion: JSON.parse(fs.readFileSync(path.join(runtime.runtimeRoot, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'package.json'), 'utf8')).version, node: node.nodeVersion, testPid: process.pid, hostPid: host.child.pid, oldSpaceMiB: host.oldSpaceMiB, http: {}, rpc: {}, coverage: 'real DSH Host RPC and authentication; isolated static fixture, not browser settings UI', notTested: ['production profile or credentials', 'model/network providers', 'runtime download or acquisition', 'bridge apply, native confirmation, restart or rollback', 'browser settings in this RPC-only run'] };
  let shutdown;
  let cookie;
  const owner = async (method, payload = {}) => {
    const response = await rpc(host, cookie, method, payload);
    assert.equal(response.status, 200, method + ' HTTP status');
    assert.equal(response.envelope?.type, 'server-response', method + ' response envelope');
    assert.equal(response.envelope.rpcId, response.rpcId, method + ' correlation');
    return response.envelope.result;
  };
  const value = async (method, payload = {}) => {
    const result = await owner(method, payload);
    assert.equal(result.ok, true, method + ': ' + JSON.stringify(result.error));
    return result.value;
  };
  try {
    await t.test('synthetic profile resolves real plugin and restricts its process', () => {
      const manifest = JSON.parse(fs.readFileSync(path.join(host.profile, 'package.json'), 'utf8'));
      assert.deepEqual(manifest.dsh.profile.bundles, []);
      const pluginManifest = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'package.json'), 'utf8'));
      assert.equal(pluginManifest.dsh.bundle.patch, './cordis.patch.yml');
      assert.match(fs.readFileSync(path.join(pluginRoot, pluginManifest.dsh.bundle.patch), 'utf8'), /name: dsh-oom-manager/);
      assert.equal(fs.realpathSync(host.link), fs.realpathSync(pluginRoot));
      assert.equal(fs.realpathSync(host.pluginEntry), fs.realpathSync(path.join(pluginRoot, 'src', 'host', 'index.mjs')));
      assert.notEqual(host.child.pid, process.pid);
      assert.equal(host.probe.pid, host.child.pid);
      assert.equal(host.probe.nodeVersion, node.nodeVersion);
      assert.equal(host.probe.permission.enabled, true);
      assert.equal(host.probe.permission.canWriteScratch, true);
      assert.equal(host.probe.permission.canWritePlugin, false);
      assert.equal(host.probe.permission.canSpawn, false);
      assert.equal(host.probe.permission.canStartWorker, false);
      assert.deepEqual(Object.values(host.probe.selfTests), [true, true, true]);
      for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'DSH_HOME', 'TEMP', 'TMP']) assert(path.resolve(host.env[key]).startsWith(host.scratch + path.sep));
      assert(!('NODE_OPTIONS' in host.env));
      assert(!('DSH_OOM_BRIDGE_PROTOCOL' in host.env), 'No synthetic or production bridge is connected');
      assert(!Object.keys(host.env).some(key => /API_KEY|ACCESS_TOKEN|SECRET|PASSWORD/i.test(key)));
      assert(fs.readFileSync(host.credentials, 'utf8').startsWith('version: 1\nrefs: {}\n'), 'credential file began empty and contains only test-created grants');
      evidence.probe = { pid: host.probe.pid, nodeVersion: host.probe.nodeVersion, heapLimitBytes: host.probe.heapLimitBytes, flags: ['--permission', '--allow-addons', '--allow-fs-read=<runtime>', '--allow-fs-read=<plugin>', '--allow-fs-read=<scratch>', '--allow-fs-write=<scratch>', '--max-old-space-size=' + host.oldSpaceMiB, '--expose-internals', '--require=<test-loopback-guard>'], permission: host.probe.permission, guardSelfTests: host.probe.selfTests };
    });
    await t.test('root token exchanges for cookie with 303 then authenticated 200', async () => {
      const clean = new URL('/', host.ready.url);
      const missing = await request(clean);
      const invalid = await request(new URL('/?token=invalid-test-token', clean));
      const accepted = await request(host.ready.url);
      assert.equal(missing.status, 401);
      assert.equal(invalid.status, 401);
      assert.equal(accepted.status, 303);
      assert.equal(new URL(accepted.headers.location, clean).href, clean.href);
      const setCookie = accepted.headers['set-cookie']?.[0];
      assert(setCookie, 'real DSH auth must mint a cookie');
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /SameSite=Strict/i);
      cookie = setCookie.split(';')[0];
      host.rememberSecret(cookie);
      host.rememberSecret(cookie.slice(cookie.indexOf('=') + 1));
      const authenticated = await request(clean, { headers: { cookie } });
      const tampered = await request(clean, { headers: { cookie: cookie + 'invalid' } });
      assert.equal(authenticated.status, 200);
      assert.match(authenticated.text, /Isolated static fixture/);
      assert.equal(tampered.status, 401);
      Object.assign(evidence.http, { missingRoot: missing.status, invalidToken: invalid.status, tokenExchange: accepted.status, redirect: accepted.headers.location, authenticatedRoot: authenticated.status, tamperedCookie: tampered.status });
    });
    await t.test('real Connection rejects missing cookie and forged origin at plugin route', async () => {
      const missing = await rpc(host, null, 'inspect');
      const forged = await rpc(host, cookie, 'inspect', {}, { headers: { origin: 'https://integration-forged.invalid' } });
      const crossSite = await rpc(host, cookie, 'inspect', {}, { headers: { 'sec-fetch-site': 'cross-site' } });
      assert.equal(missing.status, 401);
      assert.equal(forged.status, 403);
      assert.equal(crossSite.status, 403);
      Object.assign(evidence.http, { missingRpcCookie: missing.status, forgedRpcOrigin: forged.status, crossSiteRpc: crossSite.status });
    });
    let inspection;
    await t.test('plugin samples the actual Host PID and V8 heap limit', async () => {
      inspection = await value('inspect');
      assert.equal(inspection.host.pid, host.child.pid);
      assert.notEqual(inspection.host.pid, process.pid);
      assert.equal(inspection.host.nodeVersion, node.nodeVersion);
      assert.equal(inspection.host.engine, 'node');
      assert.equal(inspection.host.isMainThread, true);
      assert.equal(inspection.host.threadId, 0);
      assert.equal(inspection.sample.validity, 'valid');
      assert.equal(inspection.sample.heapSizeLimitBytes, host.probe.heapLimitBytes);
      assert.equal(inspection.launch.observedHeapLimitBytes, host.probe.heapLimitBytes);
      assert.equal(inspection.requestedOldSpaceMiB, host.oldSpaceMiB);
      assert(host.probe.heapLimitBytes >= host.oldSpaceMiB * 1024 * 1024);
      // V8 young-generation overhead varies by runtime; total heap is not old-space.
      assert(Number.isSafeInteger(host.probe.heapLimitBytes));
      assert.equal(inspection.sample.provenance.scope, 'host-main-isolate');
      assert.equal(inspection.coverage.complete, false);
      const history = await value('history', { historyScopeKey: inspection.historyScopeKey, limit: 10 });
      assert.equal(history.scopeKey, inspection.historyScopeKey);
      assert(history.samples.length > 0);
      assert.equal(history.samples[0].heapSizeLimitBytes, inspection.sample.heapSizeLimitBytes);
      evidence.rpc.inspect = { pid: inspection.host.pid, node: inspection.host.nodeVersion, engine: inspection.host.engine, requestedOldSpaceMiB: inspection.requestedOldSpaceMiB, heapLimitBytes: inspection.sample.heapSizeLimitBytes, startupProbeHeapLimitBytes: host.probe.heapLimitBytes, historySamples: history.samples.length };
    });
    await t.test('authenticated local owner saves monitoring with revision conflicts', async () => {
      const initial = await value('getMonitoringConfig');
      const config = { ...initial, enabled: false, sampleIntervalMs: 15000, warningPercent: 72, criticalPercent: 87 };
      const saved = await value('updateMonitoringConfig', { config, expectedRevision: initial.revision });
      assert.equal(saved.revision, initial.revision + 1);
      assert.equal(saved.enabled, false);
      assert.equal(saved.warningPercent, 72);
      assert.deepEqual(await value('getMonitoringConfig'), saved);
      const stale = await owner('updateMonitoringConfig', { config, expectedRevision: initial.revision });
      assert.equal(stale.ok, false);
      assert.equal(stale.error.code, 'E_CONFIG_CONFLICT');
      const invalid = await owner('updateMonitoringConfig', { config: { ...saved, warningPercent: 90, criticalPercent: 80 }, expectedRevision: saved.revision });
      assert.equal(invalid.ok, false);
      assert.equal(invalid.error.code, 'E_INPUT');
      assert.deepEqual(await value('getMonitoringConfig'), saved);
      const persisted = JSON.parse(fs.readFileSync(path.join(host.stateDirectory, 'monitoring.json'), 'utf8'));
      assert.equal(persisted.revision, saved.revision);
      evidence.rpc.monitoring = { revision: saved.revision, enabled: saved.enabled, staleRevisionError: stale.error.code, invalidThresholdError: invalid.error.code, persistedInScratch: true };
    });
    await t.test('owner saves a launch draft while bridge plan/apply fail closed', async () => {
      const draft = await value('getDraft');
      const target = { runtime: { mode: 'preserve' }, oldSpace: { mode: 'explicit', limitMiB: 4096 } };
      const saved = await value('saveDraft', { target, expectedRevision: draft.revision });
      assert.equal(saved.revision, draft.revision + 1);
      assert.deepEqual(saved.target, target);
      assert.deepEqual(await value('getDraft'), saved);
      const stale = await owner('saveDraft', { target, expectedRevision: draft.revision });
      assert.equal(stale.ok, false);
      assert.equal(stale.error.code, 'E_CONFIG_CONFLICT');
      const capabilities = await value('capabilities');
      for (const key of ['canPlan', 'canAcquireRuntime', 'canApplyLaunchConfig', 'canSwitchRuntime', 'canRestartSafely', 'canRollbackOwnedChange']) assert.equal(capabilities[key], false, key);
      const plan = await owner('plan', { draftRevision: saved.revision, observationFingerprint: inspection.observationFingerprint });
      const apply = await owner('apply', { planId: 'not-issued', planDigest: '0'.repeat(64), requestId: 'integration-unavailable' });
      assert.equal(plan.ok, false);
      assert.equal(plan.error.code, 'E_BRIDGE_UNAVAILABLE');
      assert.equal(apply.ok, false);
      assert.equal(apply.error.code, 'E_BRIDGE_UNAVAILABLE');
      const after = await value('inspect');
      assert.equal(after.host.pid, inspection.host.pid);
      assert.equal(after.sample.heapSizeLimitBytes, inspection.sample.heapSizeLimitBytes);
      assert.equal(after.requestedOldSpaceMiB, host.oldSpaceMiB);
      assert.deepEqual(fs.readdirSync(host.primary), []);
      assert.deepEqual(fs.readdirSync(host.stateDirectory).sort(), ['draft.json', 'monitoring.json']);
      evidence.rpc.draft = { revision: saved.revision, target, staleRevisionError: stale.error.code, planError: plan.error.code, applyError: apply.error.code, processAndHeapUnchanged: true, launchFilesWritten: false };
    });
    await t.test('real RPC rejects unknown methods and returns bounded diagnostics', async () => {
      const unknown = await rpc(host, cookie, 'integrationUnknownMethod');
      assert.equal(unknown.status, 404);
      const contentType = await rpc(host, cookie, 'inspect', {}, { contentType: 'text/plain' });
      assert.equal(contentType.status, 415);
      const mismatch = await rpc(host, cookie, 'inspect', {}, { bodyMethod: 'saveDraft' });
      assert.equal(mismatch.envelope.result.ok, false);
      assert.equal(mismatch.envelope.result.error.code, 'E_INPUT');
      const oversized = await rpc(host, cookie, 'inspect', { padding: 'x'.repeat(17000) });
      assert.equal(oversized.status, 413);
      const crashes = await value('crashes', { limit: 1 });
      assert.deepEqual(crashes.reports, []);
      const exported = await value('exportPreview');
      const diagnostic = JSON.parse(exported.text);
      assert.equal(diagnostic.host.pid, host.child.pid);
      assert.equal(diagnostic.sample.heapSizeLimitBytes, host.probe.heapLimitBytes);
      assert(Buffer.byteLength(exported.text) <= 1048576);
      assert(!exported.text.includes(host.scratch));
      evidence.rpc.diagnostics = { unknownMethodStatus: unknown.status, contentTypeStatus: contentType.status, oversizedStatus: oversized.status, mismatchError: mismatch.envelope.result.error.code, crashReports: crashes.reports.length, exportBytes: Buffer.byteLength(exported.text) };
    });
  } finally {
    shutdown = await host.stop();
    fs.rmSync(host.scratch, { recursive: true, force: true });
    evidence.shutdown = { code: shutdown.code, signal: shutdown.signal, forced: shutdown.forced, shutdownComplete: shutdown.shutdownComplete, events: shutdown.events, network: shutdown.network, stderrWarningKinds: shutdown.stderr.includes('[PERM0001]') ? ['Node permission --allow-addons warning'] : [] };
    evidence.outcome = ['inspect', 'monitoring', 'draft', 'diagnostics'].every(key => evidence.rpc[key]) && shutdown.code === 0 && shutdown.shutdownComplete && !shutdown.forced ? 'passed' : 'failed';
    const redacted = host.redactJson(evidence);
    t.diagnostic('DSH_HOST_EVIDENCE ' + JSON.stringify(redacted));
    if (process.env.DSH_INTEGRATION_EVIDENCE) {
      const destination = path.resolve(process.env.DSH_INTEGRATION_EVIDENCE);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, JSON.stringify(redacted, null, 2), { flag: 'wx' });
    }
  }
  await t.test('Host shuts down completely without forced termination or external traffic', () => {
    assert.equal(shutdown.code, 0);
    assert.equal(shutdown.signal, null);
    assert.equal(shutdown.forced, false);
    assert.equal(shutdown.shutdownComplete, true);
    assert(Array.isArray(shutdown.network));
    assert.equal(shutdown.network.filter(row => !row.selfTest && !row.allowed).length, 0);
    assert.equal(shutdown.network.filter(row => !row.selfTest && row.action === 'connection').length, 0);
    assert(shutdown.network.some(row => row.action === 'listener' && row.host === '127.0.0.1'));
    assert(!shutdown.events.includes('fatal'));
    assert(!shutdown.stderr.includes('ERR_ACCESS_DENIED'));
  });
});
