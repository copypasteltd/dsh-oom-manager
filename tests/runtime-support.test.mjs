import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CURRENT_NODE_RANGE, LEGACY_DSH_VERSION, supportsRuntimeNodeVersion, readManagedRuntimeIdentity } from '../src/shared/runtime-support.mjs';
import { createCooperativeDesktopAdapter } from '../integration/desktop/cooperative-adapter.mjs';
import { SUPPORTED_BUILD } from '../integration/desktop/supported-build.mjs';
import { inspectManagedRuntime, ManagedHostAdapter, createManagedIsolatedProfile } from '../src/adapters/managed-host.mjs';

const proof = { dshVersion: LEGACY_DSH_VERSION, desktopVersion: LEGACY_DSH_VERSION, archiveSha256: SUPPORTED_BUILD.archiveSha256 };
test('current Node range accepts 26 and future releases at the documented lower bounds', () => {
  assert.equal(CURRENT_NODE_RANGE, '^24.22.3 || >=26.13.1');
  for (const version of ['24.22.3', '24.23.0', '26.13.1', '26.14.0', '27.0.0']) assert.equal(supportsRuntimeNodeVersion(version), true, version);
  for (const version of ['24.22.2', '24.21.0', '25.9.0', '26.13.0', '26.12.9', '26.13.1-rc.1', 'v26.13.1', null, 'garbage']) assert.equal(supportsRuntimeNodeVersion(version), false, String(version));
});

function fakeProcess(env = { DSH_OOM_BRIDGE_PROTOCOL: '1' }) {
  const proc = new EventEmitter(); proc.connected = true; proc.env = env; proc.sends = 0;
  proc.send = (message, cb) => { proc.sends++; cb(); queueMicrotask(() => proc.emit('message', { type: 'runtime-manager-result', protocol: 1, requestId: message.requestId, ok: true, result: { verified: true } })); };
  return proc;
}
test('marker alone, unknown identity and 0.3 never send legacy IPC', async () => {
  for (const options of [{}, { legacyOptIn: true }, { runtimeIdentity: proof }, { legacyOptIn: true, runtimeIdentity: { ...proof, dshVersion: '0.3.0-rc.1' } }, { legacyOptIn: true, runtimeIdentity: { ...proof, desktopVersion: '0.3.0' } }, { legacyOptIn: true, runtimeIdentity: { ...proof, archiveSha256: '0'.repeat(64) } }]) {
    const proc = fakeProcess(), adapter = createCooperativeDesktopAdapter({ processObject: proc, ...options });
    assert.equal(adapter.capabilities().connected, false);
    await assert.rejects(adapter.inspectRuntime(), { code: 'E_BRIDGE_UNAVAILABLE' });
    await assert.rejects(adapter.inspectLaunchConfig(), { code: 'E_BRIDGE_UNAVAILABLE' });
    await assert.rejects(adapter.requestNativeApply({ expected: { generation: 'a'.repeat(64), revision: 0, digest: 'b'.repeat(64) } }), { code: 'E_BRIDGE_UNAVAILABLE' });
    assert.equal(proc.sends, 0); adapter.dispose();
  }
});
test('explicit proven rc.5 preserves cooperative request and disposal semantics', async () => {
  const proc = fakeProcess(), adapter = createCooperativeDesktopAdapter({ processObject: proc, legacyOptIn: true, runtimeIdentity: proof });
  assert.equal(adapter.capabilities().connected, true); assert.deepEqual(await adapter.inspectRuntime(), { verified: true });
  assert.equal(proc.sends, 1); adapter.dispose(); await assert.rejects(adapter.inspectRuntime(), { code: 'E_BRIDGE_UNAVAILABLE' });
});

async function fixture(t, version = LEGACY_DSH_VERSION) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsh-runtime-support-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const runtimeRoot = path.join(directory, 'runtime');
  for (const name of ['dsh', 'dsh-desktop-host']) {
    const folder = path.join(runtimeRoot, 'node_modules', '@deepseek-ai', name); await mkdir(path.join(folder, 'lib'), { recursive: true });
    await writeFile(path.join(folder, 'package.json'), JSON.stringify({ name: '@deepseek-ai/' + name, version }));
  }
  const hostEntry = path.join(runtimeRoot, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js'), executable = path.join(directory, 'never-execute');
  await writeFile(hostEntry, '// inert fixture; never launched'); await writeFile(executable, 'inert fixture; never executable');
  const input = { runtimeId: 'legacy-test', runtimeRoot, hostEntry, executable, nodeVersion: '24.21.0', heapPolicies: [], runtimeDigest: 'sha256:' + 'a'.repeat(64), resourceSetDigest: 'sha256:' + 'b'.repeat(64), legacyOptIn: true };
  return { directory, runtimeRoot, input };
}
test('installed 0.3 and unreadable installations override claimed legacy proof before send', async t => {
  const f = await fixture(t, '0.3.0-rc.1');
  for (const install of [path.join(f.runtimeRoot, 'node_modules', '@deepseek-ai', 'dsh'), path.join(f.directory, 'missing')]) {
    const proc = fakeProcess({ DSH_OOM_BRIDGE_PROTOCOL: '1', DSH_INSTALL_DIR: install }), adapter = createCooperativeDesktopAdapter({ processObject: proc, legacyOptIn: true, runtimeIdentity: proof });
    assert.equal(adapter.capabilities().connected, false); await assert.rejects(adapter.inspectRuntime(), { code: 'E_BRIDGE_UNAVAILABLE' }); assert.equal(proc.sends, 0); adapter.dispose();
  }
});
test('managed 0.3 and unknown runtimes reject before executable inspection or spawn', async t => {
  for (const version of ['0.3.0-rc.1', '0.3.0', '0.2.2-rc.6', 'unknown']) {
    const f = await fixture(t, version); await assert.rejects(inspectManagedRuntime({ ...f.input, executable: path.join(f.directory, 'missing-executable') }), { code: 'E_RUNTIME_UNSUPPORTED' });
  }
});
test('managed legacy requires explicit selection and records package version identity', async t => {
  const f = await fixture(t); await assert.rejects(inspectManagedRuntime({ ...f.input, legacyOptIn: false }), { code: 'E_RUNTIME_UNSUPPORTED' });
  const identity = await inspectManagedRuntime(f.input); assert.equal(identity.runtimeIdentity.dshVersion, LEGACY_DSH_VERSION); assert.equal(identity.legacyOptIn, true);
  assert.equal((await inspectManagedRuntime({ ...f.input, nodeVersion: '26.13.1' })).nodeVersion, '26.13.1');
  await assert.rejects(inspectManagedRuntime({ ...f.input, nodeVersion: '26.13.0' }), { code: 'E_RUNTIME_UNSUPPORTED' });
});
test('managed version change invalidates an already inspected catalogue before launch', async t => {
  const f = await fixture(t), catalog = [await inspectManagedRuntime(f.input)], profile = await createManagedIsolatedProfile({ dataDirectory: path.join(f.directory, 'data') });
  const adapter = await ManagedHostAdapter.create({ ...profile, stateDirectory: path.join(f.directory, 'state'), catalog, initialRuntimeId: 'legacy-test', initialOldSpace: { mode: 'explicit', limitMiB: 512 } });
  try {
    await writeFile(path.join(f.runtimeRoot, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.3.0-rc.1' }));
    assert.equal(readManagedRuntimeIdentity(f.runtimeRoot).dshVersion, '0.3.0-rc.1');
    await assert.rejects(adapter.launchInitial(), { code: 'E_SIGNATURE_INVALID' });
  } finally { await adapter.close(); }
});
