import { randomUUID, randomBytes } from 'node:crypto';
import { OomError } from '../shared/errors.mjs';
import { JsonJournal } from './journal.mjs';
import { UnavailableAdapter } from './unavailable-adapter.mjs';
import { PLAN_TTL_MS, STABLE_WINDOW_MS, METHODS, TERMINAL_STATES, CANCELLABLE_STATES, STATES, fail, record, identifier, digest, uint, validateTarget, canonical, hash, clone, freeze, iso, installation, fingerprint, observationFingerprint, assertPreflight, assertPrepared, stopped, activation, launch, health } from './schema.mjs';
export { JsonJournal } from './journal.mjs';
export { UnavailableAdapter, adapterUnavailable, UNAVAILABLE_REASON } from './unavailable-adapter.mjs';
export { validateTarget, canonical, hash, PLAN_TTL_MS, STATES } from './schema.mjs';

const CAP_NAMES = ['canInspect', 'canPlan', 'canAcquireRuntime', 'canApplyLaunchConfig', 'canSwitchRuntime', 'canRestartSafely', 'canRollbackOwnedChange'];
const TRANSITIONS = { PLANNED: ['AUTHORIZED', 'ABORTED', 'RECOVERY_REQUIRED'], AUTHORIZED: ['PREPARING', 'ABORTED', 'RECOVERY_REQUIRED'], PREPARING: ['PREPARED', 'ABORTED', 'RECOVERY_REQUIRED'], PREPARED: ['QUIESCING', 'ABORTED', 'RECOVERY_REQUIRED'], QUIESCING: ['STOPPED', 'ABORTED', 'RECOVERY_REQUIRED'], STOPPED: ['SWITCHED', 'ROLLING_BACK', 'RECOVERY_REQUIRED'], SWITCHED: ['STARTING', 'ROLLING_BACK', 'RECOVERY_REQUIRED'], STARTING: ['VERIFYING', 'ROLLING_BACK', 'RECOVERY_REQUIRED'], VERIFYING: ['COMMITTED', 'ROLLING_BACK', 'RECOVERY_REQUIRED'], ROLLING_BACK: ['ROLLED_BACK', 'RECOVERY_REQUIRED'], RECOVERY_REQUIRED: ['COMMITTED', 'ROLLED_BACK', 'ABORTED', 'RECOVERY_REQUIRED'] };
const ERROR_MESSAGES = { E_PLAN_EXPIRED: 'The approved plan expired before preparation', E_PLAN_STALE: 'The installation or approved launch settings changed', E_CONFIRMATION_REQUIRED: 'Trusted native confirmation was declined or unavailable', E_DRAIN_TIMEOUT: 'The host did not reach a safe drain point', E_OLD_PROCESS_ALIVE: 'A controlled host has not proved its graceful exit', E_HEAP_TARGET_UNREACHED: 'The real host heap does not meet the approved runtime policy', E_HEALTH_TIMEOUT: 'The authenticated new host did not satisfy its health policy', E_CONFIG_CONFLICT: 'The approved configuration revision changed', E_ROLLBACK_CONFLICT: 'Recovery compare-and-swap was refused', E_JOURNAL_IO: 'The operation journal could not be made durable', E_EFFECT_UNKNOWN: 'An operation effect cannot be established safely', E_CANCELLED: 'The approved operation was cancelled', E_BRIDGE_UNAVAILABLE: 'The cooperative launcher bridge is unavailable' };
const errorSummary = (error, phase, effectState) => ({ code: error instanceof OomError && /^E_[A-Z_]+$/.test(error.code) ? error.code : 'E_EFFECT_UNKNOWN', message: ERROR_MESSAGES[error?.code] ?? 'The cooperative operation did not complete safely', phase, effectState, recovery: effectState === 'unknown' ? 'manual-reconciliation' : 'status' });
const isJournalError = error => ['E_JOURNAL_IO', 'E_UPDATE_BUSY', 'E_OUTPUT_LIMIT', 'E_INSUFFICIENT_RESOURCES'].includes(error?.code);
function resolveId(input, options) {
  if (typeof input === 'string') { identifier(input); if (options !== undefined) record(options, ['ownerId', 'expectedStateRevision']); return { operationId: input, ...(options ?? {}) }; }
  record(input, ['operationId', 'ownerId', 'expectedStateRevision']); identifier(input.operationId); return input;
}
function ownerCheck(op, ownerId) { if (ownerId !== undefined && op.ownerId !== identifier(ownerId, 'owner ID')) fail('E_PERMISSION_DENIED', 'This operation belongs to a different owner'); }
function planDigest(plan) { const { planDigest: ignored, ...body } = plan; return hash(body); }
function policyFor(runtime, oldSpaceMiB) { const policy = runtime.heapPolicies.filter(p => p.oldSpaceMiB === oldSpaceMiB); if (policy.length !== 1) fail('E_RUNTIME_UNSUPPORTED', 'A unique trusted heap policy is required for this launch target'); return clone(policy[0]); }

/** Cooperative launcher transaction library. The adapter and native confirmation
 * callback are constructor capabilities; neither may be sourced from Web input.
 * status(id) / cancel(id) are native trusted calls. A transport MUST supply ownerId.
 */
export class Supervisor {
  #adapter; #confirm; #clock; #journal; #queue = Promise.resolve(); #running = new Map(); #volatile = new Map(); #confirmationAbort = new Map();
  constructor({ adapter = new UnavailableAdapter(), stateDirectory, confirm, clock = Date.now } = {}) {
    if (confirm !== undefined && typeof confirm !== 'function') fail('E_INPUT', 'Confirmation must be a trusted constructor callback');
    const now = typeof clock === 'function' ? clock : clock?.now?.bind(clock);
    if (typeof now !== 'function') fail('E_INPUT', 'Clock must be a function or an object with now()');
    this.#adapter = adapter ?? new UnavailableAdapter(); this.#confirm = confirm; this.#clock = () => { const value = now(); if (!Number.isFinite(value)) fail('E_INPUT', 'Clock returned an invalid time'); return value; };
    this.#journal = new JsonJournal(stateDirectory, { clock: this.#clock });
  }
  #serial(work) { const result = this.#queue.then(work); this.#queue = result.catch(() => {}); return result; }
  async #bounded(work, timeoutMs, { code = 'E_EFFECT_UNKNOWN', effectState = 'unknown' } = {}) {
    let timer;
    try { return await Promise.race([Promise.resolve().then(work), new Promise((_, reject) => { timer = setTimeout(() => reject(new OomError(code, 'The trusted cooperative bridge exceeded its deadline', { effectState, recovery: 'status' })), timeoutMs); })]); }
    finally { clearTimeout(timer); }
  }
  async capabilities() {
    const base = { protocolVersion: 1, adapterId: null, adapterVersion: null, installGeneration: null, ...Object.fromEntries(CAP_NAMES.map(key => [key, false])), reasons: [] };
    if (typeof this.#adapter.capabilities !== 'function') return { ...base, reasons: [{ capability: 'canPlan', code: 'E_BRIDGE_UNAVAILABLE', detail: ERROR_MESSAGES.E_BRIDGE_UNAVAILABLE }] };
    try {
      const raw = await this.#bounded(() => this.#adapter.capabilities(), 2_000, { code: 'E_BRIDGE_UNAVAILABLE', effectState: 'none' }); if (!raw || raw.protocolVersion !== 1) return { ...base, reasons: [{ capability: 'canPlan', code: 'E_ADAPTER_UNSUPPORTED', detail: 'The adapter protocol is unsupported' }] };
      base.adapterId = raw.adapterId === null ? null : identifier(raw.adapterId); base.adapterVersion = typeof raw.adapterVersion === 'string' ? raw.adapterVersion.slice(0, 64) : null;
      base.installGeneration = raw.installGeneration === null ? null : identifier(raw.installGeneration);
      for (const key of CAP_NAMES) base[key] = raw[key] === true;
      base.trustedReadinessKind = raw.trustedReadinessKind ?? 'desktop'; base.allowManagedHeadless = raw.allowManagedHeadless === true; base.lifecycleGuardVerified = raw.lifecycleGuardVerified === true;
      if (!['desktop', 'managed-headless'].includes(base.trustedReadinessKind) || (base.trustedReadinessKind === 'managed-headless' && (!base.allowManagedHeadless || !base.lifecycleGuardVerified))) { base.canPlan = false; base.canApplyLaunchConfig = false; base.canSwitchRuntime = false; base.canRestartSafely = false; }
      // Resource acquisition has its own contract and authorization. This library
      // does not advertise a download method it cannot execute.
      base.canAcquireRuntime = false;
      base.reasons = Array.isArray(raw.reasons) ? raw.reasons.slice(0, 32).map(reason => ({ capability: typeof reason?.capability === 'string' && CAP_NAMES.includes(reason.capability) ? reason.capability : 'canPlan', code: /^E_[A-Z_]+$/.test(reason?.code) ? reason.code : 'E_BRIDGE_UNAVAILABLE', detail: reason?.code === 'E_BRIDGE_UNAVAILABLE' ? ERROR_MESSAGES.E_BRIDGE_UNAVAILABLE : 'The trusted adapter reports this capability unavailable' })) : [];
      const missing = METHODS.filter(method => typeof this.#adapter[method] !== 'function');
      if (missing.length || !base.canRestartSafely || !base.canRollbackOwnedChange) {
        for (const key of ['canPlan', 'canApplyLaunchConfig', 'canSwitchRuntime', 'canRestartSafely', 'canRollbackOwnedChange']) base[key] = false;
        base.reasons.push({ capability: 'canRestartSafely', code: 'E_BRIDGE_UNAVAILABLE', detail: 'A complete durable cooperative executor and recovery bridge are required' });
      }
      if (!this.#confirm) { base.canApplyLaunchConfig = false; base.canSwitchRuntime = false; base.reasons.push({ capability: 'canApplyLaunchConfig', code: 'E_CONFIRMATION_REQUIRED', detail: ERROR_MESSAGES.E_CONFIRMATION_REQUIRED }); }
      if (typeof this.#adapter.inspectInstallation !== 'function') base.canInspect = false;
      return base;
    } catch { return { ...base, ...Object.fromEntries(CAP_NAMES.map(key => [key, false])), reasons: [{ capability: 'canPlan', code: 'E_BRIDGE_UNAVAILABLE', detail: ERROR_MESSAGES.E_BRIDGE_UNAVAILABLE }] }; }
  }
  async inspect() {
    const capabilities = await this.capabilities(); const sampledAt = iso(this.#clock());
    if (!capabilities.canInspect) return { schemaVersion: 1, sampledAt, validity: 'unavailable', observationFingerprint: null, installation: null, capabilities, coverage: { complete: false, limitations: ['No verified installation identity is available'] } };
    try { const identity = installation(await this.#bounded(() => this.#adapter.inspectInstallation(), 2_000, { code: 'E_BRIDGE_UNAVAILABLE', effectState: 'none' })); return { schemaVersion: 1, sampledAt, validity: 'valid', observationFingerprint: capabilities.canPlan ? observationFingerprint(identity) : null, installation: identity, capabilities, coverage: { complete: true, limitations: [] } }; }
    catch { return { schemaVersion: 1, sampledAt, validity: 'unavailable', observationFingerprint: null, installation: null, capabilities: { ...capabilities, canPlan: false, canApplyLaunchConfig: false, canSwitchRuntime: false, canRestartSafely: false }, coverage: { complete: false, limitations: ['The adapter did not provide a valid trusted installation identity'] } }; }
  }
  async #ready(target, apply = false) {
    const capabilities = await this.capabilities();
    if (!capabilities.canPlan || !capabilities.canRestartSafely || !capabilities.canRollbackOwnedChange || (apply && !capabilities.canApplyLaunchConfig) || (target.runtime.mode === 'select' && !capabilities.canSwitchRuntime)) fail('E_BRIDGE_UNAVAILABLE', ERROR_MESSAGES.E_BRIDGE_UNAVAILABLE, { effectState: 'none' });
    return capabilities;
  }
  async plan(input) {
    record(input, ['target', 'observationFingerprint', 'ownerId'], 'plan request');
    const target = validateTarget(input.target), ownerId = identifier(input.ownerId, 'owner ID'); digest(input.observationFingerprint, 'observation fingerprint');
    return this.#serial(async () => {
      const capabilities = await this.#ready(target); const identity = installation(await this.#bounded(() => this.#adapter.inspectInstallation(), 2_000, { code: 'E_BRIDGE_UNAVAILABLE', effectState: 'none' }));
      if (observationFingerprint(identity) !== input.observationFingerprint) fail('E_PLAN_STALE', ERROR_MESSAGES.E_PLAN_STALE, { recovery: 'replan' });
      const runtimeId = target.runtime.mode === 'preserve' ? identity.runtime.runtimeId : target.runtime.runtimeId;
      const runtime = identity.runtimes.find(r => r.runtimeId === runtimeId); if (!runtime) fail('E_RUNTIME_UNSUPPORTED', 'The target runtime is outside the trusted catalogue');
      const resolvedOldSpace = target.oldSpace.mode === 'preserve' ? identity.launchConfig.oldSpace : target.oldSpace;
      const oldSpaceMiB = resolvedOldSpace.mode === 'explicit' ? resolvedOldSpace.limitMiB : null;
      const oldRuntime = identity.runtimes.find(r => r.runtimeId === identity.runtime.runtimeId);
      const previousOldSpaceMiB = identity.launchConfig.oldSpace.mode === 'explicit' ? identity.launchConfig.oldSpace.limitMiB : null;
      const now = this.#clock();
      const plan = { schemaVersion: 1, planId: randomUUID(), createdAt: iso(now), expiresAt: iso(now + PLAN_TTL_MS), ownerId, installId: identity.installId, profileScopeId: identity.profileScopeId, sourceHostRunId: identity.hostRunId,
        fingerprint: fingerprint(identity), target, executionReadiness: runtime.ready ? 'ready' : 'needs-acquisition', resourceSetDigest: runtime.resourceSetDigest,
        effects: { runtimeId, launchConfigDiff: { before: { runtimeId: identity.runtime.runtimeId, oldSpace: identity.launchConfig.oldSpace }, after: { runtimeId, oldSpace: resolvedOldSpace } }, affectedProcessRoles: ['host'], restartRequired: true, plannedOwnedFiles: ['launcher-owned-config-and-runtime-selection'], downloadRequired: !runtime.ready, estimatedDiskBytes: 2 * 1024 * 1024, rollbackScope: 'owned-launch-config-and-runtime-selection' },
        verification: { readinessKind: capabilities.trustedReadinessKind ?? 'desktop', requiredRuntimeDigest: runtime.runtimeDigest, oldSpaceMiB, heapValidationPolicyId: policyFor(runtime, oldSpaceMiB).id, heapPolicy: policyFor(runtime, oldSpaceMiB), requireDesktopReady: true, stableWindowMs: STABLE_WINDOW_MS },
        previous: { runtimeId: identity.runtime.runtimeId, runtimeDigest: identity.runtime.runtimeDigest, launchConfigRevision: identity.launchConfig.revision, launchConfigDigest: identity.launchConfig.digest, oldSpaceMiB: previousOldSpaceMiB, heapPolicy: policyFor(oldRuntime, previousOldSpaceMiB), process: identity.process },
        recovery: { automaticAttempts: 1, ownedOnly: true, businessDataRollback: false }, warnings: [{ code: 'RESTART_REQUIRED', detail: 'The host will stop gracefully only after an external durable handoff; one owned-settings recovery attempt is included in confirmation.' }] };
      plan.planDigest = planDigest(plan);
      await this.#journal.transaction(data => { if (data.activeOperationId) fail('E_UPDATE_BUSY', 'Another operation or recovery requires attention', { recovery: 'status' }); data.plans[plan.planId] = { plan, operationId: null, revoked: false }; });
      return freeze(clone(plan));
    });
  }
  async #current(plan) {
    if (this.#clock() >= Date.parse(plan.expiresAt)) fail('E_PLAN_EXPIRED', ERROR_MESSAGES.E_PLAN_EXPIRED, { recovery: 'replan' });
    const capabilities = await this.capabilities(); if ((capabilities.trustedReadinessKind ?? 'desktop') !== (plan.verification.readinessKind ?? 'desktop') || ((plan.verification.readinessKind === 'managed-headless') && (!capabilities.allowManagedHeadless || !capabilities.lifecycleGuardVerified))) fail('E_PLAN_STALE', 'The approved trusted readiness policy changed');
    const identity = installation(await this.#bounded(() => this.#adapter.inspectInstallation(), 2_000, { code: 'E_BRIDGE_UNAVAILABLE', effectState: 'none' }));
    if (identity.installId !== plan.installId || identity.profileScopeId !== plan.profileScopeId || identity.hostRunId !== plan.sourceHostRunId || canonical(fingerprint(identity)) !== canonical(plan.fingerprint)) fail('E_PLAN_STALE', ERROR_MESSAGES.E_PLAN_STALE, { recovery: 'replan' });
    const runtime = identity.runtimes.find(r => r.runtimeId === plan.effects.runtimeId);
    if (!runtime?.ready) fail('E_RUNTIME_NOT_READY', 'The approved runtime resources are not ready', { recovery: 'replan' });
    if (runtime.runtimeDigest !== plan.verification.requiredRuntimeDigest || runtime.resourceSetDigest !== plan.resourceSetDigest || canonical(policyFor(runtime, plan.verification.oldSpaceMiB)) !== canonical(plan.verification.heapPolicy)) fail('E_PLAN_STALE', 'The runtime resource set or validation policy changed', { recovery: 'replan' });
    return identity;
  }
  async apply(input) {
    record(input, ['planId', 'planDigest', 'requestId', 'ownerId'], 'apply request');
    identifier(input.planId); digest(input.planDigest); identifier(input.requestId); identifier(input.ownerId);
    return this.#serial(async () => {
      const data = await this.#journal.read(); const key = hash({ ownerId: input.ownerId, requestId: input.requestId }); const payloadDigest = hash(input); const prior = data.requests[key];
      if (prior) { if (prior.payloadDigest !== payloadDigest) fail('E_IDEMPOTENCY_CONFLICT', 'This request ID already binds a different payload'); const op = data.operations[prior.operationId]; ownerCheck(op, input.ownerId); return { operationId: op.operationId, state: op.state }; }
      const entry = Object.hasOwn(data.plans, input.planId) ? data.plans[input.planId] : null; if (!entry) fail('E_PLAN_STALE', 'The requested plan does not exist', { recovery: 'replan' });
      const plan = entry.plan; ownerCheck(plan, input.ownerId);
      if (entry.operationId || entry.revoked) fail('E_PLAN_CONSUMED', 'This plan has already been consumed or revoked');
      if (plan.planDigest !== input.planDigest || planDigest(plan) !== input.planDigest) fail('E_PLAN_STALE', 'The immutable plan digest does not match', { recovery: 'replan' });
      if (data.activeOperationId) fail('E_UPDATE_BUSY', 'Another operation or recovery is active', { recovery: 'status' });
      if (plan.executionReadiness !== 'ready') fail('E_RUNTIME_NOT_READY', 'Runtime acquisition requires a separate authorization');
      await this.#ready(plan.target, true); await this.#current(plan); assertPreflight(await this.#bounded(() => this.#adapter.preflight(freeze(clone(plan))), 2_000, { code: 'E_BRIDGE_UNAVAILABLE', effectState: 'none' }), plan);
      if (!this.#confirm) fail('E_CONFIRMATION_REQUIRED', ERROR_MESSAGES.E_CONFIRMATION_REQUIRED);
      const operationId = randomUUID(); await this.#journal.acquireExecutor(operationId, plan.planDigest);
      let reserved = false, published = false;
      try {
        await this.#journal.reserve(operationId); reserved = true;
        const now = iso(this.#clock());
        const op = { schemaVersion: 1, operationId, requestIdDigest: key, planDigest: plan.planDigest, ownerId: plan.ownerId, installId: plan.installId, profileScopeId: plan.profileScopeId,
          state: 'PLANNED', stateRevision: 1, createdAt: now, updatedAt: now, effectState: 'none', lastDurableStep: 'PLANNED', cancellationAllowed: true, canCancel: true, cancelRequested: false, recoveryAction: null,
          plan, grant: null, pendingAction: null, prepared: null, oldExit: null, candidateExit: null, activation: null, launch: null, launchIntent: null, healthReceipt: null, recoveryAttempts: 0, rollback: null, recoveryLaunch: null, recoveryIntent: null, error: null,
          history: [{ state: 'PLANNED', stateRevision: 1, at: now }] };
        await this.#journal.transaction(next => {
          if (next.activeOperationId || next.plans[input.planId]?.operationId || next.plans[input.planId]?.revoked || next.requests[key]) fail('E_CONFIG_CONFLICT', 'The plan reservation changed');
          next.operations[operationId] = op; next.plans[input.planId].operationId = operationId; next.requests[key] = { payloadDigest, operationId }; next.activeOperationId = operationId;
        }, { expectedRevision: data.revision }); published = true;
        const worker = this.#run(operationId).finally(async () => {
          this.#running.delete(operationId);
          // Preserve the lease and reserved recovery capacity on unknown effects.
          // Only a proved terminal outcome may release these automatically.
          try { if (TERMINAL_STATES.has((await this.#get(operationId)).state)) { await this.#journal.releaseReserve(operationId); await this.#journal.releaseExecutor(); } } catch {}
        });
        this.#running.set(operationId, worker); worker.catch(() => {});
        return { operationId, state: 'PLANNED' };
      } catch (error) { if (!published) { if (reserved) await this.#journal.releaseReserve(operationId).catch(() => {}); await this.#journal.releaseExecutor().catch(() => {}); } throw error; }
    });
  }
  async #get(operationId) { const data = await this.#journal.read(); const op = Object.hasOwn(data.operations, operationId) ? data.operations[operationId] : null; if (!op) fail('E_NOT_FOUND', 'The operation does not exist'); return op; }
  async #change(operationId, patch, expectedStateRevision) {
    const result = await this.#serial(() => this.#journal.transaction(data => {
      const op = Object.hasOwn(data.operations, operationId) ? data.operations[operationId] : null; if (!op) fail('E_NOT_FOUND', 'The operation does not exist');
      if (expectedStateRevision !== undefined && op.stateRevision !== expectedStateRevision) fail('E_CONFIG_CONFLICT', 'The operation revision changed');
      const changes = typeof patch === 'function' ? patch(op) : patch;
      if (changes.state && changes.state !== op.state && !TRANSITIONS[op.state]?.includes(changes.state)) fail('E_EFFECT_UNKNOWN', 'An invalid lifecycle transition was refused', { effectState: 'unknown' });
      Object.assign(op, changes); op.stateRevision++; op.updatedAt = iso(this.#clock()); op.lastDurableStep = op.state; op.canCancel = op.cancellationAllowed = CANCELLABLE_STATES.has(op.state) && !op.cancelRequested;
      op.history.push({ state: op.state, stateRevision: op.stateRevision, at: op.updatedAt, action: op.pendingAction?.method ?? null });
      if (op.history.length > 128) fail('E_OUTPUT_LIMIT', 'The operation history exceeded its budget');
      if (TERMINAL_STATES.has(op.state) && data.activeOperationId === operationId) data.activeOperationId = null;
      return clone(op);
    })); return result.result;
  }
  async #call(operationId, method, state, context = {}, { timeoutMs = 30_000, effectState = 'unknown' } = {}) {
    await this.#change(operationId, { state, pendingAction: { method, intentId: randomUUID(), at: iso(this.#clock()) }, effectState });
    const controller = new AbortController(); let timer;
    const call = Promise.resolve().then(() => this.#adapter[method](operationId, Object.freeze({ ...freeze(clone(context)), signal: controller.signal, deadlineAt: iso(this.#clock() + timeoutMs) })));
    try { return await Promise.race([call, new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new OomError('E_EFFECT_UNKNOWN', 'The cooperative executor did not settle before its deadline', { effectState: 'unknown' })); }, timeoutMs); })]); }
    catch (error) {
      // Only a native adapter's explicit no-effect rejection can clear its WAL
      // intent. Receipt validation happens later and can never assert no effect.
      if (error instanceof OomError && error.effectState === 'none') await this.#change(operationId, { pendingAction: null });
      throw error;
    } finally { clearTimeout(timer); }
  }
  async #cancelPoint(operationId) { if ((await this.#get(operationId)).cancelRequested) fail('E_CANCELLED', ERROR_MESSAGES.E_CANCELLED, { effectState: 'none' }); }
  async #run(operationId) {
    try {
      const op = await this.#get(operationId); const plan = op.plan; await this.#cancelPoint(operationId);
      let granted = false;
      const cancelled = new Promise((_, reject) => { this.#confirmationAbort.set(operationId, () => reject(new OomError('E_CANCELLED', ERROR_MESSAGES.E_CANCELLED, { effectState: 'none' }))); });
      try { granted = await this.#bounded(() => Promise.race([Promise.resolve().then(() => this.#confirm(freeze(clone(plan)))), cancelled]), Math.max(1, Date.parse(plan.expiresAt) - this.#clock()), { code: 'E_PLAN_EXPIRED', effectState: 'none' }); }
      catch (error) { if (error instanceof OomError && ['E_PLAN_EXPIRED', 'E_CANCELLED'].includes(error.code)) throw error; granted = false; }
      finally { this.#confirmationAbort.delete(operationId); }
      if (granted !== true) fail('E_CONFIRMATION_REQUIRED', ERROR_MESSAGES.E_CONFIRMATION_REQUIRED, { effectState: 'none' });
      await this.#cancelPoint(operationId); await this.#ready(plan.target, true); await this.#current(plan); assertPreflight(await this.#bounded(() => this.#adapter.preflight(freeze(clone(plan))), 2_000, { code: 'E_BRIDGE_UNAVAILABLE', effectState: 'none' }), plan);
      const grantNonce = randomBytes(32).toString('hex'); const lease = await this.#journal.executorLease();
      const grant = { grantId: randomUUID(), executorLeaseId: lease.token, operationId, planDigest: plan.planDigest, installId: plan.installId, profileScopeId: plan.profileScopeId, ownerId: plan.ownerId, actions: ['apply', 'rollback-owned-change'], expiresAt: plan.expiresAt, nonceDigest: hash(grantNonce), consumed: true };
      await this.#change(operationId, { state: 'AUTHORIZED', grant }); await this.#cancelPoint(operationId); await this.#current(plan);
      await this.#change(operationId, { state: 'PREPARING', pendingAction: { method: 'prepare', intentId: randomUUID(), at: iso(this.#clock()) }, effectState: 'none' });
      // prepare must itself be a bounded native handoff that does not stop host.
      let handoff;
      try { handoff = await this.#bounded(() => this.#adapter.prepare(freeze(clone(plan)), freeze({ ...clone(grant), nonce: grantNonce })), 30_000); }
      catch (error) { if (error instanceof OomError && error.effectState === 'none') await this.#change(operationId, { pendingAction: null }); throw error; }
      const prepared = assertPrepared(handoff, await this.#get(operationId));
      await this.#change(operationId, { state: 'PREPARED', prepared, pendingAction: null, effectState: 'partial' }); await this.#cancelPoint(operationId);
      const quiescence = await this.#call(operationId, 'quiesce', 'QUIESCING', {}, { timeoutMs: 120_000, effectState: 'partial' });
      await this.#change(operationId, { pendingAction: null });
      if (!quiescence || quiescence.safe !== true || quiescence.admissionClosed !== true || quiescence.unsavedStateSafe !== true || quiescence.tasksDrained !== true) fail('E_DRAIN_TIMEOUT', ERROR_MESSAGES.E_DRAIN_TIMEOUT, { effectState: 'partial' });
      await this.#cancelPoint(operationId); await this.#currentBeforeActivation(plan, false);
      const exits = await this.#call(operationId, 'stopGracefully', 'QUIESCING', { phase: 'old', identities: [plan.previous.process] });
      const oldExit = stopped(exits, [plan.previous.process]); await this.#change(operationId, { state: 'STOPPED', oldExit, pendingAction: null, effectState: 'partial' });
      await this.#currentBeforeActivation(plan, true);
      if ((await this.#get(operationId)).cancelRequested) fail('E_CANCELLED', ERROR_MESSAGES.E_CANCELLED, { effectState: 'partial' });
      const activated = activation(await this.#call(operationId, 'activate', 'STOPPED', { expectedRevision: plan.fingerprint.launchConfigRevision, expectedConfigDigest: plan.fingerprint.launchConfigDigest, installGeneration: plan.fingerprint.installGeneration }), await this.#get(operationId));
      await this.#change(operationId, { state: 'SWITCHED', activation: activated, pendingAction: null, effectState: 'applied' });
      if ((await this.#get(operationId)).cancelRequested) fail('E_CANCELLED', ERROR_MESSAGES.E_CANCELLED, { effectState: 'applied' });
      await this.#launchAndVerify(operationId, false);
    } catch (error) { await this.#handleFailure(operationId, error); }
  }
  async #currentBeforeActivation(plan, oldStopped) {
    const current = installation(await this.#bounded(() => this.#adapter.inspectInstallation(), 2_000, { code: 'E_BRIDGE_UNAVAILABLE', effectState: 'none' }));
    if (current.installId !== plan.installId || current.profileScopeId !== plan.profileScopeId || canonical(fingerprint(current)) !== canonical(plan.fingerprint) || (!oldStopped && current.hostRunId !== plan.sourceHostRunId)) fail('E_PLAN_STALE', ERROR_MESSAGES.E_PLAN_STALE, { effectState: oldStopped ? 'partial' : 'none' });
    const runtime = current.runtimes.find(item => item.runtimeId === plan.effects.runtimeId);
    if (!runtime?.ready || runtime.runtimeDigest !== plan.verification.requiredRuntimeDigest || runtime.resourceSetDigest !== plan.resourceSetDigest || canonical(policyFor(runtime, plan.verification.oldSpaceMiB)) !== canonical(plan.verification.heapPolicy)) fail('E_PLAN_STALE', 'The approved runtime resource set or policy changed before activation', { effectState: oldStopped ? 'partial' : 'none' });
  }
  async #launchAndVerify(operationId, recovery) {
    let op = await this.#get(operationId); const bootNonce = randomBytes(32).toString('hex');
    const intent = { launchAttemptId: randomUUID(), bootNonceDigest: hash(bootNonce), requestedAt: iso(this.#clock()) };
    const field = recovery ? 'recoveryIntent' : 'launchIntent';
    await this.#change(operationId, { [field]: intent });
    const attempt = await this.#call(operationId, 'start', recovery ? 'ROLLING_BACK' : 'STARTING', { phase: recovery ? 'recovery' : 'candidate', launchAttemptId: intent.launchAttemptId, bootNonce }, { timeoutMs: 60_000, effectState: 'applied' });
    const evidence = { ...launch(attempt, intent, operationId, recovery && op.launch ? op.launch : op.plan.previous.process), requestedAt: intent.requestedAt };
    await this.#change(operationId, { [recovery ? 'recoveryLaunch' : 'launch']: evidence, pendingAction: null });
    const receipt = await this.#call(operationId, 'verify', recovery ? 'ROLLING_BACK' : 'VERIFYING', { phase: recovery ? 'recovery' : 'candidate', launchAttemptId: intent.launchAttemptId, bootNonce, stableWindowMs: STABLE_WINDOW_MS }, { timeoutMs: 120_000, effectState: 'applied' });
    await this.#change(operationId, { pendingAction: null });
    const healthReceipt = health(receipt, await this.#get(operationId), { recovery, now: this.#clock() });
    if (receipt.maintenanceLockReleased !== true) fail('E_EFFECT_UNKNOWN', 'The executor did not attest maintenance-lock release', { effectState: 'unknown' });
    if (!recovery && (await this.#get(operationId)).cancelRequested) fail('E_CANCELLED', ERROR_MESSAGES.E_CANCELLED, { effectState: 'applied' });
    await this.#change(operationId, { state: recovery ? 'ROLLED_BACK' : 'COMMITTED', healthReceipt, pendingAction: null, effectState: recovery ? 'none' : 'applied', recoveryAction: recovery ? 'restored-owned-settings' : null });
  }
  async #handleFailure(operationId, error) {
    let op;
    try { op = await this.#get(operationId); }
    catch { this.#volatile.set(operationId, { state: 'RECOVERY_REQUIRED', effectState: 'unknown', canCancel: false, cancellationAllowed: false, error: errorSummary(error, 'UNKNOWN', 'unknown') }); return; }
    if (TERMINAL_STATES.has(op.state)) return;
    const unknownPending = Boolean(op.pendingAction);
    const errorInfo = errorSummary(error, op.state, unknownPending || isJournalError(error) ? 'unknown' : op.effectState);
    if (unknownPending || isJournalError(error) || error?.effectState === 'unknown') return this.#recoveryRequired(operationId, errorInfo);
    if (op.activation || op.state === 'STOPPED') {
      if (op.recoveryAttempts > 0 || op.pendingAction || error?.code === 'E_OLD_PROCESS_ALIVE' || error?.code === 'E_EFFECT_UNKNOWN') return this.#recoveryRequired(operationId, errorInfo);
      try { await this.#recover(operationId, errorInfo); } catch (recoveryError) { await this.#recoveryRequired(operationId, errorSummary(recoveryError, 'ROLLING_BACK', 'unknown')); } return;
    }
    if (op.prepared || ['PREPARING', 'PREPARED', 'QUIESCING'].includes(op.state)) {
      if (typeof this.#adapter.cancel !== 'function') return this.#recoveryRequired(operationId, errorInfo);
      try {
        const receipt = await this.#call(operationId, 'cancel', op.state, { phase: 'abort-before-activation' });
        if (receipt?.operationId !== operationId || receipt.activated !== false || receipt.originalHostAlive !== true || receipt.released !== true) return this.#recoveryRequired(operationId, errorInfo);
        await this.#change(operationId, { state: 'ABORTED', effectState: 'none', pendingAction: null, error: { ...errorInfo, effectState: 'none' } }); return;
      } catch (cancelError) { return this.#recoveryRequired(operationId, errorSummary(cancelError, op.state, 'unknown')); }
    }
    try { await this.#change(operationId, { state: 'ABORTED', effectState: 'none', pendingAction: null, error: { ...errorInfo, effectState: 'none' } }); }
    catch (writeError) { await this.#recoveryRequired(operationId, errorSummary(writeError, op.state, 'unknown')); }
  }
  async #recover(operationId, originalError) {
    let op = await this.#get(operationId); if (op.recoveryAttempts !== 0 || !op.grant?.actions.includes('rollback-owned-change')) fail('E_EFFECT_UNKNOWN', 'No unused recovery authorization remains', { effectState: 'unknown' });
    await this.#change(operationId, { state: 'ROLLING_BACK', recoveryAttempts: 1, error: originalError, pendingAction: null });
    op = await this.#get(operationId);
    if (op.launch) { const exits = await this.#call(operationId, 'stopGracefully', 'ROLLING_BACK', { phase: 'candidate', identities: [op.launch] }); const candidateExit = stopped(exits, [op.launch]); await this.#change(operationId, { candidateExit, pendingAction: null }); }
    const rollback = await this.#call(operationId, 'rollbackOwnedChange', 'ROLLING_BACK', { expectedRevision: op.activation?.launchConfigRevision ?? op.plan.fingerprint.launchConfigRevision, expectedConfigDigest: op.activation?.launchConfigDigest ?? op.plan.fingerprint.launchConfigDigest, installGeneration: op.plan.fingerprint.installGeneration, ownedOnly: true, businessDataRollback: false, originalConfigDigest: op.plan.previous.launchConfigDigest, candidateExited: true });
    if (!rollback || rollback.operationId !== operationId || rollback.casApplied !== true || rollback.ownedOnly !== true || rollback.businessDataUntouched !== true || rollback.restoredOriginalConfigDigest !== op.plan.previous.launchConfigDigest || rollback.runtimeDigest !== op.plan.previous.runtimeDigest) fail('E_ROLLBACK_CONFLICT', ERROR_MESSAGES.E_ROLLBACK_CONFLICT, { effectState: 'unknown' });
    const safeRollback = { operationId, casApplied: true, ownedOnly: true, businessDataUntouched: true, runtimeDigest: rollback.runtimeDigest, restoredOriginalConfigDigest: rollback.restoredOriginalConfigDigest, restoredRevision: uint(rollback.restoredRevision, (op.activation?.launchConfigRevision ?? op.plan.fingerprint.launchConfigRevision) + 1), restoredConfigDigest: digest(rollback.restoredConfigDigest) };
    await this.#change(operationId, { rollback: safeRollback, pendingAction: null }); await this.#launchAndVerify(operationId, true);
  }
  async #recoveryRequired(operationId, error) {
    const patch = { state: 'RECOVERY_REQUIRED', effectState: 'unknown', canCancel: false, cancellationAllowed: false, error, recoveryAction: 'Query the trusted external executor and reconcile its durable evidence; do not repeat apply, activate or start.' };
    try { const latest = await this.#get(operationId); if (TERMINAL_STATES.has(latest.state) || latest.state === 'RECOVERY_REQUIRED') return; await this.#change(operationId, patch, latest.stateRevision); } catch { this.#volatile.set(operationId, patch); }
  }
  #public(op) {
    const { plan, grant, launchIntent, recoveryIntent, ...publicRecord } = clone(op);
    publicRecord.target = plan.target; publicRecord.error = op.error;
    if (publicRecord.pendingAction) publicRecord.pendingAction = { method: publicRecord.pendingAction.method, at: publicRecord.pendingAction.at };
    return publicRecord;
  }
  async status(input, options) {
    const query = resolveId(input, options); let op = await this.#get(query.operationId); ownerCheck(op, query.ownerId);
    const foreignExecutor = !this.#running.has(op.operationId); let externalExecutorHeld = foreignExecutor && await this.#journal.executorHeld();
    if (foreignExecutor && !TERMINAL_STATES.has(op.state)) {
      // A reconstructed instance reads a native executor's authenticated terminal
      // evidence. It never resumes a method or steals an apparently stale lock.
      let receipt = null;
      if (typeof this.#adapter.status === 'function') { try { receipt = await this.#bounded(() => this.#adapter.status(op.operationId), 2_000, { effectState: 'none' }); } catch {} }
      const lease = externalExecutorHeld ? await this.#journal.executorLease() : null;
      const authenticated = receipt?.schemaVersion === 1 && receipt.authenticatedProof === true && receipt.operationId === op.operationId && receipt.ownerId === op.ownerId && receipt.installId === op.installId && receipt.planDigest === op.planDigest;
      const quiescent = authenticated && receipt.executorQuiescent === true && receipt.maintenanceLockReleased === true && (!lease || receipt.executorLeaseId === lease.token);
      if (quiescent && TERMINAL_STATES.has(receipt.state)) {
        try {
          const patch = { state: receipt.state, pendingAction: null, recoveryAction: null, effectState: 'none' };
          if (receipt.state === 'COMMITTED') {
            if (!['VERIFYING', 'RECOVERY_REQUIRED'].includes(op.state) || !op.activation || !op.launch || !op.oldExit) fail('E_EFFECT_UNKNOWN', 'Incomplete commit evidence', { effectState: 'unknown' });
            stopped(op.oldExit, [op.plan.previous.process]); patch.healthReceipt = health(receipt.healthReceipt, op, { now: this.#clock() }); patch.effectState = 'applied';
          } else if (receipt.state === 'ROLLED_BACK') {
            if (!['ROLLING_BACK', 'RECOVERY_REQUIRED'].includes(op.state) || !op.rollback || !op.recoveryLaunch || op.recoveryAttempts !== 1) fail('E_EFFECT_UNKNOWN', 'Incomplete recovery evidence', { effectState: 'unknown' });
            if (op.launch) stopped(op.candidateExit, [op.launch]);
            patch.healthReceipt = health(receipt.healthReceipt, op, { recovery: true, now: this.#clock() }); patch.recoveryAction = 'restored-owned-settings';
          } else if (!['PLANNED', 'AUTHORIZED', 'PREPARING', 'PREPARED', 'QUIESCING', 'RECOVERY_REQUIRED'].includes(op.state) || op.activation || op.oldExit || receipt.activated !== false || receipt.originalHostAlive !== true || receipt.originalHostRunId !== op.plan.sourceHostRunId) fail('E_EFFECT_UNKNOWN', 'Incomplete abort evidence', { effectState: 'unknown' });
          op = await this.#change(op.operationId, patch, op.stateRevision);
          if (lease) { await this.#journal.releaseReconciledExecutor(receipt); await this.#journal.releaseReserve(op.operationId); externalExecutorHeld = false; }
          this.#volatile.delete(op.operationId);
        } catch { const latest = await this.#get(op.operationId); if (!TERMINAL_STATES.has(latest.state)) await this.#recoveryRequired(op.operationId, errorSummary(null, latest.state, 'unknown')); }
      } else if (!externalExecutorHeld || receipt?.state === 'RECOVERY_REQUIRED') await this.#recoveryRequired(op.operationId, errorSummary(null, op.state, 'unknown'));
      op = await this.#get(op.operationId);
    }
    return this.#public({ ...op, ...(externalExecutorHeld ? { executorState: 'external-or-unreconciled' } : {}), ...(this.#volatile.get(op.operationId) ?? {}) });
  }
  async cancel(input, options) {
    const query = resolveId(input, options); let op = await this.#get(query.operationId); ownerCheck(op, query.ownerId);
    if (query.expectedStateRevision !== undefined) uint(query.expectedStateRevision, 1);
    if (TERMINAL_STATES.has(op.state)) fail('E_CANCEL_NOT_ALLOWED', 'This operation has already reached a terminal state');
    if (op.state === 'RECOVERY_REQUIRED') return this.#public(op);
    op = await this.#change(op.operationId, { cancelRequested: true, recoveryAction: CANCELLABLE_STATES.has(op.state) ? 'Abort at the next proven safe point' : 'Converge through the single preauthorized owned-settings recovery' }, query.expectedStateRevision ?? op.stateRevision);
    if (op.state === 'PLANNED') this.#confirmationAbort.get(op.operationId)?.();
    return this.#public(op);
  }
}
