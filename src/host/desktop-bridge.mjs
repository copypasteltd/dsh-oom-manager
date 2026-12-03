import { randomUUID } from 'node:crypto';
import { createCooperativeDesktopAdapter } from '../../integration/desktop/cooperative-adapter.mjs';
import { digest, canonical, sha256, expected, oldSpace, runtimeId } from '../../integration/desktop/protocol.mjs';
import { OomError, integer } from '../shared/errors.mjs';
import { launchTarget } from '../shared/config.mjs';

const PLAN_TTL_MS = 300000;
function record(value, keys) {
  try {
    if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw 0;
    for (const key of Reflect.ownKeys(value)) { const d = Object.getOwnPropertyDescriptor(value, key); if (typeof key !== 'string' || !keys.includes(key) || !d.enumerable || !Object.hasOwn(d, 'value')) throw 0; }
    return value;
  } catch { throw new OomError('E_INPUT', 'Invalid desktop request'); }
}
function identifier(value, label = 'identifier') { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) throw new OomError('E_INPUT', 'Invalid ' + label); return value; }
function owner(value) { try { return identifier(value, 'owner ID'); } catch { throw new OomError('E_PERMISSION_DENIED', 'An authenticated owner is required'); } }
function fingerprint(value) { if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new OomError('E_INPUT', 'Invalid plan fingerprint'); return value; }
function freeze(value) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
function normalizedConfig(input, generation) {
  record(input, ['schemaVersion', 'generation', 'revision', 'runtimeId', 'oldSpace']);
  if (input.schemaVersion !== 1 || input.generation !== generation) throw new OomError('E_BRIDGE', 'Invalid Desktop configuration identity');
  integer(input.revision, 0, Number.MAX_SAFE_INTEGER, 'launch revision');
  return { schemaVersion: 1, generation, revision: input.revision, runtimeId: runtimeId(input.runtimeId), oldSpace: oldSpace(input.oldSpace, { preserve: false }) };
}
function launchReport(input, generation) {
  record(input, ['config', 'expected', 'source']);
  if (!['default', 'file'].includes(input.source)) throw new OomError('E_BRIDGE', 'Invalid Desktop configuration source');
  const wanted = expected(input.expected), config = normalizedConfig(input.config, generation);
  if (wanted.generation !== generation || wanted.revision !== config.revision) throw new OomError('E_BRIDGE', 'Invalid Desktop revision');
  return { config, expected: wanted };
}
function runtimeReport(input, adapterCapabilities = {}) {
  try {
    record(input, ['capabilities', 'generation', 'launchConfig', 'activeLaunch', 'runtimes']); const generation = fingerprint(input.generation);
    const runtimeDefault = adapterCapabilities.runtimeDefault === true || input.capabilities?.runtimeDefault === true;
    const launchConfig = launchReport(input.launchConfig, generation);
    if (launchConfig.config.oldSpace.mode === 'runtime-default' && !runtimeDefault) throw 0;
    if (!Array.isArray(input.runtimes) || input.runtimes.length < 1 || input.runtimes.length > 2) throw 0;
    const ids = new Set();
    const runtimes = input.runtimes.map(value => {
      record(value, ['runtimeId', 'runtimeDigest', 'engine', 'nodeVersion', 'physicalRuntime']); const selected = runtimeId(value.runtimeId);
      if (ids.has(selected) || value.physicalRuntime !== true || value.engine !== (selected === 'packaged-node' ? 'node' : 'electron-node')) throw 0; ids.add(selected);
      if (typeof value.nodeVersion !== 'string' || !/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?$/.test(value.nodeVersion) || value.nodeVersion.length > 64) throw 0;
      return { runtimeId: selected, runtimeDigest: fingerprint(value.runtimeDigest), engine: value.engine, nodeVersion: value.nodeVersion, physicalRuntime: true };
    });
    if (!ids.has(launchConfig.config.runtimeId)) throw 0; let activeLaunch = null;
    if (input.activeLaunch != null) {
      const value = record(input.activeLaunch, ['runtimeId', 'runtimeDigest', 'oldSpace', 'nodeVersion', 'generation', 'launchRevision']);
      activeLaunch = { runtimeId: runtimeId(value.runtimeId), runtimeDigest: fingerprint(value.runtimeDigest), oldSpace: oldSpace(value.oldSpace, { preserve: false }), generation: fingerprint(value.generation), launchRevision: integer(value.launchRevision, 0, Number.MAX_SAFE_INTEGER, 'active launch revision') };
    }
    return { generation, launchConfig, runtimes, activeLaunch, capabilities: { runtimeDefault } };
  } catch { throw new OomError('E_BRIDGE', 'Desktop returned an invalid runtime report'); }
}
function safeCode(error) { try { return typeof error?.code === 'string' && /^E_[A-Z_]{1,48}$/.test(error.code) ? error.code : 'E_BRIDGE'; } catch { return 'E_BRIDGE'; } }

export class DesktopBridgeFacade {
  constructor({ adapter = createCooperativeDesktopAdapter(), clock = () => Date.now() } = {}) {
    this.adapter = adapter; this.clock = clock; this.plans = new Map(); this.operations = new Map(); this.requests = new Map(); this.cache = null; this.cacheAt = null; this.reading = null; this.busy = false; this.closed = false; this.uncertain = false; this.nativePending = false; this.helperPrepared = false;
  }
  assertOpen() { if (this.closed) throw new OomError('E_DISPOSED', 'Desktop bridge is stopped'); }
  assertConfigurable() { this.assertOpen(); if (this.uncertain) throw new OomError('E_EFFECT_UNKNOWN', 'A previous native configuration outcome is unknown; inspect Desktop settings before reconnecting', { effectState: 'unknown', recovery: 'manual' }); if (this.helperPrepared) throw new OomError('E_HELPER_BUSY', 'A native restart helper is already prepared; quit normally or inspect Desktop recovery'); if (this.busy) throw new OomError('E_BRIDGE_BUSY', 'Another native confirmation is pending'); }
  async raw(refresh = false) {
    this.assertOpen();
    const adapterCapabilities = this.adapter.capabilities?.() ?? {};
    if (this.adapter.capabilities && adapterCapabilities.connected !== true) throw new OomError('E_BRIDGE_UNAVAILABLE', 'The owned Desktop bridge is disconnected');
    if (this.nativePending) { if (!refresh && this.cache) return structuredClone(this.cache); throw new OomError('E_BRIDGE_BUSY', 'Native confirmation is pending'); }
    if (this.reading) return structuredClone(await this.reading);
    const now = this.clock();
    if (!refresh && this.cache && now >= this.cacheAt && now - this.cacheAt < 5000) return structuredClone(this.cache);
    const work = (async () => { const report = runtimeReport(await this.adapter.inspectRuntime(), adapterCapabilities); this.assertOpen(); this.cache = freeze(report); this.cacheAt = this.clock(); return report; })();
    this.reading = work;
    try { return structuredClone(await work); } finally { if (this.reading === work) this.reading = null; }
  }
  fingerprint(report) { return digest({ generation: report.generation, expected: report.launchConfig.expected, runtimes: report.runtimes, runtimeDefault: report.capabilities.runtimeDefault }); }
  async capabilities() {
    const r = await this.raw(), configurable = !this.uncertain && !this.helperPrepared;
    return { protocolVersion: 1, adapterId: 'local-rc5-next-launch', adapterVersion: '1', installGeneration: r.generation, canInspect: true, canPlan: configurable, canAcquireRuntime: false, canApplyLaunchConfig: configurable, canSwitchRuntime: false, canSelectRuntimeNextLaunch: configurable, canRestartSafely: false, canPrepareNormalRestart: configurable && typeof this.adapter.requestNativeApply === 'function', canPrepareRestart: configurable && typeof this.adapter.requestNativeApply === 'function', supportsRuntimeDefault: r.capabilities.runtimeDefault, runtimeDefault: r.capabilities.runtimeDefault, canConfigureNextLaunch: configurable, canRollbackOwnedChange: false, operationDurability: 'host-session', idempotencyScope: 'host-session', nativeGrantReusable: false, runtimes: r.runtimes.map(x => ({ id: x.runtimeId, label: x.engine === 'node' ? 'Packaged ordinary Node' : 'Packaged Electron Node mode', engine: x.engine })), reasons: [{ capability: 'transactional-restart', code: 'E_MANUAL_RESTART_REQUIRED', detail: 'Native desktop confirmation saves next-launch settings. Save work and quit Desktop normally to apply; full transactional restart and automatic rollback are not available.' }, ...(this.uncertain ? [{ capability: 'launch-management', code: 'E_EFFECT_UNKNOWN', detail: 'Native configuration outcome is unknown. Inspect Desktop settings before reconnecting; a lost native response is never replayed automatically.' }] : [])] };
  }
  async inspect() {
    const r = await this.raw(), active = r.activeLaunch, target = r.launchConfig.config;
    return { installId: 'local-desktop', observationFingerprint: this.fingerprint(r), launchConfig: { revision: target.revision, digest: r.launchConfig.expected.digest }, verification: !active ? 'unverified' : active.generation === r.generation && active.launchRevision === target.revision && active.runtimeId === target.runtimeId && digest(active.oldSpace) === digest(target.oldSpace) ? 'unverified' : 'pending-restart', target };
  }
  validatePlan(entry, input) {
    const p = entry?.plan;
    if (!p || p.ownerId !== input.ownerId || p.planDigest !== input.planDigest) throw new OomError('E_PLAN_STALE', 'Unknown or changed plan', { recovery: 'replan' });
    const { planDigest, ...body } = p; if (digest(body) !== planDigest) throw new OomError('E_PLAN_STALE', 'Immutable plan digest changed', { recovery: 'replan' });
    const now = this.clock(), created = Date.parse(p.createdAt), expires = Date.parse(p.expiresAt);
    if (!Number.isFinite(now) || !Number.isFinite(created) || !Number.isFinite(expires) || expires - created !== PLAN_TTL_MS || now < created || now >= expires) throw new OomError('E_PLAN_EXPIRED', 'Plan expired or clock changed', { recovery: 'replan' });
    return p;
  }
  async plan(input) {
    record(input, ['target', 'observationFingerprint', 'ownerId']); const ownerId = owner(input.ownerId), observationFingerprint = fingerprint(input.observationFingerprint);
    record(input.target, ['runtime', 'oldSpace']); record(input.target.runtime, ['mode', 'runtimeId']); record(input.target.oldSpace, ['mode', 'limitMiB']);
    const target = launchTarget(input.target); this.assertConfigurable(); const r = await this.raw(true); this.assertConfigurable();
    if (observationFingerprint !== this.fingerprint(r)) throw new OomError('E_PLAN_STALE', 'Desktop settings changed; inspect again', { recovery: 'replan' });
    const selected = target.runtime.mode === 'select' ? target.runtime.runtimeId : r.launchConfig.config.runtimeId;
    if (!r.runtimes.some(x => x.runtimeId === selected)) throw new OomError('E_RUNTIME_UNSUPPORTED', 'Runtime is not in the packaged catalogue');
    if (target.oldSpace.mode === 'runtime-default' && !r.capabilities.runtimeDefault) throw new OomError('E_ADAPTER_UNSUPPORTED', 'This Desktop adapter does not support runtime-default heap policy');
    const now = this.clock(); for (const [key, entry] of this.plans) if (entry.consumed || Date.parse(entry.plan.expiresAt) <= now || now < Date.parse(entry.plan.createdAt)) this.plans.delete(key);
    if (this.plans.size >= 20) throw new OomError('E_RATE_LIMIT', 'Too many pending plans');
    const heap = target.oldSpace.mode === 'explicit' ? { mode: 'explicit', limitMiB: target.oldSpace.limitMiB } : { mode: target.oldSpace.mode };
    const resolvedHeap = heap.mode === 'preserve' ? r.launchConfig.config.oldSpace : heap;
    const plan = { schemaVersion: 1, planId: randomUUID(), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + PLAN_TTL_MS).toISOString(), ownerId, target, observationFingerprint: this.fingerprint(r), executionReadiness: 'ready', expected: r.launchConfig.expected, configure: { runtimeId: selected, oldSpace: heap }, effects: { launchConfigDiff: { before: r.launchConfig.config, after: { runtimeId: selected, oldSpace: resolvedHeap } }, affectedProcessRoles: ['desktop-host'], restartRequired: true }, operationDurability: 'host-session', idempotencyScope: 'host-session', nativeGrantReusable: false, warnings: [{ code: 'E_MANUAL_RESTART_REQUIRED', detail: 'Saves after native confirmation. Apply by quitting Desktop normally; current heap does not change.' }, { code: 'E_SESSION_ONLY_IDEMPOTENCY', detail: 'Operation history and request deduplication last only for this Host session. Native consent cannot be reused after reconnect.' }, ...(selected === 'packaged-electron' && resolvedHeap.mode === 'explicit' && resolvedHeap.limitMiB > 4096 ? [{ code: 'E_HEAP_TARGET_UNREACHED', detail: 'This Electron build may cap the actual V8 heap near 4 GiB even when a larger target is requested.' }] : [])] };
    plan.planDigest = digest(plan); this.plans.set(plan.planId, { plan: freeze(plan), consumed: false }); return structuredClone(plan);
  }
  async apply(input) {
    record(input, ['planId', 'planDigest', 'requestId', 'ownerId']); const wantedOwner = owner(input.ownerId); identifier(input.planId); fingerprint(input.planDigest);
    if (typeof input.requestId !== 'string' || !/^[A-Za-z0-9._-]{8,100}$/.test(input.requestId)) throw new OomError('E_INPUT', 'Invalid request ID');
    input = { planId: input.planId, planDigest: input.planDigest, requestId: input.requestId, ownerId: wantedOwner }; this.assertOpen();
    const key = digest({ ownerId: wantedOwner, requestId: input.requestId }), payloadDigest = digest(input), prior = this.requests.get(key);
    if (prior) { if (prior.digest !== payloadDigest) throw new OomError('E_IDEMPOTENCY_CONFLICT', 'Request ID already used'); if (prior.pending) return structuredClone(await prior.pending); return this.status(prior.id, { ownerId: wantedOwner }); }
    const entry = this.plans.get(input.planId), p = this.validatePlan(entry, input);
    if (entry.consumed) throw new OomError('E_PLAN_CONSUMED', 'Plan already submitted', { recovery: 'status' });
    this.assertConfigurable(); if (this.operations.size >= 100) throw new OomError('E_RATE_LIMIT', 'Operation history is full; reconnect before further changes');
    // Reserve before the first await: concurrent callers can neither inspect nor confirm twice.
    this.busy = true; entry.consumed = true; const reservation = { digest: payloadDigest, id: null, pending: null }; this.requests.set(key, reservation);
    const work = this.performApply(input, entry, p, reservation); reservation.pending = work;
    try { return structuredClone(await work); } catch (error) { if (!reservation.id) { this.requests.delete(key); entry.consumed = false; } throw error; }
    finally { reservation.pending = null; this.busy = false; }
  }
  async performApply(input, entry, p, reservation) {
    const current = await this.raw(true); this.assertOpen(); this.validatePlan(entry, input);
    if (this.fingerprint(current) !== p.observationFingerprint || digest(current.launchConfig.expected) !== digest(p.expected)) throw new OomError('E_PLAN_STALE', 'Desktop settings changed', { recovery: 'replan' });
    const op = { schemaVersion: 1, operationId: randomUUID(), planDigest: p.planDigest, state: 'AWAITING_NATIVE_CONFIRMATION', stateRevision: 1, canCancel: false, effectState: 'none', target: structuredClone(p.target), ownerId: input.ownerId, operationDurability: 'host-session', idempotencyScope: 'host-session', nativeConsent: 'pending', nativeGrantReusable: false };
    reservation.id = op.operationId; this.operations.set(op.operationId, op);
    this.nativePending = true;
    try {
      const result = await this.adapter.requestConfigure(structuredClone({ expected: p.expected, ...p.configure }));
      record(result, ['status', 'restartRequested', 'launchConfig']); if (result.status !== 'saved-for-next-start' || result.restartRequested !== false || result.launchConfig?.source !== 'file') throw new OomError('E_BRIDGE', 'Invalid Desktop configure result');
      const saved = launchReport(result.launchConfig, p.expected.generation), after = p.effects.launchConfigDiff.after;
      if (saved.expected.digest !== sha256(canonical(saved.config) + '\n') || saved.config.revision !== p.expected.revision + 1 || saved.config.runtimeId !== after.runtimeId || digest(saved.config.oldSpace) !== digest(after.oldSpace)) throw new OomError('E_BRIDGE', 'Desktop configuration receipt differs from the confirmed target');
      op.state = 'AWAITING_NORMAL_QUIT'; op.effectState = 'applied'; op.nativeConsent = 'confirmed'; op.result = { status: result.status, restartRequested: false, expected: freeze(saved.expected) };
    } catch (error) {
      const code = safeCode(error), denied = code === 'E_CONSENT_DENIED';
      op.state = denied ? 'ABORTED' : 'RECOVERY_REQUIRED'; op.effectState = denied ? 'none' : 'unknown'; op.nativeConsent = denied ? 'denied' : 'unknown'; if (!denied) this.uncertain = true;
      op.error = { code, message: 'Desktop confirmation or configuration update failed. Inspect settings before retrying.' };
    } finally { this.nativePending = false; this.cache = null; op.stateRevision++; }
    return structuredClone(op);
  }
  async prepareRestart(input) {
    record(input, ['operationId', 'expectedStateRevision', 'requestId', 'ownerId']);
    const ownerId = owner(input.ownerId); identifier(input.operationId); integer(input.expectedStateRevision, 1, Number.MAX_SAFE_INTEGER, 'state revision');
    if (typeof input.requestId !== 'string' || !/^[A-Za-z0-9._-]{8,100}$/.test(input.requestId)) throw new OomError('E_INPUT', 'Invalid request ID');
    input = { operationId: input.operationId, expectedStateRevision: input.expectedStateRevision, requestId: input.requestId, ownerId }; this.assertOpen();
    const key = digest({ ownerId, requestId: input.requestId }), payloadDigest = digest({ method: 'prepareRestart', ...input }), prior = this.requests.get(key);
    if (prior) { if (prior.digest !== payloadDigest) throw new OomError('E_IDEMPOTENCY_CONFLICT', 'Request ID already used'); if (prior.pending) return structuredClone(await prior.pending); return structuredClone(prior.result); }
    const op = this.operations.get(input.operationId);
    if (!op || op.ownerId !== ownerId) throw new OomError('E_PERMISSION_DENIED', 'Unknown operation for this owner');
    this.assertConfigurable();
    if (op.state !== 'AWAITING_NORMAL_QUIT' || op.effectState !== 'applied' || op.nativeConsent !== 'confirmed') throw new OomError('E_STATE_CONFLICT', 'Only a saved next-launch configuration can prepare a restart helper', { recovery: 'status' });
    if (op.stateRevision !== input.expectedStateRevision) throw new OomError('E_STATE_CONFLICT', 'Operation state changed; reload status', { recovery: 'status' });
    if (typeof this.adapter.requestNativeApply !== 'function') throw new OomError('E_ADAPTER_UNSUPPORTED', 'This Desktop adapter cannot prepare a restart helper');
    if (this.requests.size >= 200) throw new OomError('E_RATE_LIMIT', 'Native request history is full; reconnect before further changes');
    const savedExpected = expected(op.result?.expected);
    // Reserve before inspection; native consent remains one use even if the response is lost.
    this.busy = true; const reservation = { digest: payloadDigest, id: op.operationId, pending: null, result: null, nativeStarted: false }; this.requests.set(key, reservation);
    const work = this.performPrepareRestart(input, op, savedExpected, reservation); reservation.pending = work;
    try { const result = await work; reservation.result = freeze(structuredClone(result)); return structuredClone(result); }
    catch (error) { if (!reservation.nativeStarted) this.requests.delete(key); throw error; }
    finally { reservation.pending = null; this.busy = false; }
  }
  async performPrepareRestart(input, op, savedExpected, reservation) {
    const current = await this.raw(true); this.assertOpen();
    if (op.state !== 'AWAITING_NORMAL_QUIT' || op.stateRevision !== input.expectedStateRevision) throw new OomError('E_STATE_CONFLICT', 'Operation state changed; reload status', { recovery: 'status' });
    if (digest(current.launchConfig.expected) !== digest(savedExpected)) throw new OomError('E_PLAN_STALE', 'Saved launch settings changed; save and confirm a fresh plan', { recovery: 'replan' });
    op.state = 'AWAITING_NATIVE_RESTART_CONFIRMATION'; op.stateRevision++; op.restartConsent = 'pending'; delete op.error; this.nativePending = true; reservation.nativeStarted = true;
    try {
      const receipt = await this.adapter.requestNativeApply({ expected: structuredClone(savedExpected) });
      record(receipt, ['status', 'nativeConfirmed', 'restartRequested', 'externalExecutorRequired', 'transactionalRestart', 'expected', 'helper']);
      record(receipt.helper, ['prepared', 'operationId']);
      if (receipt.status !== 'awaiting-normal-user-quit' || receipt.nativeConfirmed !== true || receipt.restartRequested !== false || receipt.externalExecutorRequired !== true || receipt.transactionalRestart !== false || receipt.helper.prepared !== true || typeof receipt.helper.operationId !== 'string' || !/^[a-f0-9]{32}$/.test(receipt.helper.operationId) || digest(expected(receipt.expected)) !== digest(savedExpected)) throw new OomError('E_BRIDGE', 'Invalid native restart preparation receipt');
      op.state = 'HELPER_PREPARED_WAITING_NORMAL_QUIT'; op.effectState = 'applied'; op.restartConsent = 'confirmed'; this.helperPrepared = true;
      op.restartPreparation = { status: receipt.status, nativeConfirmed: true, restartRequested: false, externalExecutorRequired: true, transactionalRestart: false, expected: structuredClone(savedExpected), helper: { prepared: true, operationId: receipt.helper.operationId } };
    } catch (error) {
      const code = safeCode(error), denied = code === 'E_CONSENT_DENIED';
      op.state = denied ? 'AWAITING_NORMAL_QUIT' : 'RECOVERY_REQUIRED'; op.effectState = denied ? 'applied' : 'unknown'; op.restartConsent = denied ? 'denied' : 'unknown'; if (!denied) this.uncertain = true;
      op.error = { code, message: 'Native restart preparation did not complete. Inspect Desktop settings and helper status before retrying.' };
    } finally { this.nativePending = false; this.cache = null; op.stateRevision++; }
    return structuredClone(op);
  }
  async status(id, { ownerId } = {}) {
    this.assertOpen(); owner(ownerId); identifier(id); const op = this.operations.get(id); if (!op || op.ownerId !== ownerId) throw new OomError('E_PERMISSION_DENIED', 'Unknown operation for this owner'); return structuredClone(op);
  }
  async cancel(id, options = {}) { await this.status(id, { ownerId: options.ownerId }); integer(options.expectedStateRevision, 0, Number.MAX_SAFE_INTEGER, 'state revision'); throw new OomError('E_NOT_CANCELLABLE', 'Native confirmation must be cancelled in its Desktop dialog'); }
  dispose() { if (this.closed) return; this.closed = true; this.cache = null; this.plans.clear(); this.operations.clear(); this.requests.clear(); this.adapter.dispose?.(); }
}
