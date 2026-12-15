import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { loadCompatRuntime } from '../../scripts/verify-030.mjs';
import * as plugin from '../../src/host/index.mjs';

// Official service integration, not a Desktop launcher/UI acceptance test.
// Only an absent opt-in skips. A present but wrong/incomplete runtime fails.
test('official rc.2 Cordis, WebServer and Connection enforce OOM Manager contracts', { timeout: 40000 }, async t => {
  if (!process.env.DSH_COMPAT_RUNTIME) { t.skip('Use scripts/verify-030.mjs with a pinned DSH_COMPAT_RUNTIME; no other runtime is substituted.'); return; }
  assert(Number(process.versions.node.split('.')[0]) >= 24, 'Node 24+ file identity support is required');
  const { modules, evidence } = await loadCompatRuntime();
  const { Context } = modules['@deepseek-ai/cordis'];
  const WebServer = modules['@deepseek-ai/dsh-host-webserver'].default;
  const connectionPlugin = modules['@deepseek-ai/dsh-client-connection'];
  const root = new Context();
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(fs.realpathSync(process.env.DSH_COMPAT_SCRATCH || os.tmpdir()), 'services-')));
  const stateDirectory = path.join(scratch, 'state');
  const logDirectory = path.join(scratch, 'logs');
  fs.mkdirSync(logDirectory);
  const originalFlag = process.env.DSH_OOM_BRIDGE_PROTOCOL;
  process.env.DSH_OOM_BRIDGE_PROTOCOL = '1';
  const tokens = new Map();
  let pluginFiber, providerFiber, owner, visitor, revocable, origin, authentications = 0;
  const ready = async fiber => {
    await fiber;
    while (fiber.inertia) await fiber.inertia;
    assert.equal(fiber.state, 2, 'Cordis fiber reached ACTIVE');
    return fiber;
  };
  const unload = async fiber => {
    await fiber.dispose();
    while (fiber.inertia) await fiber.inertia;
    assert.equal(fiber.uid, null, 'Cordis fiber fully disposed');
  };
  const mountPlugin = async () => {
    pluginFiber = root.plugin(plugin, { stateDirectory, logDirectory });
    await ready(pluginFiber);
  };
  const send = (method, { credential = 'owner', headers = {}, payload = {}, bodyMethod = method, baseUrl = origin } = {}) => {
    const rpcId = randomUUID();
    const body = JSON.stringify({ type: 'client-request', rpcId, method: bodyMethod, payload });
    return new Promise((resolve, reject) => {
      const req = http.request(new URL('/dsh-oom-manager/' + method, baseUrl), { method: 'POST', agent: false, timeout: 4000, headers: { origin: baseUrl, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...(credential ? { 'x-compat-auth': credential } : {}), ...headers } }, res => {
        const chunks = []; let bytes = 0;
        res.on('data', chunk => { bytes += chunk.length; if (bytes > 1048576) req.destroy(new Error('oversized response')); else chunks.push(chunk); });
        res.on('error', reject);
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let envelope; try { envelope = JSON.parse(text); } catch {}
          resolve({ status: res.statusCode, headers: res.headers, envelope, rpcId });
        });
      });
      req.on('error', reject); req.on('timeout', () => req.destroy(new Error('loopback request timeout'))); req.end(body);
    });
  };
  const result = async (method, options) => {
    const response = await send(method, options);
    assert.equal(response.status, 200, method + ' HTTP');
    assert.equal(response.envelope?.type, 'server-response', method + ' framing');
    assert.equal(response.envelope.rpcId, response.rpcId, method + ' correlation');
    return response.envelope.result;
  };
  const value = async (method, options) => {
    const response = await result(method, options);
    assert.equal(response.ok, true, method + ': ' + JSON.stringify(response.error));
    return response.value;
  };
  try {
    await ready(root.plugin(WebServer, { host: '127.0.0.1', port: 0 }));
    await ready(root.plugin(connectionPlugin));
    const provider = Object.assign(ctx => {
      owner = ctx.connection.createPeer({ principal: { kind: 'owner' } });
      visitor = ctx.connection.createPeer({ principal: { kind: 'compat030-reader' }, interactions: 'none' });
      revocable = ctx.connection.createPeer({ principal: { kind: 'owner' } });
      tokens.set('owner', owner); tokens.set('visitor', visitor); tokens.set('revocable', revocable);
      ctx['connection.authentication'].register({ authenticate(request) {
        authentications++;
        const credential = request.headers instanceof Headers ? request.headers.get('x-compat-auth') : request.headers['x-compat-auth'];
        return typeof credential === 'string' ? tokens.get(credential) : undefined;
      } });
    }, { inject: ['connection', 'connection.authentication'] });
    providerFiber = root.plugin(provider); await ready(providerFiber);
    assert.notEqual(owner.id, root.connection.browserPeer.id, 'HTTP owner is independently authenticated, not the in-process browserPeer');
    origin = root.webServer.getOrigin();
    assert.equal(new URL(origin).hostname, '127.0.0.1');
    await mountPlugin();

    await t.test('admitted owner reads actual process diagnostics without reauthentication', async () => {
      const before = authentications;
      const report = await value('inspect');
      assert.equal(authentications - before, 1, 'handler consumes WebServer admitted Peer once');
      assert.equal(report.host.pid, process.pid);
      assert.equal(report.host.nodeVersion, process.versions.node);
      assert.equal(report.sample.validity, 'valid');
      assert.equal(report.sample.provenance.scope, 'host-main-isolate');
      assert.equal(report.coverage.complete, false);
      const history = await value('history', { payload: { historyScopeKey: report.historyScopeKey, limit: 2 } });
      assert(history.samples.length > 0);
    });
    await t.test('loopback authenticated owner persists draft and monitoring revisions', async () => {
      const monitoring = await value('getMonitoringConfig');
      const config = { ...monitoring, enabled: false, warningPercent: 71, criticalPercent: 86 };
      const saved = await value('updateMonitoringConfig', { payload: { config, expectedRevision: monitoring.revision } });
      assert.equal(saved.revision, monitoring.revision + 1);
      assert.deepEqual(await value('getMonitoringConfig'), saved);
      const stale = await result('updateMonitoringConfig', { payload: { config, expectedRevision: monitoring.revision } });
      assert.equal(stale.ok, false); assert.equal(stale.error.code, 'E_CONFIG_CONFLICT');
      const draft = await value('getDraft');
      const target = { runtime: { mode: 'preserve' }, oldSpace: { mode: 'explicit', limitMiB: 4096 } };
      const draftSaved = await value('saveDraft', { payload: { target, expectedRevision: draft.revision } });
      assert.equal(draftSaved.revision, draft.revision + 1);
      assert.deepEqual(await value('getDraft'), draftSaved);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(stateDirectory, 'draft.json'), 'utf8')), draftSaved);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(stateDirectory, 'monitoring.json'), 'utf8')), saved);
    });
    await t.test('forwarding headers keep owner reads but deny configuration writes', async () => {
      const draft = await value('getDraft');
      const monitoring = await value('getMonitoringConfig');
      for (const header of ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip']) {
        const headers = { [header]: '127.0.0.1' };
        assert.equal((await send('inspect', { headers })).status, 200, header + ' diagnostic read');
        const denied = await result('saveDraft', { headers, payload: { target: draft.target, expectedRevision: draft.revision } });
        assert.equal(denied.ok, false); assert.equal(denied.error.code, 'E_PERMISSION_DENIED', header);
        const monitorDenied = await result('updateMonitoringConfig', { headers, payload: { config: monitoring, expectedRevision: monitoring.revision } });
        assert.equal(monitorDenied.ok, false); assert.equal(monitorDenied.error.code, 'E_PERMISSION_DENIED', header);
      }
      assert.deepEqual(await value('getDraft'), draft);
      assert.deepEqual(await value('getMonitoringConfig'), monitoring);
    });
    await t.test('nonowner, unauthenticated, cross-origin and cross-site requests are refused', async () => {
      for (const method of ['inspect', 'getDraft', 'saveDraft', 'updateMonitoringConfig']) {
        const denied = await send(method, { credential: 'visitor' });
        assert.equal(denied.status, 403, method + ' nonowner');
      }
      assert.equal((await send('inspect', { credential: null })).status, 401);
      assert.equal((await send('inspect', { headers: { origin: 'https://compat030.invalid' } })).status, 403);
      assert.equal((await send('inspect', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
      assert.equal((await send('inspect', { headers: { host: 'compat030.invalid' } })).status, 403);
    });
    await t.test('disposed genuine Peer cannot be reused by its credential provider', async () => {
      assert.equal((await send('inspect', { credential: 'revocable' })).status, 200);
      await revocable.dispose(); assert.equal(revocable.signal.aborted, true);
      const denied = await send('inspect', { credential: 'revocable' });
      assert.equal(denied.status, 401);
      assert.equal(denied.headers['cache-control'], 'no-store');
    });
    await t.test('bridge environment flag leaves this release diagnostics-only', async () => {
      const caps = await value('capabilities');
      assert.equal(caps.canInspect, true); assert.deepEqual(caps.runtimes, []);
      for (const key of ['canPlan', 'canAcquireRuntime', 'canApplyLaunchConfig', 'canSwitchRuntime', 'canSelectRuntimeNextLaunch', 'canRestartSafely', 'canPrepareNormalRestart', 'canPrepareRestart', 'supportsRuntimeDefault', 'canConfigureNextLaunch', 'canRollbackOwnedChange']) assert.equal(caps[key], false, key);
      for (const [method, payload] of [['plan', { draftRevision: (await value('getDraft')).revision, observationFingerprint: null }], ['apply', { planId: 'not-issued', planDigest: '0'.repeat(64), requestId: 'compat030' }]]) {
        const denied = await result(method, { payload }); assert.equal(denied.ok, false); assert.equal(denied.error.code, 'E_BRIDGE_UNAVAILABLE');
      }
      assert.deepEqual(fs.readdirSync(stateDirectory).sort(), ['draft.json', 'monitoring.json']);
      assert.equal(root.get('runtimeManager'), undefined);
    });
    await t.test('plugin unload removes routes and reload retains private state without duplicate registration', async () => {
      const saved = await value('getDraft');
      for (let i = 0; i < 2; i++) {
        await unload(pluginFiber);
        assert.equal((await send('inspect')).status, 404, 'unloaded plugin route is gone');
        await mountPlugin();
        assert.deepEqual(await value('getDraft'), saved);
        assert.equal((await value('getMonitoringConfig')).enabled, false);
      }
    });
    await t.test('provider unload withdraws credentials and disposes owned Peer scopes', async () => {
      await unload(providerFiber);
      assert.equal(owner.signal.aborted, true); assert.equal(visitor.signal.aborted, true);
      assert.equal((await send('inspect')).status, 401);
    });
    await t.test('a deployment admitting remote authorities keeps genuine owner configuration read-only', async () => {
      const remote = new Context();
      let remotePeer;
      try {
        await ready(remote.plugin(WebServer, { host: '127.0.0.1', port: 0 }));
        await ready(remote.plugin(connectionPlugin, { trustedHosts: ['compat030.invalid'] }));
        const remoteProvider = Object.assign(ctx => {
          remotePeer = ctx.connection.createPeer({ principal: { kind: 'owner' } });
          ctx['connection.authentication'].register({ authenticate(request) {
            const credential = request.headers instanceof Headers ? request.headers.get('x-compat-auth') : request.headers['x-compat-auth'];
            return credential === 'owner' ? remotePeer : undefined;
          } });
        }, { inject: ['connection', 'connection.authentication'] });
        await ready(remote.plugin(remoteProvider));
        await ready(remote.plugin(plugin, { stateDirectory: path.join(scratch, 'remote-state'), logDirectory }));
        assert.equal(remote.connection.allowsRemoteAuthorities, true);
        const baseUrl = remote.webServer.getOrigin();
        assert.equal((await value('inspect', { baseUrl })).host.pid, process.pid);
        const draft = await value('getDraft', { baseUrl });
        const monitoring = await value('getMonitoringConfig', { baseUrl });
        for (const [method, payload] of [['saveDraft', { target: draft.target, expectedRevision: draft.revision }], ['updateMonitoringConfig', { config: monitoring, expectedRevision: monitoring.revision }]]) {
          const denied = await result(method, { baseUrl, payload });
          assert.equal(denied.ok, false); assert.equal(denied.error.code, 'E_PERMISSION_DENIED');
        }
        assert.deepEqual(await value('getDraft', { baseUrl }), draft);
        assert.deepEqual(await value('getMonitoringConfig', { baseUrl }), monitoring);
        assert.deepEqual(fs.readdirSync(path.join(scratch, 'remote-state')), []);
      } finally {
        await remote.fiber.dispose();
        while (remote.fiber.inertia) await remote.fiber.inertia;
      }
      assert.equal(remotePeer.signal.aborted, true);
    });
    t.diagnostic('DSH_RC030_EVIDENCE ' + JSON.stringify({ packages: evidence, coverage: 'actual official Cordis/WebServer/Connection services over loopback; synthetic credential provider and temporary state', notTested: ['Desktop launch/runtime switching/restart', 'installed settings UI', 'production profile or secrets'], pidMatched: true, peerDisposal: true, reloadCleanup: true, diagnosticsOnly: true }));
  } finally {
    await root.fiber.dispose();
    while (root.fiber.inertia) await root.fiber.inertia;
    if (originalFlag === undefined) delete process.env.DSH_OOM_BRIDGE_PROTOCOL; else process.env.DSH_OOM_BRIDGE_PROTOCOL = originalFlag;
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
