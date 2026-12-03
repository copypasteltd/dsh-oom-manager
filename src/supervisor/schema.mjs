import { createHash } from 'node:crypto';
import { OomError } from '../shared/errors.mjs';

export const PLAN_TTL_MS = 300_000;
export const STABLE_WINDOW_MS = 30_000;
export const TERMINAL_STATES = new Set(['COMMITTED', 'ROLLED_BACK', 'ABORTED']);
export const CANCELLABLE_STATES = new Set(['PLANNED', 'AUTHORIZED', 'PREPARING', 'PREPARED', 'QUIESCING']);
export const STATES = Object.freeze(['PLANNED', 'AUTHORIZED', 'PREPARING', 'PREPARED', 'QUIESCING', 'STOPPED', 'SWITCHED', 'STARTING', 'VERIFYING', 'COMMITTED', 'ROLLING_BACK', 'ROLLED_BACK', 'ABORTED', 'RECOVERY_REQUIRED']);
export const METHODS = Object.freeze(['inspectInstallation', 'capabilities', 'preflight', 'prepare', 'quiesce', 'stopGracefully', 'activate', 'start', 'verify', 'rollbackOwnedChange']);
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const DIGEST = /^(?:sha256:)?[a-f0-9]{64}$/;
export function fail(code, message, options = {}) { throw new OomError(code, message, options); }
export function record(value, keys = null, label = 'object') {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('E_INPUT', 'Invalid ' + label);
  if (keys && Object.keys(value).some(key => !keys.includes(key))) fail('E_INPUT', 'Unexpected field in ' + label);
  return value;
}
export function identifier(value, label = 'identifier') { if (typeof value !== 'string' || !ID.test(value)) fail('E_INPUT', 'Invalid ' + label); return value; }
export function digest(value, label = 'digest') { if (typeof value !== 'string' || !DIGEST.test(value)) fail('E_INPUT', 'Invalid ' + label); return value; }
export function uint(value, min = 0, max = Number.MAX_SAFE_INTEGER) { if (!Number.isSafeInteger(value) || value < min || value > max) fail('E_INPUT', 'Invalid integer'); return value; }
export function oldSpace(value, preserve = true) {
  record(value, ['mode', 'limitMiB'], 'old-space target');
  if (!['runtime-default', 'explicit', ...(preserve ? ['preserve'] : [])].includes(value.mode)) fail('E_INPUT', 'Invalid old-space mode');
  if (value.mode === 'explicit') { uint(value.limitMiB, 256, 32768); if (value.limitMiB % 256 !== 0) fail('E_INPUT', 'Old-space must use 256 MiB steps'); return { mode: value.mode, limitMiB: value.limitMiB }; }
  if (Object.hasOwn(value, 'limitMiB')) fail('E_INPUT', 'Only explicit old-space accepts a limit');
  return { mode: value.mode };
}
export function validateTarget(value) {
  record(value, ['runtime', 'oldSpace'], 'launch target'); record(value.runtime, ['mode', 'runtimeId'], 'runtime target');
  if (!['preserve', 'select'].includes(value.runtime.mode)) fail('E_INPUT', 'Invalid runtime mode');
  if (value.runtime.mode === 'preserve' && Object.hasOwn(value.runtime, 'runtimeId')) fail('E_INPUT', 'Preserve does not accept a runtime ID');
  return { runtime: value.runtime.mode === 'select' ? { mode: 'select', runtimeId: identifier(value.runtime.runtimeId, 'runtime ID') } : { mode: 'preserve' }, oldSpace: oldSpace(value.oldSpace) };
}
export function canonical(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  record(value); return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}
export function hash(value) { return 'sha256:' + createHash('sha256').update(typeof value === 'string' ? value : canonical(value)).digest('hex'); }
export function clone(value) { return JSON.parse(canonical(value)); }
export function freeze(value) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
export function iso(value) { const n = typeof value === 'number' ? value : Date.parse(value); if (!Number.isFinite(n)) fail('E_INPUT', 'Invalid timestamp'); return new Date(n).toISOString(); }
export function processIdentity(value) { record(value); return { hostRunId: identifier(value.hostRunId), pid: uint(value.pid, 1), startTime: iso(value.startTime) }; }
export function sameProcess(left, right) { return left.hostRunId === right.hostRunId && left.pid === right.pid && left.startTime === right.startTime; }
export function installation(value) {
  record(value);
  if (value.schemaVersion !== 1 || value.adapterProtocol !== 1) fail('E_ADAPTER_UNSUPPORTED', 'Unsupported installation protocol');
  record(value.runtime); record(value.launchConfig); record(value.process);
  const result = {
    schemaVersion: 1, installId: identifier(value.installId), profileScopeId: identifier(value.profileScopeId), hostRunId: identifier(value.hostRunId),
    installGeneration: identifier(value.installGeneration), appBuildDigest: digest(value.appBuildDigest), adapterProtocol: 1,
    helperDigest: value.helperDigest === null ? null : digest(value.helperDigest), controlledFlagsDigest: digest(value.controlledFlagsDigest), relevantEnvironmentDigest: digest(value.relevantEnvironmentDigest),
    runtime: { runtimeId: identifier(value.runtime.runtimeId), runtimeDigest: digest(value.runtime.runtimeDigest) },
    launchConfig: { revision: uint(value.launchConfig.revision), digest: digest(value.launchConfig.digest), oldSpace: oldSpace(value.launchConfig.oldSpace, false) },
    process: processIdentity({ ...value.process, hostRunId: value.hostRunId }), runtimes: []
  };
  if (!Array.isArray(value.runtimes) || value.runtimes.length > 64) fail('E_ADAPTER_UNSUPPORTED', 'Invalid trusted runtime catalogue');
  const ids = new Set();
  result.runtimes = value.runtimes.map(runtime => {
    record(runtime); const runtimeId = identifier(runtime.runtimeId); if (ids.has(runtimeId)) fail('E_ADAPTER_UNSUPPORTED', 'Duplicate runtime ID'); ids.add(runtimeId);
    if (!Array.isArray(runtime.heapPolicies) || runtime.heapPolicies.length > 129) fail('E_ADAPTER_UNSUPPORTED', 'Missing heap validation policies');
    const policies = new Set();
    return { runtimeId, runtimeDigest: digest(runtime.runtimeDigest), resourceSetDigest: digest(runtime.resourceSetDigest), ready: runtime.ready === true,
      heapPolicies: runtime.heapPolicies.map(policy => { record(policy); const id = identifier(policy.id); if (policies.has(id)) fail('E_ADAPTER_UNSUPPORTED', 'Duplicate heap policy'); policies.add(id);
        const oldSpaceMiB = policy.oldSpaceMiB === null ? null : oldSpace({ mode: 'explicit', limitMiB: policy.oldSpaceMiB }, false).limitMiB;
        const minHeapLimitBytes = uint(policy.minHeapLimitBytes, 1); const maxHeapLimitBytes = uint(policy.maxHeapLimitBytes, minHeapLimitBytes);
        return { id, oldSpaceMiB, minHeapLimitBytes, maxHeapLimitBytes };
      }) };
  });
  if (!result.runtimes.some(runtime => runtime.runtimeId === result.runtime.runtimeId && runtime.runtimeDigest === result.runtime.runtimeDigest)) fail('E_ADAPTER_UNSUPPORTED', 'Current runtime is outside the trusted catalogue');
  return result;
}
export function fingerprint(identity) {
  return { installGeneration: identity.installGeneration, appBuildDigest: identity.appBuildDigest, runtimeDigest: identity.runtime.runtimeDigest,
    launchConfigRevision: identity.launchConfig.revision, launchConfigDigest: identity.launchConfig.digest, controlledFlagsDigest: identity.controlledFlagsDigest,
    relevantEnvironmentDigest: identity.relevantEnvironmentDigest, adapterProtocol: identity.adapterProtocol, helperDigest: identity.helperDigest };
}
export function observationFingerprint(identity) { return hash({ installId: identity.installId, profileScopeId: identity.profileScopeId, ...fingerprint(identity) }); }
export function assertPreflight(receipt, plan) {
  if (!receipt || receipt.ok !== true || receipt.installGeneration !== plan.fingerprint.installGeneration || receipt.launchConfigRevision !== plan.fingerprint.launchConfigRevision || receipt.launchConfigDigest !== plan.fingerprint.launchConfigDigest || receipt.resourceSetDigest !== plan.resourceSetDigest) fail('E_PLAN_STALE', 'Preflight did not confirm the approved installation and resources', { effectState: 'none', recovery: 'replan' });
}
export function assertPrepared(receipt, op) {
  if (!receipt || receipt.operationId !== op.operationId || receipt.handoffAccepted !== true || receipt.maintenanceLockHeld !== true || receipt.recoveryMaterialDurable !== true || receipt.installGeneration !== op.plan.fingerprint.installGeneration || receipt.expectedRevision !== op.plan.fingerprint.launchConfigRevision || receipt.expectedConfigDigest !== op.plan.fingerprint.launchConfigDigest) fail('E_EFFECT_UNKNOWN', 'The external executor did not prove a durable handoff', { effectState: 'unknown' });
  return { operationId: op.operationId, handoffAccepted: true, maintenanceLockHeld: true, recoveryMaterialDurable: true, installGeneration: receipt.installGeneration, expectedRevision: receipt.expectedRevision, expectedConfigDigest: receipt.expectedConfigDigest };
}
export function stopped(receipts, identities) {
  if (!Array.isArray(receipts) || !identities.length) fail('E_OLD_PROCESS_ALIVE', 'No verified process exit evidence', { effectState: 'unknown' });
  return identities.map(identity => {
    const receipt = receipts.find(r => r && sameProcess({ ...r, startTime: typeof r.startTime === 'string' ? iso(r.startTime) : null }, identity));
    if (!receipt || receipt.exited !== true || receipt.shutdownAcknowledged !== true || !Number.isInteger(receipt.exitCode)) fail('E_OLD_PROCESS_ALIVE', 'The controlled instance has not proved its exit', { effectState: 'unknown' });
    return { ...identity, exited: true, shutdownAcknowledged: true, exitCode: receipt.exitCode };
  });
}
export function activation(receipt, op) {
  const f = op.plan.fingerprint;
  if (!receipt || receipt.operationId !== op.operationId || receipt.casApplied !== true || receipt.installGeneration !== f.installGeneration || receipt.previousRevision !== f.launchConfigRevision || receipt.previousConfigDigest !== f.launchConfigDigest || receipt.runtimeDigest !== op.plan.verification.requiredRuntimeDigest) fail('E_CONFIG_CONFLICT', 'Activation did not prove the approved compare-and-swap', { effectState: 'unknown' });
  uint(receipt.launchConfigRevision, f.launchConfigRevision + 1); digest(receipt.launchConfigDigest);
  return { operationId: op.operationId, casApplied: true, installGeneration: receipt.installGeneration, previousRevision: receipt.previousRevision, previousConfigDigest: receipt.previousConfigDigest, launchConfigRevision: receipt.launchConfigRevision, launchConfigDigest: receipt.launchConfigDigest, runtimeDigest: receipt.runtimeDigest };
}
export function launch(receipt, intent, operationId, oldIdentity) {
  if (!receipt || receipt.operationId !== operationId || receipt.launchAttemptId !== intent.launchAttemptId || hash(receipt.bootNonce) !== intent.bootNonceDigest) fail('E_EFFECT_UNKNOWN', 'Launch identity does not match its durable intent', { effectState: 'unknown' });
  const identity = processIdentity(receipt);
  if (identity.hostRunId === oldIdentity.hostRunId || (identity.pid === oldIdentity.pid && identity.startTime === oldIdentity.startTime)) fail('E_EFFECT_UNKNOWN', 'A new controlled host identity is required', { effectState: 'unknown' });
  return { operationId, launchAttemptId: intent.launchAttemptId, bootNonceDigest: intent.bootNonceDigest, ...identity };
}
export function health(receipt, op, { recovery = false, now = Date.now() } = {}) {
  const attempt = recovery ? op.recoveryLaunch : op.launch;
  const expected = recovery ? op.plan.previous : { runtimeDigest: op.plan.verification.requiredRuntimeDigest, launchConfigDigest: op.activation?.launchConfigDigest, oldSpaceMiB: op.plan.verification.oldSpaceMiB, heapPolicy: op.plan.verification.heapPolicy };
  if (!attempt || !receipt || receipt.schemaVersion !== 1 || receipt.authenticatedProof !== true || (receipt.readinessKind ?? 'desktop') !== (op.plan.verification.readinessKind ?? 'desktop') || receipt.operationId !== op.operationId || receipt.launchAttemptId !== attempt.launchAttemptId || typeof receipt.bootNonce !== 'string' || hash(receipt.bootNonce) !== attempt.bootNonceDigest || !sameProcess(processIdentity(receipt), attempt) || receipt.installGeneration !== op.plan.fingerprint.installGeneration || receipt.runtimeDigest !== expected.runtimeDigest || receipt.launchConfigDigest !== (recovery ? op.rollback?.restoredConfigDigest : expected.launchConfigDigest) || receipt.ipcProtocol !== 1 || receipt.mainIsolate?.isMainThread !== true || receipt.mainIsolate?.threadId !== 0 || receipt.desktopReady !== true || receipt.authentication?.ok !== true || !Number.isSafeInteger(receipt.stableWindowMs) || receipt.stableWindowMs < STABLE_WINDOW_MS || typeof receipt.nodeVersion !== 'string' || !receipt.nodeVersion || typeof receipt.v8Version !== 'string' || !receipt.v8Version || !(receipt.electronVersion === null || typeof receipt.electronVersion === 'string')) fail('E_HEALTH_TIMEOUT', 'The authenticated host, desktop and launch identity were not verified', { effectState: 'applied' });
  const issued = Date.parse(receipt.issuedAt);
  if (!Number.isFinite(issued) || issued < Date.parse(attempt.requestedAt) || issued > now + 5_000 || now - issued > 120_000) fail('E_HEALTH_TIMEOUT', 'The host health receipt is stale', { effectState: 'applied' });
  const policy = expected.heapPolicy;
  if (!policy || receipt.actualOldSpaceArgMiB !== expected.oldSpaceMiB || !Number.isSafeInteger(receipt.observedHeapLimitBytes) || receipt.observedHeapLimitBytes < policy.minHeapLimitBytes || receipt.observedHeapLimitBytes > policy.maxHeapLimitBytes) fail('E_HEAP_TARGET_UNREACHED', 'The real host heap does not meet the approved runtime policy', { effectState: 'applied' });
  return { schemaVersion: 1, readinessKind: receipt.readinessKind ?? 'desktop', operationId: op.operationId, launchAttemptId: attempt.launchAttemptId, hostRunId: attempt.hostRunId, pid: attempt.pid, startTime: attempt.startTime,
    installGeneration: receipt.installGeneration, runtimeDigest: receipt.runtimeDigest, launchConfigDigest: receipt.launchConfigDigest, mainIsolate: { isMainThread: true, threadId: 0 }, actualOldSpaceArgMiB: receipt.actualOldSpaceArgMiB, observedHeapLimitBytes: receipt.observedHeapLimitBytes,
    nodeVersion: receipt.nodeVersion.slice(0, 64), v8Version: receipt.v8Version.slice(0, 64), electronVersion: receipt.electronVersion?.slice(0, 64) ?? null, ipcProtocol: 1, desktopReady: true, authentication: { ok: true }, stableWindowMs: receipt.stableWindowMs, issuedAt: iso(issued), authenticatedProof: true };
}
