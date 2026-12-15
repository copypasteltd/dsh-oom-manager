import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { ManagedHostAdapter, createManagedIsolatedProfile, inspectManagedRuntime } from '../src/adapters/managed-host.mjs';
import { Supervisor, hash } from '../src/supervisor/index.mjs';
import { discoverRuntime, discoverNode } from '../scripts/integration-host.mjs';

const MiB = 1024 * 1024;
const FINAL = new Set(['COMMITTED', 'ABORTED', 'ROLLED_BACK', 'RECOVERY_REQUIRED']);
async function fixture(t) {
  if (Number(process.versions.node.split('.')[0]) < 24) throw new Error('Managed Host identity verification requires native Node24+; do not substitute a mock');
  const runtime = discoverRuntime(); if (!runtime) { t.skip('Real unpacked DSH runtime absent; no mock substituted'); return null; } const node = discoverNode(runtime);
  const scratch = await mkdtemp(path.join(process.platform === 'win32' ? path.parse(os.tmpdir()).root : os.tmpdir(), 'dsh-oom-managed-'));
  const profile = await createManagedIsolatedProfile({ dataDirectory: path.join(scratch, 'data') });
  const catalog = [await inspectManagedRuntime({ legacyOptIn: true, runtimeId: 'trusted-node', executable: node.nodeExecutable, runtimeRoot: runtime.runtimeRoot, hostEntry: runtime.hostEntry, nodeVersion: node.nodeVersion,
    runtimeDigest: hash({ nodeVersion: node.nodeVersion, runtime: 'verified-local-rc5-test' }), resourceSetDigest: hash('real-local-runtime-test-resources'),
    heapPolicies: [256, 512, 768].map(oldSpaceMiB => ({ id: 'measured-node24-' + oldSpaceMiB, oldSpaceMiB, minHeapLimitBytes: oldSpaceMiB * MiB, maxHeapLimitBytes: (oldSpaceMiB + 384) * MiB })) })];
  const options = { ...profile, stateDirectory: path.join(scratch, 'adapter'), catalog, initialRuntimeId: 'trusted-node', initialOldSpace: { mode: 'explicit', limitMiB: 512 } }; const adapter = await ManagedHostAdapter.create(options);
  t.after(async () => { await adapter.close(); await rm(scratch, { recursive: true, force: true }); });
  return { scratch, adapter, options, profile, catalog, supervisor: new Supervisor({ adapter, stateDirectory: path.join(scratch, 'supervisor'), confirm: async plan => { assert.equal(plan.verification.readinessKind, 'managed-headless'); return true; } }) };
}
async function finished(supervisor, id) { const deadline = Date.now() + 120_000; let result; do { result = await supervisor.status(id, { ownerId: 'native-test' }); if (FINAL.has(result.state)) return result; await pause(50); } while (Date.now() < deadline); assert.fail('Managed transaction did not settle: ' + JSON.stringify(result)); }

test('managed adapter uses real DSH Host auth, trusted guard, graceful exit and actual heap over30s', { timeout: 150_000 }, async t => {
  const f = await fixture(t); if (!f) return;
  const sentinel = path.join(f.profile.dataDirectory, 'business-sentinel'); await writeFile(sentinel, 'owned test data must never be rolled back');
  const initial = await f.adapter.launchInitial(); assert.equal(initial.lifecycleGuardVerified, true); assert.equal(initial.readinessKind, 'managed-headless'); assert.notEqual(initial.pid, process.pid);
  const caps = await f.adapter.capabilities(); assert.equal(caps.canRestartSafely, true); assert.equal(caps.desktopShell, false); assert.equal(caps.lifecycleGuardVerified, true);
  const inspected = await f.supervisor.inspect(); assert.equal(inspected.validity, 'valid'); assert.equal(inspected.capabilities.trustedReadinessKind, 'managed-headless');
  const plan = await f.supervisor.plan({ target: { runtime: { mode: 'preserve' }, oldSpace: { mode: 'explicit', limitMiB: 768 } }, observationFingerprint: inspected.observationFingerprint, ownerId: 'native-test' });
  assert.equal(plan.verification.readinessKind, 'managed-headless'); const accepted = await f.supervisor.apply({ planId: plan.planId, planDigest: plan.planDigest, requestId: 'actual-managed-dsh', ownerId: 'native-test' }); const status = await finished(f.supervisor, accepted.operationId);
  assert.equal(status.state, 'COMMITTED', JSON.stringify(status)); assert.equal(status.healthReceipt.readinessKind, 'managed-headless'); assert.equal(status.healthReceipt.actualOldSpaceArgMiB, 768); assert(status.healthReceipt.observedHeapLimitBytes >= 768 * MiB); assert(status.healthReceipt.stableWindowMs >= 30_000); assert.notEqual(status.healthReceipt.pid, initial.pid); assert.notEqual(status.healthReceipt.hostRunId, initial.hostRunId); assert.equal(status.oldExit[0].exited, true); assert.equal(status.oldExit[0].shutdownAcknowledged, true); assert.equal(status.oldExit[0].exitCode, 0);
  assert.equal(status.healthReceipt.authentication.ok, true); assert.equal(await readFile(sentinel, 'utf8'), 'owned test data must never be rolled back');
  const config = JSON.parse(await readFile(path.join(f.options.stateDirectory, 'managed-launch.json'), 'utf8')); assert.equal(config.oldSpace.limitMiB, 768); assert.equal(config.revision, 1);
  const adapterJournal = await readFile(path.join(f.options.stateDirectory, 'operations', accepted.operationId + '.json'), 'utf8'); assert(!adapterJournal.includes('bootNonce"')); assert(!adapterJournal.includes('token=')); assert(!JSON.stringify(status).includes('bootNonce"'));
});

test('managed identity rejects altered executable digest and mutation capability requires a live guard', { timeout: 30_000 }, async t => {
  const f = await fixture(t); if (!f) return; assert.equal((await f.adapter.capabilities()).canApplyLaunchConfig, false);
  await assert.rejects(ManagedHostAdapter.create({ ...f.options, stateDirectory: path.join(f.scratch, 'bad-adapter'), catalog: [{ ...f.catalog[0], executableDigest: hash('forged-executable') }] }), error => error.code === 'E_SIGNATURE_INVALID');
  const noGuard = await ManagedHostAdapter.create({ ...f.options, stateDirectory: path.join(f.scratch, 'no-guard-adapter'), lifecycleGuard: null }); try { assert.equal((await noGuard.capabilities()).canRestartSafely, false); assert.equal((await noGuard.capabilities()).canPlan, false); } finally { await noGuard.close(); }
});

test('managed profile edits invalidate installation before configuration or restart', { timeout: 45_000 }, async t => {
  const f = await fixture(t); if (!f) return; await f.adapter.launchInitial(); const patch = path.join(f.profile.profileDirectory, 'cordis.patch.yml'); await writeFile(patch, (await readFile(patch, 'utf8')) + '# operator modification\n'); await assert.rejects(f.adapter.inspectInstallation(), error => error.code === 'E_PLAN_STALE');
});
