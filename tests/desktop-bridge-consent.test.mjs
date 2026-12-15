import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { LaunchConfigStore } from '../integration/desktop/config-store.mjs';
import { createParentController, createOwnedIpcDispatcher } from '../integration/desktop/shell-bridge.mjs';
import { createCooperativeDesktopAdapter } from '../integration/desktop/cooperative-adapter.mjs';
import { SUPPORTED_BUILD } from '../integration/desktop/supported-build.mjs';
import { runRestartHelper, validateQuitProof, waitForParentExit } from '../integration/desktop/restart-helper.mjs';
const request = (operation, input) => ({ type: 'runtime-manager', protocol: 1, requestId: randomBytes(16).toString('hex'), operation, input, expiresAt: Date.now() + 120000 });
async function fixture(t, respond, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-desktop-consent-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let generation = 'a'.repeat(64), dialogCalls = 0, helperCalls = 0;
  const store = new LaunchConfigStore({ configPath: path.join(directory, 'launch.json'), resolveGeneration: async () => generation });
  const window = { isDestroyed: () => false };
  const controller = await createParentController({ store, currentWindow: () => window,
    dialog: { showMessageBox: async (parent, options) => { dialogCalls++; assert.equal(parent, window); assert.equal(options.defaultId, 0); assert.equal(options.cancelId, 0); return respond(options); } },
    prepareRestart: async () => { helperCalls++; return { operationId: 'helper-test' }; }, ...options });
  return { store, controller, updateGeneration: () => { generation = 'b'.repeat(64); }, calls: () => ({ dialogCalls, helperCalls }) };
}
test('native denial and unavailable dialog leave config and helper untouched', async t => {
  const f = await fixture(t, () => ({ response: 0 })), current = await f.store.read();
  const input = { expected: current.expected, runtimeId: 'packaged-node', oldSpace: { mode: 'explicit', limitMiB: 8192 } };
  await assert.rejects(f.controller.handle(request('configure', input)), { code: 'E_CONSENT_DENIED' });
  await assert.rejects(f.controller.handle(request('apply', { expected: current.expected })), { code: 'E_CONSENT_DENIED' });
  assert.equal((await f.store.read()).source, 'default'); assert.equal(f.calls().helperCalls, 0);
  const broken = await fixture(t, () => { throw new Error('secret private detail'); });
  await assert.rejects(broken.controller.handle(request('apply', { expected: (await broken.store.read()).expected })), { code: 'E_CONSENT_UNAVAILABLE' });
});
test('payload cannot spoof consent or choose executable/env', async t => {
  const f = await fixture(t, () => ({ response: 1 })), expected = (await f.store.read()).expected;
  for (const field of ['approved', 'confirmed', 'humanConfirmed', 'executable', 'argv', 'env', 'url']) {
    await assert.rejects(f.controller.handle(request('apply', { expected, [field]: true })), { code: 'E_INPUT' });
  }
  assert.equal(f.calls().dialogCalls, 0);
});
test('native acceptance saves next start only; apply prepares helper without quit', async t => {
  const f = await fixture(t, options => { assert.match(options.detail, /16384|8192/); return { response: 1 }; });
  const saved = await f.controller.handle(request('configure', { expected: (await f.store.read()).expected, runtimeId: 'packaged-electron', oldSpace: { mode: 'explicit', limitMiB: 8192 } }));
  assert.equal(saved.status, 'saved-for-next-start'); assert.equal(saved.restartRequested, false);
  const applied = await f.controller.handle(request('apply', { expected: saved.launchConfig.expected }));
  assert.equal(applied.status, 'awaiting-normal-user-quit'); assert.equal(applied.restartRequested, false);
  assert.equal(applied.transactionalRestart, false); assert.equal(f.calls().helperCalls, 1);
});
test('CAS and generation checked again after native confirmation', async t => {
  let duringDialog;
  const f = await fixture(t, async () => { await duringDialog(); return { response: 1 }; });
  const current = await f.store.read();
  duringDialog = () => f.store.compareAndSwap(current.expected, { runtimeId: 'packaged-node', oldSpace: { mode: 'explicit', limitMiB: 8192 } });
  await assert.rejects(f.controller.handle(request('configure', { expected: current.expected, runtimeId: 'packaged-electron', oldSpace: { mode: 'preserve' } })), { code: 'E_CONFIG_CONFLICT' });
  duringDialog = async () => f.updateGeneration();
  await assert.rejects(f.controller.handle(request('apply', { expected: (await f.store.read()).expected })), { code: 'E_GENERATION' });
  assert.equal(f.calls().helperCalls, 0);
});
test('owned child object is authority; detached/replayed IPC cannot invoke controller', async () => {
  let calls = 0; const replies = [];
  const owned = { connected: true, send: (message, cb) => { replies.push(message); cb(); } };
  const dispatch = createOwnedIpcDispatcher({ currentChild: () => owned, controller: { handle: async () => { calls++; return { accepted: true }; } } });
  const input = request('inspect', {});
  assert.equal(dispatch({ connected: true }, input), true); assert.equal(calls, 0);
  assert.equal(dispatch(owned, input), true);
  await new Promise(resolve => setImmediate(resolve)); assert.equal(calls, 1); assert.equal(replies[0].ok, true);
  dispatch(owned, input); assert.equal(replies[1].error.code, 'E_REPLAY'); assert.equal(calls, 1);
});
test('disconnect during parent reply cannot escape as an unhandled rejection', async () => {
  const owned = { connected: true, send: () => { throw new Error('IPC closed'); } };
  const dispatch = createOwnedIpcDispatcher({ currentChild: () => owned, controller: { handle: async () => ({}) } });
  assert.equal(dispatch(owned, request('inspect', {})), true);
  await new Promise(resolve => setImmediate(resolve));
});
test('cooperative client uses inherited IPC only and propagates native denial', async () => {
  const proc = new EventEmitter(); proc.connected = true; proc.env = { DSH_OOM_BRIDGE_PROTOCOL: '1' };
  proc.send = (message, cb) => { cb(); queueMicrotask(() => proc.emit('message', { type: 'runtime-manager-result', protocol: 1, requestId: message.requestId, ok: false, error: { code: 'E_CONSENT_DENIED', message: 'Native confirmation was declined' } })); };
  const adapter = createCooperativeDesktopAdapter({ processObject: proc, legacyOptIn: true, runtimeIdentity: { dshVersion: '0.2.2-rc.5', desktopVersion: '0.2.2-rc.5', archiveSha256: SUPPORTED_BUILD.archiveSha256 } });
  await assert.rejects(adapter.inspectRuntime(), { code: 'E_CONSENT_DENIED' }); adapter.dispose();
  const standalone = createCooperativeDesktopAdapter({ processObject: { connected: false } });
  await assert.rejects(standalone.inspectRuntime(), { code: 'E_BRIDGE_UNAVAILABLE' }); standalone.dispose();
});
test('unpatched Desktop marker blocks IPC before any message is sent', async () => {
  let sends = 0;
  const proc = new EventEmitter(); proc.connected = true; proc.env = {}; proc.send = () => { sends++; };
  const adapter = createCooperativeDesktopAdapter({ processObject: proc });
  assert.equal(adapter.capabilities().connected, false);
  await assert.rejects(adapter.inspectRuntime(), { code: 'E_BRIDGE_UNAVAILABLE' });
  await assert.rejects(adapter.requestNativeApply({ expected: { generation: 'a'.repeat(64), revision: 0, digest: 'b'.repeat(64) } }), { code: 'E_BRIDGE_UNAVAILABLE' });
  assert.equal(sends, 0); adapter.dispose();
});
test('expired deferred native confirmation cannot save or prepare helper', async t => {
  for (const operation of ['configure', 'apply']) {
    let now = 1000, elapsed = 0, accept, opened;
    const opening = new Promise(resolve => { opened = resolve; });
    const f = await fixture(t, () => { opened(); return new Promise(resolve => { accept = resolve; }); }, { clock: () => now, monotonic: () => elapsed });
    const initial = await f.store.read();
    const input = operation === 'configure' ? { expected: initial.expected, runtimeId: 'packaged-node', oldSpace: { mode: 'explicit', limitMiB: 8192 } } : { expected: initial.expected };
    const result = f.controller.handle({ ...request(operation, input), expiresAt: 1100 });
    const rejected = assert.rejects(result, { code: 'E_REQUEST_EXPIRED' });
    await opening; now = 1101; elapsed = 101; accept({ response: 1 }); await rejected;
    assert.equal((await f.store.read()).source, 'default'); assert.equal(f.calls().helperCalls, 0);
  }
});
test('expiry returns promptly but retains busy state until old native dialog settles', { timeout: 10000 }, async t => {
  let now = 1000, elapsed = 0, accept, opened; const opening = new Promise(resolve => { opened = resolve; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await fixture(t, () => { opened(); return new Promise(resolve => { accept = resolve; }); }, { clock: () => now, monotonic: () => elapsed });
  const input = { expected: (await f.store.read()).expected };
  const expired = assert.rejects(f.controller.handle({ ...request('apply', input), expiresAt: 1100 }), { code: 'E_REQUEST_EXPIRED' });
  await opening; now = 1101; elapsed = 101; t.mock.timers.tick(101); await expired;
  await assert.rejects(f.controller.handle({ ...request('apply', input), expiresAt: 1200 }), { code: 'E_BRIDGE_BUSY' });
  assert.equal(f.calls().dialogCalls, 1); accept({ response: 1 }); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.calls().helperCalls, 0); assert.equal((await f.store.read()).source, 'default');
});
test('disconnect revokes native pending authority and late confirmation has no effect', async t => {
  let accept, opened; const opening = new Promise(resolve => { opened = resolve; });
  const f = await fixture(t, () => { opened(); return new Promise(resolve => { accept = resolve; }); });
  const owned = new EventEmitter(); owned.connected = true; owned.send = () => {};
  const dispatch = createOwnedIpcDispatcher({ currentChild: () => owned, controller: f.controller });
  const input = { expected: (await f.store.read()).expected };
  dispatch(owned, request('apply', input)); await opening; owned.connected = false; owned.emit('disconnect');
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(f.controller.handle(request('apply', input)), { code: 'E_BRIDGE_BUSY' });
  accept({ response: 1 }); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.calls().helperCalls, 0); assert.equal((await f.store.read()).source, 'default');
});
test('missing or overlong request deadlines are rejected before native dialog', async t => {
  const f = await fixture(t, () => ({ response: 1 })), input = { expected: (await f.store.read()).expected };
  const noDeadline = request('apply', input); delete noDeadline.expiresAt;
  for (const value of [noDeadline, { ...request('apply', input), expiresAt: Infinity }, { ...request('apply', input), expiresAt: Date.now() + 300000 }]) {
    await assert.rejects(f.controller.handle(value), { code: 'E_INPUT' });
  }
  assert.equal(f.calls().dialogCalls, 0); assert.equal(f.calls().helperCalls, 0);
  assert.throws(() => createCooperativeDesktopAdapter({ timeoutMs: 120001 }), { code: 'E_INPUT' });
});
test('external helper refuses unauthenticated execution and stale/nonclean quit proof', async () => {
  await assert.rejects(runRestartHelper({ processObject: { connected: false } }), { code: 'E_OWNER_REQUIRED' });
  const expected = { generation: 'a'.repeat(64), revision: 1, digest: 'b'.repeat(64) };
  const prepared = { operationId: 'c'.repeat(32), expected };
  const proof = { type: 'normal-quit-complete', protocol: 1, operationId: prepared.operationId, expected, shutdownAcknowledged: true, exitCode: 0 };
  assert.equal(validateQuitProof(prepared, proof), true);
  for (const change of [{ shutdownAcknowledged: false }, { exitCode: 1 }, { operationId: 'd'.repeat(32) }, { approved: true }]) assert.throws(() => validateQuitProof(prepared, { ...proof, ...change }));
  await assert.rejects(waitForParentExit(42, { timeoutMs: 0, exists: async () => true }), { code: 'E_PARENT_ALIVE' });
});
