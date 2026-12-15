import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rename, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay, setImmediate as immediate } from 'node:timers/promises';
import { once } from 'node:events';
import { Supervisor, JsonJournal, hash, validateTarget, canonical } from '../src/supervisor/index.mjs';
import { OomError } from '../src/shared/errors.mjs';

const MiB = 1024 * 1024;
const BASE_TIME = Date.parse('2026-12-03T00:00:00.000Z');
const target = { runtime: { mode: 'select', runtimeId: 'candidate' }, oldSpace: { mode: 'explicit', limitMiB: 512 } };
const FINAL = new Set(['COMMITTED', 'ROLLED_BACK', 'ABORTED', 'RECOVERY_REQUIRED']);
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

class FixtureAdapter {
  constructor(directory, clock) { this.directory = directory; this.clock = clock; this.calls = []; this.hooks = {}; this.sequence = 0; this.operations = new Map(); this.configFile = path.join(directory, 'launcher.json'); this.businessFile = path.join(directory, 'business.txt'); }
  async init() { await mkdir(this.directory, { recursive: true }); this.config = { generation: 'generation-1', revision: 7, runtimeId: 'current', oldSpace: { mode: 'explicit', limitMiB: 256 } }; await this.save(); await writeFile(this.businessFile, 'sessions, credentials and completed tool effects must survive', 'utf8'); return this; }
  async save() { const temporary = this.configFile + '.tmp'; await writeFile(temporary, canonical(this.config)); await rename(temporary, this.configFile); }
  async call(name, context) { this.calls.push(name); if (this.hooks[name]) return this.hooks[name](context); }
  async capabilities() { return { protocolVersion: 1, adapterId: 'cooperative-fixture', adapterVersion: '1.0', installGeneration: 'generation-1', canInspect: true, canPlan: true, canAcquireRuntime: false, canApplyLaunchConfig: true, canSwitchRuntime: true, canRestartSafely: true, canRollbackOwnedChange: true, reasons: [] }; }
  async inspectInstallation() {
    await this.call('inspectInstallation'); this.config = JSON.parse(await readFile(this.configFile, 'utf8'));
    return { schemaVersion: 1, installId: 'fixture-install', profileScopeId: 'fixture-profile', hostRunId: 'old-host', installGeneration: this.config.generation,
      appBuildDigest: hash('fixture-app'), adapterProtocol: 1, helperDigest: hash('fixture-helper'), controlledFlagsDigest: hash('fixture-flags'), relevantEnvironmentDigest: hash('no-secret-environment'),
      runtime: { runtimeId: this.config.runtimeId, runtimeDigest: hash('runtime-' + this.config.runtimeId) }, launchConfig: { revision: this.config.revision, digest: hash(this.config), oldSpace: this.config.oldSpace },
      process: this.oldProcess ?? { pid: 2001, startTime: new Date(BASE_TIME - 10_000).toISOString() },
      runtimes: ['current', 'candidate'].map(runtimeId => ({ runtimeId, runtimeDigest: hash('runtime-' + runtimeId), resourceSetDigest: hash('resources-' + runtimeId), ready: this.resourceReady !== false,
        heapPolicies: [null, 256, 512, 32768].map(oldSpaceMiB => ({ id: 'policy-' + (oldSpaceMiB ?? 'default'), oldSpaceMiB, minHeapLimitBytes: ((oldSpaceMiB ?? 256) - 32) * MiB, maxHeapLimitBytes: ((oldSpaceMiB ?? 256) + 384) * MiB })) })) };
  }
  async preflight(plan) { await this.call('preflight', plan); return { ok: true, installGeneration: this.config.generation, launchConfigRevision: this.config.revision, launchConfigDigest: hash(this.config), resourceSetDigest: hash('resources-' + plan.effects.runtimeId) }; }
  async prepare(plan, grant) {
    await this.call('prepare', { plan, grant }); assert.equal(hash(grant.nonce), grant.nonceDigest); assert.equal(grant.planDigest, plan.planDigest);
    const journal = JSON.parse(await readFile(path.join(this.stateDirectory, 'journal.json'), 'utf8')); assert.equal(journal.operations[grant.operationId].pendingAction.method, 'prepare');
    this.operations.set(grant.operationId, { plan, grant, before: structuredClone(this.config), attempts: new Map() });
    await writeFile(path.join(this.directory, 'handoff.json'), canonical({ operationId: grant.operationId, planDigest: plan.planDigest, recovery: this.config }));
    return { operationId: grant.operationId, handoffAccepted: true, maintenanceLockHeld: true, recoveryMaterialDurable: true, installGeneration: this.config.generation, expectedRevision: this.config.revision, expectedConfigDigest: hash(this.config) };
  }
  async quiesce(id) { const override = await this.call('quiesce', { id }); return override ?? { safe: true, admissionClosed: true, unsavedStateSafe: true, tasksDrained: true }; }
  async stopGracefully(id, context) {
    const override = await this.call('stopGracefully', { id, context }); if (override) return override;
    assert.equal((JSON.parse(await readFile(path.join(this.stateDirectory, 'journal.json'), 'utf8'))).operations[id].prepared.handoffAccepted, true);
    return context.identities.map(identity => ({ hostRunId: identity.hostRunId, pid: identity.pid, startTime: identity.startTime, exited: true, shutdownAcknowledged: true, exitCode: 0 }));
  }
  async activate(id, context) {
    await this.call('activate', { id, context }); const op = this.operations.get(id); const config = JSON.parse(await readFile(this.configFile, 'utf8'));
    if (context.expectedRevision !== config.revision || context.expectedConfigDigest !== hash(config) || context.installGeneration !== config.generation) throw new OomError('E_CONFIG_CONFLICT', 'CAS rejected', { effectState: 'none' });
    const before = structuredClone(config); this.config = { ...config, revision: config.revision + 1, runtimeId: op.plan.effects.runtimeId, oldSpace: op.plan.effects.launchConfigDiff.after.oldSpace }; await this.save(); op.activationConfig = structuredClone(this.config);
    const override = await this.call('afterActivate', { id, context }); if (override) return override;
    return { operationId: id, installGeneration: config.generation, previousRevision: before.revision, previousConfigDigest: hash(before), launchConfigRevision: this.config.revision, launchConfigDigest: hash(this.config), runtimeDigest: hash('runtime-' + this.config.runtimeId), casApplied: true };
  }
  async start(id, context) {
    const override = await this.call('start', { id, context }); if (override) return override;
    const attempt = { operationId: id, launchAttemptId: context.launchAttemptId, bootNonce: context.bootNonce, hostRunId: 'host-' + (++this.sequence), pid: 2100 + this.sequence, startTime: new Date(this.clock()).toISOString() };
    this.operations.get(id).attempts.set(context.phase, attempt); return attempt;
  }
  async verify(id, context) {
    const override = await this.call('verify', { id, context }); if (override) return override;
    const attempt = this.operations.get(id).attempts.get(context.phase); const actualOldSpaceArgMiB = this.config.oldSpace.mode === 'explicit' ? this.config.oldSpace.limitMiB : null;
    return { schemaVersion: 1, ...attempt, installGeneration: this.config.generation, runtimeDigest: hash('runtime-' + this.config.runtimeId), launchConfigDigest: hash(this.config), mainIsolate: { isMainThread: true, threadId: 0 }, actualOldSpaceArgMiB,
      observedHeapLimitBytes: ((actualOldSpaceArgMiB ?? 256) + 48) * MiB, nodeVersion: '22.14.0', v8Version: '12.4-fixture', electronVersion: null, ipcProtocol: 1, desktopReady: true, authentication: { ok: true }, stableWindowMs: 30_000, issuedAt: new Date(this.clock()).toISOString(), authenticatedProof: true, maintenanceLockReleased: true };
  }
  async rollbackOwnedChange(id, context) {
    const override = await this.call('rollbackOwnedChange', { id, context }); if (override) return override;
    const op = this.operations.get(id); const config = JSON.parse(await readFile(this.configFile, 'utf8'));
    if (config.revision !== context.expectedRevision || hash(config) !== context.expectedConfigDigest || config.generation !== context.installGeneration) throw new OomError('E_ROLLBACK_CONFLICT', 'CAS must preserve newer user changes', { effectState: 'none' });
    this.config = { ...op.before, revision: config.revision + 1 }; await this.save();
    return { operationId: id, casApplied: true, ownedOnly: true, businessDataUntouched: true, restoredOriginalConfigDigest: hash(op.before), restoredRevision: this.config.revision, restoredConfigDigest: hash(this.config), runtimeDigest: hash('runtime-' + this.config.runtimeId) };
  }
  async cancel(id) { await this.call('cancel', { id }); return { operationId: id, activated: false, originalHostAlive: true, released: true }; }
}

async function setup(t, { confirm = async () => true, clock: suppliedClock } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'oom-supervisor-')); t.after(() => rm(root, { recursive: true, force: true }));
  let now = BASE_TIME; const clock = suppliedClock ?? (() => now); const adapter = await new FixtureAdapter(path.join(root, 'fixture'), clock).init(); const stateDirectory = path.join(root, 'state'); adapter.stateDirectory = stateDirectory;
  const supervisor = new Supervisor({ adapter, confirm, stateDirectory, clock });
  return { root, stateDirectory, supervisor, adapter, clock, advance: ms => { now += ms; }, async plan(requestTarget = target, ownerId = 'owner-a') { const inspected = await supervisor.inspect(); return supervisor.plan({ target: requestTarget, observationFingerprint: inspected.observationFingerprint, ownerId }); } };
}
async function settle(supervisor, operationId) {
  const deadline = Date.now() + 10_000; let status;
  do { status = await supervisor.status(operationId, { ownerId: 'owner-a' }); if (FINAL.has(status.state)) return status; await delay(10); } while (Date.now() < deadline);
  assert.fail('Operation did not settle: ' + status.state);
}
async function apply(fixture, plan, requestId = 'request-a') { return fixture.supervisor.apply({ planId: plan.planId, planDigest: plan.planDigest, ownerId: 'owner-a', requestId }); }
async function waitCall(adapter, name) { const deadline = Date.now() + 10_000; while (!adapter.calls.includes(name) && Date.now() < deadline) await immediate(); assert(adapter.calls.includes(name), 'Expected adapter call: ' + name); }
const code = expected => error => error instanceof OomError && error.code === expected;

test('strict targets cover every valid 256 MiB boundary and reject arbitrary controls', () => {
  for (let limitMiB = 256; limitMiB <= 32768; limitMiB += 256) assert.equal(validateTarget({ runtime: { mode: 'preserve' }, oldSpace: { mode: 'explicit', limitMiB } }).oldSpace.limitMiB, limitMiB);
  for (const limitMiB of [0, 255, 257, 32769, 512.5, '512', NaN, Infinity, null]) assert.throws(() => validateTarget({ runtime: { mode: 'preserve' }, oldSpace: { mode: 'explicit', limitMiB } }), code('E_INPUT'));
  for (const bad of [{ ...target, shell: 'restart' }, { runtime: { mode: 'select', runtimeId: '../node.exe' }, oldSpace: { mode: 'preserve' } }, { runtime: { mode: 'preserve', runtimeId: 'candidate' }, oldSpace: { mode: 'preserve' } }, { runtime: { mode: 'preserve' }, oldSpace: { mode: 'runtime-default', limitMiB: 256 } }]) assert.throws(() => validateTarget(bad), code('E_INPUT'));
});

test('without a complete bridge capabilities and observation fingerprint are honestly unavailable', async t => {
  const f = await setup(t); const supervisor = new Supervisor({ stateDirectory: f.stateDirectory, confirm: async () => assert.fail('Must never confirm without a bridge') });
  const report = await supervisor.inspect(); assert.equal(report.observationFingerprint, null); assert.equal(report.capabilities.canPlan, false); assert.equal(report.capabilities.canRestartSafely, false); assert(report.capabilities.reasons.some(r => r.code === 'E_BRIDGE_UNAVAILABLE'));
  await assert.rejects(supervisor.plan({ target, ownerId: 'owner-a', observationFingerprint: hash('unavailable') }), code('E_BRIDGE_UNAVAILABLE'));
  f.adapter.start = undefined; const limited = new Supervisor({ stateDirectory: f.stateDirectory, adapter: f.adapter, confirm: async () => true }); assert.equal((await limited.capabilities()).canApplyLaunchConfig, false);
});

test('managed readiness requires native allow and trusted guard; Web requests cannot enable it', async t => {
  const f = await setup(t); const original = f.adapter.capabilities.bind(f.adapter);
  for (const flags of [{ trustedReadinessKind: 'managed-headless' }, { trustedReadinessKind: 'managed-headless', allowManagedHeadless: true }, { trustedReadinessKind: 'managed-headless', lifecycleGuardVerified: true }]) { f.adapter.capabilities = async () => ({ ...(await original()), ...flags }); assert.equal((await f.supervisor.capabilities()).canPlan, false); }
  f.adapter.capabilities = original; const observation = await f.supervisor.inspect();
  await assert.rejects(f.supervisor.plan({ target, ownerId: 'owner-a', observationFingerprint: observation.observationFingerprint, trustedReadinessKind: 'managed-headless', allowManagedHeadless: true }), code('E_INPUT'));
  const plan = await f.plan(); assert.equal(plan.verification.readinessKind, 'desktop');
  await assert.rejects(f.supervisor.apply({ planId: plan.planId, planDigest: plan.planDigest, requestId: 'headless-web', ownerId: 'owner-a', readinessKind: 'managed-headless' }), code('E_INPUT'));
});

test('approved desktop receipt cannot silently switch to managed readiness', async t => {
  const f = await setup(t); const original = f.adapter.verify.bind(f.adapter); f.adapter.verify = async (id, context) => ({ ...(await original(id, context)), ...(context.phase === 'candidate' ? { readinessKind: 'managed-headless' } : {}) });
  const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'ROLLED_BACK', JSON.stringify({status, calls: f.adapter.calls})); assert.equal(status.error.code, 'E_HEALTH_TIMEOUT'); assert.equal(status.healthReceipt.readinessKind, 'desktop');
});

test('trusted managed readiness is immutable and requires its matching receipt', async t => {
  const f = await setup(t); const original = f.adapter.capabilities.bind(f.adapter); f.adapter.capabilities = async () => ({ ...(await original()), trustedReadinessKind: 'managed-headless', allowManagedHeadless: true, lifecycleGuardVerified: true });
  const plan = await f.plan(); assert.equal(plan.verification.readinessKind, 'managed-headless');
  const verify = f.adapter.verify.bind(f.adapter); f.adapter.verify = async (id, context) => ({ ...(await verify(id, context)), readinessKind: 'managed-headless' });
  const accepted = await apply(f, plan); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'COMMITTED'); assert.equal(status.healthReceipt.readinessKind, 'managed-headless');
});

test('trusted native confirmation commits a fully bound cooperative lifecycle without changing business data', async t => {
  let confirmed; const f = await setup(t, { confirm: async plan => { confirmed = plan; assert(Object.isFrozen(plan)); assert(Object.isFrozen(plan.target)); return true; } });
  const before = await readFile(f.adapter.businessFile, 'utf8'); const plan = await f.plan(); const accepted = await apply(f, plan); const status = await settle(f.supervisor, accepted.operationId);
  assert.equal(status.state, 'COMMITTED', JSON.stringify({ status, calls: f.adapter.calls })); assert.equal(status.canCancel, false); assert.equal(status.effectState, 'applied'); assert.equal(confirmed.planDigest, plan.planDigest); assert.equal(status.healthReceipt.actualOldSpaceArgMiB, 512); assert.equal(await readFile(f.adapter.businessFile, 'utf8'), before);
  assert.deepEqual(status.history.map(row => row.state).filter((state, i, list) => !i || state !== list[i - 1]), ['PLANNED', 'AUTHORIZED', 'PREPARING', 'PREPARED', 'QUIESCING', 'STOPPED', 'SWITCHED', 'STARTING', 'VERIFYING', 'COMMITTED']);
  assert.equal(f.adapter.calls.filter(x => x === 'start').length, 1); assert.equal(f.adapter.calls.filter(x => x === 'activate').length, 1);
  const disk = await readFile(path.join(f.stateDirectory, 'journal.json'), 'utf8'); assert(!disk.includes('bootNonce"')); assert(!disk.includes('nonce"')); assert(!JSON.stringify(status).includes('bootNonce"')); assert(!JSON.stringify(status).includes('grantId'));
});

test('plan is stable across irrelevant metric changes and preserve/default resolve distinctly', async t => {
  const f = await setup(t); const preserve = await f.plan({ runtime: { mode: 'preserve' }, oldSpace: { mode: 'preserve' } }); assert.equal(preserve.effects.runtimeId, 'current'); assert.equal(preserve.verification.oldSpaceMiB, 256);
  const runtimeDefault = await f.plan({ runtime: { mode: 'preserve' }, oldSpace: { mode: 'runtime-default' } }); assert.equal(runtimeDefault.verification.oldSpaceMiB, null); assert.equal(runtimeDefault.verification.heapValidationPolicyId, 'policy-default');
  assert.equal(runtimeDefault.expiresAt, new Date(BASE_TIME + 300_000).toISOString()); const { planDigest, ...body } = preserve; assert.equal(hash(body), planDigest);
});

test('stale preview and changed resource set fail before confirmation or prepare', async t => {
  let confirmed = 0; const f = await setup(t, { confirm: async () => { confirmed++; return true; } }); const observed = await f.supervisor.inspect();
  f.adapter.config.revision++; await f.adapter.save(); await assert.rejects(f.supervisor.plan({ target, observationFingerprint: observed.observationFingerprint, ownerId: 'owner-a' }), code('E_PLAN_STALE'));
  const plan = await f.plan(); f.adapter.config.generation = 'generation-2'; await f.adapter.save(); await assert.rejects(apply(f, plan), code('E_PLAN_STALE')); assert.equal(confirmed, 0); assert(!f.adapter.calls.includes('prepare'));
});

test('expiry is checked again after confirmation and never kills an accepted long transaction', async t => {
  const gate = deferred(); const f = await setup(t, { confirm: async () => { await gate.promise; return true; } }); const plan = await f.plan(); const accepted = await apply(f, plan);
  f.advance(300_000); gate.resolve(); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'ABORTED'); assert.equal(status.error.code, 'E_PLAN_EXPIRED'); assert.equal(status.effectState, 'none'); assert(!f.adapter.calls.includes('prepare'));
  const f2 = await setup(t); f2.adapter.hooks.quiesce = () => { f2.advance(360_000); }; const accepted2 = await apply(f2, await f2.plan()); assert.equal((await settle(f2.supervisor, accepted2.operationId)).state, 'COMMITTED');
});

test('denied confirmation consumes the plan once, rejects Web booleans and never prepares', async t => {
  const f = await setup(t, { confirm: async () => false }); const plan = await f.plan();
  await assert.rejects(f.supervisor.apply({ planId: plan.planId, planDigest: plan.planDigest, ownerId: 'owner-a', requestId: 'web-boolean', confirm: true }), code('E_INPUT'));
  const accepted = await apply(f, plan); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'ABORTED'); assert.equal(status.error.code, 'E_CONFIRMATION_REQUIRED'); assert.equal(status.effectState, 'none'); assert(!f.adapter.calls.includes('prepare'));
  await assert.rejects(apply(f, plan, 'different-request'), code('E_PLAN_CONSUMED'));
});

test('request idempotency survives reconstruction; conflicting payload and new request are refused', async t => {
  let confirmations = 0; const f = await setup(t, { confirm: async () => { confirmations++; return true; } }); const plan = await f.plan(); const [one, two] = await Promise.all([apply(f, plan), apply(f, plan)]); assert.equal(one.operationId, two.operationId);
  await settle(f.supervisor, one.operationId); const fresh = new Supervisor({ adapter: f.adapter, stateDirectory: f.stateDirectory, confirm: async () => assert.fail('No replay'), clock: f.clock }); const prior = await fresh.apply({ planId: plan.planId, planDigest: plan.planDigest, ownerId: 'owner-a', requestId: 'request-a' }); assert.equal(prior.operationId, one.operationId);
  await assert.rejects(fresh.apply({ planId: plan.planId, planDigest: hash('different-plan'), ownerId: 'owner-a', requestId: 'request-a' }), code('E_IDEMPOTENCY_CONFLICT')); await assert.rejects(apply(f, plan, 'request-b'), code('E_PLAN_CONSUMED')); assert.equal(confirmations, 1);
});

test('owner-bound status, cancel and apply prevent cross-owner use', async t => {
  const gate = deferred(); const f = await setup(t, { confirm: async () => { await gate.promise; return false; } }); const plan = await f.plan();
  await assert.rejects(f.supervisor.apply({ planId: plan.planId, planDigest: plan.planDigest, requestId: 'foreign', ownerId: 'owner-b' }), code('E_PERMISSION_DENIED'));
  const accepted = await apply(f, plan); await assert.rejects(f.supervisor.status(accepted.operationId, { ownerId: 'owner-b' }), code('E_PERMISSION_DENIED')); await assert.rejects(f.supervisor.cancel({ operationId: accepted.operationId, ownerId: 'owner-b' }), code('E_PERMISSION_DENIED')); gate.resolve(); await settle(f.supervisor, accepted.operationId);
});

test('single operation and exclusive executor prohibit competing starts across supervisor instances', async t => {
  const gate = deferred(); const f = await setup(t, { confirm: async () => { await gate.promise; return false; } }); const plan = await f.plan(); const another = await f.plan(); const accepted = await apply(f, plan);
  await assert.rejects(apply(f, another, 'another'), code('E_UPDATE_BUSY'));
  const reader = new Supervisor({ adapter: f.adapter, stateDirectory: f.stateDirectory, clock: f.clock }); const current = await reader.status(accepted.operationId, { ownerId: 'owner-a' }); assert.equal(current.state, 'PLANNED'); assert.equal(current.executorState, 'external-or-unreconciled'); gate.resolve(); await settle(f.supervisor, accepted.operationId);
});

test('missing resources require a separate acquisition and do not prompt or prepare', async t => {
  const f = await setup(t, { confirm: async () => assert.fail('Missing resource must not prompt') }); f.adapter.resourceReady = false; const plan = await f.plan(); assert.equal(plan.executionReadiness, 'needs-acquisition'); await assert.rejects(apply(f, plan), code('E_RUNTIME_NOT_READY')); assert(!f.adapter.calls.includes('prepare'));
});

test('journal publication failure prevents confirmation and prepare', async t => {
  const f = await setup(t, { confirm: async () => assert.fail('Journal must be durable before confirmation') }); const plan = await f.plan();
  await rename(path.join(f.stateDirectory, 'journal.json'), path.join(f.stateDirectory, 'saved.json')); await mkdir(path.join(f.stateDirectory, 'journal.json'));
  await assert.rejects(apply(f, plan), code('E_JOURNAL_IO')); assert(!f.adapter.calls.includes('prepare'));
});

test('journal writer lock cannot be stolen and revision CAS does not overwrite a winner', async t => {
  const f = await setup(t); const journal = new JsonJournal(f.stateDirectory, { clock: f.clock }); const original = await journal.read(); await journal.transaction(data => { data.test = 'winner'; }, { expectedRevision: original.revision });
  await assert.rejects(journal.transaction(data => { data.test = 'loser'; }, { expectedRevision: original.revision }), code('E_CONFIG_CONFLICT')); assert.equal((await journal.read()).test, 'winner');
  await writeFile(path.join(f.stateDirectory, 'journal.lock'), 'stale-looking-lock'); await assert.rejects(journal.transaction(() => {}), code('E_UPDATE_BUSY')); assert.equal(await readFile(path.join(f.stateDirectory, 'journal.lock'), 'utf8'), 'stale-looking-lock');
});

test('failed durable handoff does not drain or stop the old host', async t => {
  const f = await setup(t); f.adapter.hooks.prepare = () => { throw new Error('secret://credential-must-not-leak'); }; const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId);
  assert.equal(status.state, 'RECOVERY_REQUIRED'); assert(!f.adapter.calls.includes('quiesce')); assert(!f.adapter.calls.includes('stopGracefully')); assert(!JSON.stringify(status).includes('secret://')); assert(!JSON.stringify(status).includes('credential-must'));
});

test('unsafe drain aborts and releases only its own staging while keeping original host', async t => {
  const f = await setup(t); f.adapter.hooks.quiesce = () => ({ safe: false, admissionClosed: true, tasksDrained: false, unsavedStateSafe: false }); const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId);
  assert.equal(status.state, 'ABORTED'); assert.equal(status.error.code, 'E_DRAIN_TIMEOUT'); assert.equal(status.effectState, 'none'); assert(f.adapter.calls.includes('cancel')); assert(!f.adapter.calls.includes('stopGracefully')); assert(!f.adapter.calls.includes('activate'));
});

test('old process exit proof including start time is required before activation or launch', async t => {
  const f = await setup(t); f.adapter.hooks.stopGracefully = ({ context }) => context.identities.map(p => ({ ...p, startTime: new Date(BASE_TIME + 1).toISOString(), exited: true, shutdownAcknowledged: true, exitCode: 0 }));
  const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'RECOVERY_REQUIRED'); assert.equal(status.error.code, 'E_OLD_PROCESS_ALIVE'); assert(!f.adapter.calls.includes('activate')); assert(!f.adapter.calls.includes('start'));
});

test('heap mismatch gracefully stops candidate and performs one owned CAS recovery with verified original launch', async t => {
  const f = await setup(t); const normalVerify = f.adapter.verify.bind(f.adapter); f.adapter.verify = async (id, context) => { const r = await normalVerify(id, context); return context.phase === 'candidate' ? { ...r, observedHeapLimitBytes: 64 * MiB } : r; };
  const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'ROLLED_BACK', JSON.stringify({status, calls: f.adapter.calls})); assert.equal(status.error.code, 'E_HEAP_TARGET_UNREACHED'); assert.equal(status.recoveryAttempts, 1); assert.equal(status.healthReceipt.actualOldSpaceArgMiB, 256);
  assert.equal(f.adapter.calls.filter(x => x === 'rollbackOwnedChange').length, 1); assert.equal(f.adapter.calls.filter(x => x === 'start').length, 2); assert.equal(f.adapter.config.revision, 9); assert.equal(f.adapter.config.runtimeId, 'current'); assert.equal(await readFile(f.adapter.businessFile, 'utf8'), 'sessions, credentials and completed tool effects must survive');
});

test('HTTP alone, stale receipts, foreign nonce, isolate and runtime identity never commit', async t => {
  for (const mutate of [r => ({ httpStatus: 200 }), r => ({ ...r, bootNonce: 'replayed-nonce' }), r => ({ ...r, hostRunId: 'old-host' }), r => ({ ...r, runtimeDigest: hash('foreign') }), r => ({ ...r, launchConfigDigest: hash('foreign-config') }), r => ({ ...r, mainIsolate: { isMainThread: false, threadId: 1 } }), r => ({ ...r, authentication: { ok: false } }), r => ({ ...r, stableWindowMs: 29_999 }), r => ({ ...r, actualOldSpaceArgMiB: 256 }), r => ({ ...r, issuedAt: new Date(BASE_TIME - 1).toISOString() })]) {
    const f = await setup(t); const normalVerify = f.adapter.verify.bind(f.adapter); f.adapter.verify = async (id, context) => { const receipt = await normalVerify(id, context); return context.phase === 'candidate' ? mutate(receipt) : receipt; };
    const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'ROLLED_BACK', JSON.stringify({status, calls: f.adapter.calls})); assert.equal(status.recoveryAttempts, 1);
  }
});

test('rollback CAS conflict preserves a later user change and blocks all new operations', async t => {
  const f = await setup(t); const normalVerify = f.adapter.verify.bind(f.adapter); f.adapter.verify = async (id, context) => { const receipt = await normalVerify(id, context); if (context.phase === 'candidate') { f.adapter.config.revision++; f.adapter.config.oldSpace = { mode: 'explicit', limitMiB: 32768 }; await f.adapter.save(); return { ...receipt, observedHeapLimitBytes: 1 }; } return receipt; };
  const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'RECOVERY_REQUIRED'); assert.equal(status.error.code, 'E_ROLLBACK_CONFLICT'); assert.equal(f.adapter.config.oldSpace.limitMiB, 32768); assert.equal(f.adapter.calls.filter(x => x === 'rollbackOwnedChange').length, 1); assert.equal(f.adapter.calls.filter(x => x === 'start').length, 1);
  await assert.rejects(f.plan(), code('E_UPDATE_BUSY'));
});

test('candidate that cannot prove exit never restores configuration or launches another writer', async t => {
  const f = await setup(t); const normalVerify = f.adapter.verify.bind(f.adapter); f.adapter.verify = async (id, context) => ({ ...(await normalVerify(id, context)), observedHeapLimitBytes: 1 });
  f.adapter.hooks.stopGracefully = ({ context }) => context.phase === 'candidate' ? [] : undefined;
  const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'RECOVERY_REQUIRED'); assert(!f.adapter.calls.includes('rollbackOwnedChange')); assert.equal(f.adapter.calls.filter(x => x === 'start').length, 1);
});

test('lost activation reply is unknown; no activation replay, launch or rollback', async t => {
  const f = await setup(t); f.adapter.hooks.afterActivate = () => { throw new Error('connection lost after actual CAS'); }; const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId);
  assert.equal(status.state, 'RECOVERY_REQUIRED'); assert.equal(status.effectState, 'unknown'); assert.equal(f.adapter.config.runtimeId, 'candidate'); assert.equal(f.adapter.calls.filter(x => x === 'activate').length, 1); assert(!f.adapter.calls.includes('start')); assert(!f.adapter.calls.includes('rollbackOwnedChange'));
  assert.equal((await apply(f, (await new JsonJournal(f.stateDirectory).read()).operations[accepted.operationId].plan)).operationId, accepted.operationId);
});

test('lost start reply leaves one launch intent and never starts a second host', async t => {
  const f = await setup(t); f.adapter.hooks.start = () => { throw new Error('launch may already have happened'); }; const accepted = await apply(f, await f.plan()); await waitCall(f.adapter, 'start'); const status = await settle(f.supervisor, accepted.operationId);
  assert.equal(status.state, 'RECOVERY_REQUIRED'); assert.equal(status.pendingAction.method, 'start'); assert.equal(f.adapter.calls.filter(x => x === 'start').length, 1); assert(!f.adapter.calls.includes('rollbackOwnedChange'));
  const restored = new Supervisor({ adapter: f.adapter, stateDirectory: f.stateDirectory, confirm: async () => assert.fail('Must not reauthorize pending effect'), clock: f.clock }); assert.equal((await restored.status(accepted.operationId, { ownerId: 'owner-a' })).state, 'RECOVERY_REQUIRED'); assert.equal(f.adapter.calls.filter(x => x === 'start').length, 1);
});

test('cancel is revision guarded and cannot resurrect terminal operation', async t => {
  const gate = deferred(); const f = await setup(t, { confirm: async () => { await gate.promise; return true; } }); const accepted = await apply(f, await f.plan()); const initial = await f.supervisor.status(accepted.operationId, { ownerId: 'owner-a' });
  await assert.rejects(f.supervisor.cancel(accepted.operationId, { ownerId: 'owner-a', expectedStateRevision: initial.stateRevision + 1 }), code('E_CONFIG_CONFLICT'));
  const cancelled = await f.supervisor.cancel(accepted.operationId, { ownerId: 'owner-a', expectedStateRevision: initial.stateRevision }); assert.equal(cancelled.cancelRequested, true); assert.equal(cancelled.canCancel, false); gate.resolve(); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'ABORTED'); assert(!f.adapter.calls.includes('prepare')); await assert.rejects(f.supervisor.cancel(accepted.operationId), code('E_CANCEL_NOT_ALLOWED'));
});

test('journal write failure after handoff cannot advance to quiescence', async t => {
  const f = await setup(t); const normalPrepare = f.adapter.prepare.bind(f.adapter); f.adapter.prepare = async (...args) => { const handoff = await normalPrepare(...args); await writeFile(path.join(f.stateDirectory, 'journal.lock'), 'injected-write-failure'); return handoff; };
  const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'RECOVERY_REQUIRED'); assert.equal(status.effectState, 'unknown'); assert(!f.adapter.calls.includes('quiesce')); assert(!f.adapter.calls.includes('stopGracefully'));
});

test('journal retains active recovery records beyond cleanup windows and caps pending plans', async t => {
  const f = await setup(t); const journal = new JsonJournal(f.stateDirectory, { clock: f.clock });
  for (let i = 0; i < 128; i++) await journal.transaction(data => { data.plans['plan-' + i] = { plan: { expiresAt: new Date(BASE_TIME + 300_000).toISOString() }, operationId: null }; });
  await assert.rejects(f.plan(), code('E_RATE_LIMIT')); f.advance(300_001); const plan = await f.plan(); assert.equal(plan.ownerId, 'owner-a');
  f.adapter.hooks.start = () => { throw new Error('unknown effect requires retained recovery'); }; const accepted = await apply(f, plan); assert.equal((await settle(f.supervisor, accepted.operationId)).state, 'RECOVERY_REQUIRED');
  f.advance(31 * 24 * 60 * 60 * 1000); await journal.transaction(() => {}); const retained = await journal.read(); assert.equal(retained.operations[accepted.operationId].state, 'RECOVERY_REQUIRED'); assert.equal(retained.activeOperationId, accepted.operationId); assert((await readdir(f.stateDirectory)).includes('reserve-' + accepted.operationId));
});

test('cancel while native confirmation is pending settles without waiting for that callback', async t => {
  const gate = deferred(); const f = await setup(t, { confirm: async () => { await gate.promise; return true; } }); const accepted = await apply(f, await f.plan());
  const status = await f.supervisor.status(accepted.operationId, { ownerId: 'owner-a' }); await f.supervisor.cancel(accepted.operationId, { ownerId: 'owner-a', expectedStateRevision: status.stateRevision });
  const aborted = await settle(f.supervisor, accepted.operationId); assert.equal(aborted.state, 'ABORTED'); assert.equal(aborted.error.code, 'E_CANCELLED'); assert(!f.adapter.calls.includes('prepare')); gate.resolve(); await immediate(); assert(!f.adapter.calls.includes('prepare'));
});

test('malformed start after-evidence cannot assert no effect or trigger another launch', async t => {
  const f = await setup(t); f.adapter.hooks.start = ({ id, context }) => ({ operationId: id, launchAttemptId: context.launchAttemptId, bootNonce: context.bootNonce, hostRunId: '../malformed', pid: 9999, startTime: new Date(f.clock()).toISOString() });
  const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'RECOVERY_REQUIRED'); assert.equal(status.pendingAction.method, 'start'); assert.equal(f.adapter.calls.filter(name => name === 'start').length, 1); assert(!f.adapter.calls.includes('rollbackOwnedChange'));
});

test('resource changes during drain invalidate the plan before stopping the original host', async t => {
  const f = await setup(t); f.adapter.hooks.quiesce = () => { f.adapter.resourceReady = false; }; const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId);
  assert.equal(status.state, 'ABORTED'); assert.equal(status.error.code, 'E_PLAN_STALE'); assert(!f.adapter.calls.includes('stopGracefully')); assert(!f.adapter.calls.includes('activate'));
});

test('recovery failing its own health window freezes after one recovery and never loops', async t => {
  const f = await setup(t); const normalVerify = f.adapter.verify.bind(f.adapter); f.adapter.verify = async (id, context) => ({ ...(await normalVerify(id, context)), observedHeapLimitBytes: 1 });
  const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'RECOVERY_REQUIRED'); assert.equal(status.recoveryAttempts, 1); assert.equal(f.adapter.calls.filter(name => name === 'rollbackOwnedChange').length, 1); assert.equal(f.adapter.calls.filter(name => name === 'start').length, 2);
});

test('cancel after activation converges to the single recovery without starting a candidate', async t => {
  const f = await setup(t); f.adapter.hooks.afterActivate = async ({ id }) => { await f.supervisor.cancel(id, { ownerId: 'owner-a' }); };
  const accepted = await apply(f, await f.plan()); const status = await settle(f.supervisor, accepted.operationId); assert.equal(status.state, 'ROLLED_BACK', JSON.stringify({status, calls: f.adapter.calls})); assert.equal(status.recoveryAttempts, 1); assert.equal(f.adapter.calls.filter(name => name === 'start').length, 1); assert.equal(f.adapter.config.runtimeId, 'current');
});

test('persisted plan tampering fails closed before status, confirmation or native mutation', async t => {
  const f = await setup(t); f.adapter.hooks.afterActivate = () => { throw new Error('unknown activation outcome'); }; const accepted = await apply(f, await f.plan()); await settle(f.supervisor, accepted.operationId);
  const file = path.join(f.stateDirectory, 'journal.json'); const data = JSON.parse(await readFile(file, 'utf8')); data.operations[accepted.operationId].plan.target.oldSpace.limitMiB = 32768; await writeFile(file, JSON.stringify(data));
  const restored = new Supervisor({ adapter: f.adapter, stateDirectory: f.stateDirectory, clock: f.clock }); await assert.rejects(restored.status(accepted.operationId, { ownerId: 'owner-a' }), code('E_JOURNAL_IO')); assert.equal(f.adapter.calls.filter(name => name === 'activate').length, 1);
});

test('authenticated terminal reconciliation releases only the exact proved quiescent executor lease', async t => {
  const f = await setup(t); const plan = await f.plan(); const accepted = await apply(f, plan); const committed = await settle(f.supervisor, accepted.operationId); assert.equal(committed.state, 'COMMITTED');
  const journal = new JsonJournal(f.stateDirectory, { clock: f.clock });
  // Simulate a crash at VERIFYING with all durable launch/effect evidence intact.
  // This fixture explicitly acquires a new matching executor lease; no stale lock
  // is stolen. Reconciliation may read evidence only, never perform a mutation.
  for (let i = 0; i < 50; i++) { if (!(await readdir(f.stateDirectory)).includes('executor.lock')) break; await immediate(); }
  await journal.acquireExecutor(accepted.operationId, plan.planDigest); await journal.transaction(data => { const op = data.operations[accepted.operationId]; op.state = 'VERIFYING'; op.healthReceipt = null; op.pendingAction = { method: 'verify', intentId: 'interrupted', at: new Date(f.clock()).toISOString() }; data.activeOperationId = accepted.operationId; });
  const op = (await journal.read()).operations[accepted.operationId]; const attempt = f.adapter.operations.get(accepted.operationId).attempts.get('candidate');
  let queried = 0; const before = [...f.adapter.calls]; f.adapter.status = async () => { queried++; return { schemaVersion: 1, authenticatedProof: true, operationId: accepted.operationId, ownerId: 'owner-a', installId: op.installId, planDigest: plan.planDigest, state: 'COMMITTED', executorQuiescent: true, executorLeaseId: journal.leaseToken, maintenanceLockReleased: true, healthReceipt: { ...committed.healthReceipt, bootNonce: attempt.bootNonce } }; };
  const restored = new Supervisor({ adapter: f.adapter, stateDirectory: f.stateDirectory, clock: f.clock }); const reconciled = await restored.status(accepted.operationId, { ownerId: 'owner-a' }); assert.equal(reconciled.state, 'COMMITTED'); assert.equal(queried, 1); assert.deepEqual(f.adapter.calls, before); assert(!(await readdir(f.stateDirectory)).includes('executor.lock'));
  assert.equal((await apply(f, plan)).operationId, accepted.operationId);
});

test('foreign or incomplete terminal status cannot free a lease or replay an effect', async t => {
  const f = await setup(t); f.adapter.hooks.start = () => { throw new Error('unknown process effect'); }; const plan = await f.plan(); const accepted = await apply(f, plan);
  // Wait for the injected effect before polling the concurrently replaced journal.
  // RECOVERY_REQUIRED alone can also report an earlier journal-read failure.
  await waitCall(f.adapter, 'start'); const failed = await settle(f.supervisor, accepted.operationId); assert.equal(failed.state, 'RECOVERY_REQUIRED'); assert.equal(failed.pendingAction.method, 'start');
  const journal = new JsonJournal(f.stateDirectory); const lease = await journal.executorLease(); assert(lease); f.adapter.status = async () => ({ schemaVersion: 1, authenticatedProof: true, operationId: accepted.operationId, ownerId: 'other-owner', installId: plan.installId, planDigest: plan.planDigest, state: 'ABORTED', executorQuiescent: true, executorLeaseId: lease.token, maintenanceLockReleased: true, activated: false, originalHostAlive: true, originalHostRunId: plan.sourceHostRunId });
  const restored = new Supervisor({ adapter: f.adapter, stateDirectory: f.stateDirectory, clock: f.clock }); const status = await restored.status(accepted.operationId, { ownerId: 'owner-a' }); assert.equal(status.state, 'RECOVERY_REQUIRED'); assert.equal((await journal.executorLease()).token, lease.token); assert.equal(f.adapter.calls.filter(name => name === 'start').length, 1);
});

// Native E2E fixture: actual isolated Node child, V8 heap reading, IPC and exit.
// It is not DSH, Electron, a production runtime bridge or a desktop auth test.
const CHILD_SOURCE = [
  "import v8 from 'node:v8';",
  "import { isMainThread, threadId } from 'node:worker_threads';",
  'const startTime = new Date().toISOString();',
  "process.on('message', message => {",
  "  if (message.type === 'shutdown') process.send({ type: 'shutdown-ack' }, () => process.exit(0));",
  "  if (message.type === 'health') process.send({ type: 'health', nonce: message.nonce, pid: process.pid, startTime, isMainThread, threadId, heap: v8.getHeapStatistics().heap_size_limit, versions: { node: process.versions.node, v8: process.versions.v8 }, oldSpaceMiB: Number(process.execArgv.find(a => a.startsWith('--max-old-space-size=')).split('=')[1]) });",
  '});',
  "process.send({ type: 'ready', pid: process.pid, startTime });"
].join('\n');
function message(child, type, send) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('Native fixture IPC timeout')), 5_000);
    function finish(error, value) { clearTimeout(timer); child.off('message', received); child.off('error', errored); child.off('exit', exited); error ? reject(error) : resolve(value); }
    function received(value) { if (value.type === type) finish(null, value); }
    function errored(error) { finish(error); }
    function exited() { finish(new Error('Native fixture exited before receipt')); }
    child.on('message', received); child.once('error', errored); child.once('exit', exited); send?.();
  });
}
class NativeFixtureAdapter extends FixtureAdapter {
  children = [];
  async spawnFixture(limitMiB) {
    const child = spawn(process.execPath, ['--input-type=module', '--max-old-space-size=' + limitMiB, '-e', CHILD_SOURCE], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true, shell: false }); this.children.push(child);
    const ready = await message(child, 'ready'); return { child, ready };
  }
  async prepare(plan, grant) { const receipt = await super.prepare(plan, grant); await writeFile(path.join(this.directory, 'native-maintenance.lock'), canonical({ operationId: grant.operationId }), { flag: 'wx' }); return receipt; }
  async stopGracefully(id, context) {
    await this.call('stopGracefully', { id, context }); const receipts = [];
    for (const identity of context.identities) {
      const child = this.children.find(child => child.pid === identity.pid); assert(child, 'Only a known owned fixture child may be stopped'); assert.equal(child.exitCode, null);
      const exited = once(child, 'exit'); await message(child, 'shutdown-ack', () => child.send({ type: 'shutdown' })); const [exitCode] = await exited;
      receipts.push({ hostRunId: identity.hostRunId, pid: identity.pid, startTime: identity.startTime, exited: true, shutdownAcknowledged: true, exitCode });
    }
    return receipts;
  }
  async start(id, context) {
    await this.call('start', { id, context }); const limitMiB = this.config.oldSpace.mode === 'explicit' ? this.config.oldSpace.limitMiB : 256;
    const { child, ready } = await this.spawnFixture(limitMiB); const attempt = { operationId: id, launchAttemptId: context.launchAttemptId, bootNonce: context.bootNonce, hostRunId: 'native-' + (++this.sequence), pid: ready.pid, startTime: ready.startTime };
    this.operations.get(id).attempts.set(context.phase, { ...attempt, child }); return attempt;
  }
  async verify(id, context) {
    await this.call('verify', { id, context }); const { child, ...attempt } = this.operations.get(id).attempts.get(context.phase);
    const started = Date.now(); const first = await message(child, 'health', () => child.send({ type: 'health', nonce: context.bootNonce })); assert.equal(first.nonce, context.bootNonce);
    await delay(30_000); const actual = await message(child, 'health', () => child.send({ type: 'health', nonce: context.bootNonce })); assert.equal(actual.nonce, context.bootNonce); assert.equal(child.exitCode, null);
    await rm(path.join(this.directory, 'native-maintenance.lock'));
    return { schemaVersion: 1, ...attempt, installGeneration: this.config.generation, runtimeDigest: hash('runtime-' + this.config.runtimeId), launchConfigDigest: hash(this.config), mainIsolate: { isMainThread: actual.isMainThread, threadId: actual.threadId }, actualOldSpaceArgMiB: actual.oldSpaceMiB,
      observedHeapLimitBytes: actual.heap, nodeVersion: actual.versions.node, v8Version: actual.versions.v8, electronVersion: null, ipcProtocol: 1, desktopReady: true, authentication: { ok: true }, stableWindowMs: Date.now() - started, issuedAt: new Date().toISOString(), authenticatedProof: true, maintenanceLockReleased: true };
  }
  async cleanup() {
    for (const child of this.children) if (child.exitCode === null && child.connected) { const exited = once(child, 'exit'); child.send({ type: 'shutdown' }); await exited; }
  }
}

test('native isolated fixture proves real old exit, new IPC nonce and V8 heap over a real 30-second window', { timeout: 90_000 }, async t => {
  const f = await setup(t, { clock: Date.now }); const adapter = await new NativeFixtureAdapter(path.join(f.root, 'native'), Date.now).init(); adapter.stateDirectory = f.stateDirectory;
  t.after(async () => { await adapter.cleanup(); }); const original = await adapter.spawnFixture(256); adapter.oldProcess = { pid: original.ready.pid, startTime: original.ready.startTime };
  const supervisor = new Supervisor({ adapter, stateDirectory: f.stateDirectory, confirm: async plan => { assert.equal(plan.recovery.automaticAttempts, 1); return true; } }); const observation = await supervisor.inspect(); const plan = await supervisor.plan({ target, observationFingerprint: observation.observationFingerprint, ownerId: 'owner-a' });
  const accepted = await supervisor.apply({ planId: plan.planId, planDigest: plan.planDigest, requestId: 'native-fixture', ownerId: 'owner-a' });
  let status; const deadline = Date.now() + 60_000; do { status = await supervisor.status(accepted.operationId, { ownerId: 'owner-a' }); if (FINAL.has(status.state)) break; await delay(50); } while (Date.now() < deadline);
  assert.equal(status.state, 'COMMITTED'); assert.equal(original.child.exitCode, 0); assert.notEqual(status.healthReceipt.pid, original.ready.pid); assert.equal(status.healthReceipt.actualOldSpaceArgMiB, 512); assert(status.healthReceipt.observedHeapLimitBytes >= 512 * MiB); assert(status.healthReceipt.stableWindowMs >= 30_000);
  assert.equal(adapter.calls.filter(name => name === 'start').length, 1); assert.equal(await readFile(adapter.businessFile, 'utf8'), 'sessions, credentials and completed tool effects must survive');
});
