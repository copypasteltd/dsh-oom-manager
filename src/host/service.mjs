import { RuntimeInspector, BoundedHistory, PressureRules } from './runtime.mjs';
import { JsonStore } from './store.mjs';
import { DEFAULT_MONITORING, DEFAULT_TARGET, monitoringConfig, launchTarget } from '../shared/config.mjs';
import { OomError, object, integer } from '../shared/errors.mjs';
import { readCrashes, sanitizeDiagnostic } from './diagnostics.mjs';

const id = (value, label = 'identifier') => { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) throw new OomError('E_INPUT', 'Invalid ' + label); return value; };
const hash = value => { if (typeof value !== 'string' || !/^(?:sha256:)?[a-f0-9]{64}$/.test(value)) throw new OomError('E_INPUT', 'Invalid fingerprint'); return value; };
// Validate without invoking accessors/toJSON or recursively serializing hostile graphs.
function requestSnapshot(value) {
  let nodes = 0, bytes = 0; const seen = new Set();
  function visit(input, depth = 0) {
    if (++nodes > 2048 || depth > 24) throw new OomError('E_INPUT', 'Request is too complex');
    let result;
    if (input === null || typeof input === 'boolean' || typeof input === 'number' && Number.isFinite(input)) result = input;
    else if (typeof input === 'string') { bytes += Buffer.byteLength(input); result = input; }
    else {
      if (!input || typeof input !== 'object' || seen.has(input) || ![Object.prototype, null, Array.prototype].includes(Object.getPrototypeOf(input))) throw new OomError('E_INPUT', 'Request must contain plain JSON values');
      seen.add(input); result = Array.isArray(input) ? [] : Object.create(null);
      for (const key of Reflect.ownKeys(input)) {
        if (Array.isArray(input) && key === 'length') continue;
        const descriptor = Object.getOwnPropertyDescriptor(input, key);
        if (typeof key !== 'string' || !descriptor?.enumerable || !Object.hasOwn(descriptor, 'value') || ['__proto__', 'prototype', 'constructor'].includes(key)) throw new OomError('E_INPUT', 'Invalid request property');
        bytes += Buffer.byteLength(key) + 4;
        result[key] = visit(descriptor.value, depth + 1);
      }
      seen.delete(input);
    }
    bytes += 8; if (bytes > 16384) throw new OomError('E_INPUT', 'Request is too large'); return result;
  }
  try { const result = visit(value); if (Buffer.byteLength(JSON.stringify(result)) > 16384) throw new OomError('E_INPUT', 'Request is too large'); return result; } catch (error) { if (error instanceof OomError) throw error; throw new OomError('E_INPUT', 'Invalid request'); }
}
function awaitSignal(work, signal) {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(new OomError('E_ABORTED', 'Request cancelled')); };
    const cleanup = () => signal.removeEventListener('abort', abort);
    signal.addEventListener('abort', abort, { once: true });
    work.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
    if (signal.aborted) abort();
  });
}
export const unavailableCapabilities = () => ({ protocolVersion: 1, adapterId: null, adapterVersion: null, installGeneration: null, canInspect: true, canPlan: false, canAcquireRuntime: false, canApplyLaunchConfig: false, canSwitchRuntime: false, canSelectRuntimeNextLaunch: false, canRestartSafely: false, canPrepareNormalRestart: false, canPrepareRestart: false, supportsRuntimeDefault: false, runtimeDefault: false, canConfigureNextLaunch: false, canRollbackOwnedChange: false, runtimes: [], reasons: [{ capability: 'launch-management', code: 'E_BRIDGE_UNAVAILABLE', detail: 'No verified launcher bridge is connected. Diagnostics and saved drafts remain available.' }] });
export class OomService {
  constructor({ stateDirectory, logDirectory = null, inspector = new RuntimeInspector(), clock = () => Date.now(), supervisor = null, bridge = null } = {}) {
    Object.assign(this, { clock, inspector, logDirectory, supervisor, bridge }); this.store = new JsonStore(stateDirectory);
    this.config = { ...DEFAULT_MONITORING }; this.history = new BoundedHistory(); this.rules = new PressureRules(this.config);
    this.closed = false; this.lastRefresh = null; this.crashCache = null; this.lastCrashAt = 0; this.scope = inspector.scope; this.scanController = new AbortController();
    this.initialized = this.initialize(); this.initialized.catch(() => {});
  }
  assertOpen() { if (this.closed) throw new OomError('E_DISPOSED', 'Plugin is stopped'); }
  async ready() { this.assertOpen(); await this.initialized; this.assertOpen(); }
  async initialize() {
    const saved = await this.store.read('monitoring', DEFAULT_MONITORING); if (this.closed) return;
    integer(saved.revision, 0, Number.MAX_SAFE_INTEGER, 'configuration revision');
    this.config = monitoringConfig(saved, { revision: saved.revision }); this.history.configure(this.config.historyMaxSamples); this.rules.configure(this.config); this.takeSample(); this.arm();
  }
  takeSample() {
    if (this.closed) return;
    try { const sample = this.inspector.sample(); this.lastSample = sample; this.pressure = this.rules.observe(sample); this.history.add(sample); }
    catch { this.lastSample = { ...(this.lastSample ?? {}), sampledAt: new Date(this.clock()).toISOString(), validity: 'unavailable', missingReasons: { sampler: 'Sample failed' } }; this.pressure = { level: 'unknown', ratio: null, reason: 'sample-unavailable' }; }
  }
  arm() { clearTimeout(this.timer); this.timer = null; if (!this.config.enabled || this.closed) return; this.timer = setTimeout(() => { this.takeSample(); this.arm(); }, this.config.sampleIntervalMs); this.timer.unref?.(); }
  async capabilities() { await this.ready(); try { const backend = this.bridge ?? this.supervisor; if (backend) return await backend.capabilities(); } catch {} return unavailableCapabilities(); }
  async inspect(input = {}) {
    input = requestSnapshot(input); object(input, ['refresh'], 'inspection'); if (input.refresh !== undefined && typeof input.refresh !== 'boolean') throw new OomError('E_INPUT', 'Invalid refresh flag');
    await this.ready();
    if (input.refresh) { const now = this.clock(); if (this.lastRefresh !== null && now - this.lastRefresh < 5000) throw new OomError('E_RATE_LIMIT', 'Refresh is available once every five seconds'); this.lastRefresh = now; this.takeSample(); }
    if (!this.inspectFlight) {
      const work = this.inspectOnce(); this.inspectFlight = work;
      work.then(() => { if (this.inspectFlight === work) this.inspectFlight = null; }, () => { if (this.inspectFlight === work) this.inspectFlight = null; });
    }
    return structuredClone(await this.inspectFlight);
  }
  async inspectOnce() {
    const details = this.inspector.describe(), sample = structuredClone(this.lastSample);
    if (this.clock() - Date.parse(sample.sampledAt) > Math.max(this.config.sampleIntervalMs * 3, 30000)) sample.validity = 'stale';
    const caps = await this.capabilities(); let bridgeReport = null; const backend = this.bridge ?? this.supervisor;
    if (backend) { try { bridgeReport = await backend.inspect(); } catch {} } this.assertOpen();
    return { schemaVersion: 1, observationFingerprint: bridgeReport?.observationFingerprint ?? null, installId: bridgeReport?.installId ?? null, sampledAt: sample.sampledAt, coverage: { complete: false, limitations: ['Metrics describe this Host isolate; other workers and native allocations are not aggregated.', 'OS private commit is unavailable without a platform provider.'] }, ...details, sample, pressure: structuredClone(this.pressure), capabilities: caps, launch: { committedRevision: bridgeReport?.launchConfig?.revision ?? null, committedConfigDigest: bridgeReport?.launchConfig?.digest ?? null, requestedOldSpaceMiB: details.requestedOldSpaceMiB, observedHeapLimitBytes: sample.heapSizeLimitBytes, verification: bridgeReport?.verification ?? 'unverified' } };
  }
  async getHistory(input = {}) {
    input = requestSnapshot(input); object(input, ['historyScopeKey', 'afterSequence', 'limit'], 'history request');
    if (input.historyScopeKey !== undefined) id(input.historyScopeKey, 'history scope');
    const limit = input.limit === undefined ? 720 : integer(input.limit, 1, 720, 'history limit');
    const after = input.afterSequence === undefined ? 0 : integer(input.afterSequence, 0, Number.MAX_SAFE_INTEGER, 'history sequence'); await this.ready();
    if (input.historyScopeKey !== undefined && input.historyScopeKey !== this.inspector.scope) return { scopeKey: this.inspector.scope, samples: [], truncated: false, identityChanged: true };
    const samples = []; let bytes = 0, truncated = false;
    for (const { sample } of this.history.rows) {
      if (sample.sequence <= after) continue;
      const size = Buffer.byteLength(JSON.stringify(sample)) + 1;
      if (samples.length >= limit || bytes + size > 119000) { truncated = true; break; }
      samples.push(structuredClone(sample)); bytes += size;
    }
    return { scopeKey: this.inspector.scope, samples, truncated };
  }
  async getMonitoring() { await this.ready(); return structuredClone(this.config); }
  async updateMonitoring(input) {
    input = requestSnapshot(input); object(input, ['config', 'expectedRevision'], 'monitoring update'); integer(input.expectedRevision, 0, Number.MAX_SAFE_INTEGER - 1, 'configuration revision'); const candidate = monitoringConfig(input.config); await this.ready();
    const saved = await this.store.update('monitoring', input.expectedRevision, () => candidate, DEFAULT_MONITORING);
    if (!this.closed) { this.config = saved; this.history.configure(saved.historyMaxSamples); this.rules.configure(saved); this.arm(); } return structuredClone(saved);
  }
  async getDraft() { await this.ready(); const saved = await this.store.read('draft', { schemaVersion: 1, revision: 0, target: DEFAULT_TARGET }); object(saved, ['schemaVersion', 'revision', 'target'], 'stored draft'); if (saved.schemaVersion !== 1) throw new OomError('E_STORAGE', 'Unsupported draft schema'); integer(saved.revision, 0, Number.MAX_SAFE_INTEGER, 'draft revision'); return { ...saved, target: launchTarget(saved.target) }; }
  async saveDraft(input) { input = requestSnapshot(input); object(input, ['target', 'expectedRevision'], 'draft update'); integer(input.expectedRevision, 0, Number.MAX_SAFE_INTEGER - 1, 'draft revision'); const target = launchTarget(input.target); await this.ready(); return this.store.update('draft', input.expectedRevision, () => ({ schemaVersion: 1, target }), { schemaVersion: 1, revision: 0, target: DEFAULT_TARGET }); }
  async crashes(input = {}, signal) {
    input = requestSnapshot(input); object(input, ['limit'], 'crash request'); const limit = input.limit === undefined ? 10 : integer(input.limit, 1, 10, 'crash count'); await this.ready();
    if (signal?.aborted) throw new OomError('E_ABORTED', 'Request cancelled');
    if (!this.logDirectory) return { reports: [], coverage: { complete: false, filesRead: 0, bytesRead: 0, truncated: false, unavailableFiles: 0, limitations: ['No configured Desktop crash log directory.'] } };
    if (!(this.crashCache && this.clock() >= this.lastCrashAt && this.clock() - this.lastCrashAt < 30000)) {
      if (!this.crashFlight) {
        const work = readCrashes({ logDirectory: this.logDirectory, limit: 10, signal: this.scanController.signal }).then(report => { if (!this.closed) { this.crashCache = report; this.lastCrashAt = this.clock(); } return report; });
        this.crashFlight = work; work.then(() => { if (this.crashFlight === work) this.crashFlight = null; }, () => { if (this.crashFlight === work) this.crashFlight = null; });
      }
      const report = await awaitSignal(this.crashFlight, signal); this.assertOpen(); return this.crashResult(report, limit);
    }
    return this.crashResult(this.crashCache, limit);
  }
  crashResult(report, limit) { const result = structuredClone(report); if (result.reports.length > limit) { result.reports.length = limit; result.coverage.truncated = true; } return result; }
  async plan(input, ownerId) { input = requestSnapshot(input); object(input, ['draftRevision', 'observationFingerprint'], 'launch plan'); integer(input.draftRevision, 0, Number.MAX_SAFE_INTEGER, 'draft revision'); if (input.observationFingerprint !== null) hash(input.observationFingerprint); id(ownerId, 'owner ID'); const draft = await this.getDraft(); if (draft.revision !== input.draftRevision) throw new OomError('E_CONFIG_CONFLICT', 'Launch draft changed; reload'); const backend = this.bridge ?? this.supervisor; if (backend) return backend.plan({ target: draft.target, observationFingerprint: input.observationFingerprint, ownerId }); throw new OomError('E_BRIDGE_UNAVAILABLE', 'A verified launcher bridge is required', { recovery: 'manual' }); }
  async exportPreview() {
    const report = await this.inspect(), crash = sanitizeDiagnostic(await this.crashes());
    const { engine, pid, nodeVersion, v8Version, electronVersion, platform, arch, isMainThread, threadId, uptimeSeconds } = report.host;
    const output = { schemaVersion: 1, generatedAt: new Date(this.clock()).toISOString(), host: { engine, pid, nodeVersion, v8Version, electronVersion, platform, arch, isMainThread, threadId, uptimeSeconds }, sample: report.sample, buildFlags: report.buildFlags, launch: report.launch, pressure: report.pressure, crashes: crash, limitations: report.coverage.limitations };
    const text = JSON.stringify(output, null, 2); if (Buffer.byteLength(text) > 1048576) throw new OomError('E_OUTPUT_LIMIT', 'Diagnostic export exceeds one MiB'); return { filename: 'dsh-oom-diagnostic.json', text };
  }
  async dispatch(method, payload = {}, auth = {}, signal) {
    if (auth?.canRead !== true) throw new OomError('E_PERMISSION_DENIED', 'Authenticated owner access is required');
    try { id(auth.ownerId, 'owner ID'); } catch { throw new OomError('E_PERMISSION_DENIED', 'Authenticated owner identity is required'); }
    if (['updateMonitoringConfig', 'saveDraft', 'plan', 'apply', 'prepareRestart', 'cancel'].includes(method) && auth.canConfigure !== true) throw new OomError('E_PERMISSION_DENIED', 'Only the local owner browser may change settings');
    if ((this.activeRequests ?? 0) >= 32) throw new OomError('E_RATE_LIMIT', 'Too many pending plugin requests');
    this.activeRequests = (this.activeRequests ?? 0) + 1;
    try { return await this.dispatchRequest(method, payload, auth, signal); } finally { this.activeRequests--; }
  }
  async dispatchRequest(method, payload, auth, signal) {
    payload = requestSnapshot(payload); await this.ready(); if (signal?.aborted) throw new OomError('E_ABORTED', 'Request cancelled'); const backend = this.bridge ?? this.supervisor;
    switch (method) {
      case 'inspect': return this.inspect(payload);
      case 'history': return this.getHistory(payload);
      case 'capabilities': object(payload, []); return this.capabilities();
      case 'crashes': return this.crashes(payload, signal);
      case 'getMonitoringConfig': object(payload, []); return this.getMonitoring();
      case 'updateMonitoringConfig': return this.updateMonitoring(payload);
      case 'getDraft': object(payload, []); return this.getDraft();
      case 'saveDraft': return this.saveDraft(payload);
      case 'plan': return this.plan(payload, auth.ownerId);
      case 'apply': object(payload, ['planId', 'planDigest', 'requestId'], 'apply'); id(payload.planId); hash(payload.planDigest); id(payload.requestId); if (backend) return backend.apply({ ...payload, ownerId: auth.ownerId }); break;
      case 'prepareRestart': object(payload, ['operationId', 'expectedStateRevision', 'requestId'], 'restart preparation'); id(payload.operationId); id(payload.requestId); integer(payload.expectedStateRevision, 1, Number.MAX_SAFE_INTEGER, 'state revision'); if (this.bridge?.prepareRestart) return this.bridge.prepareRestart({ ...payload, ownerId: auth.ownerId }); throw new OomError('E_ADAPTER_UNSUPPORTED', 'This adapter cannot prepare a native restart helper');
      case 'status': object(payload, ['operationId']); id(payload.operationId); if (backend) return backend.status(payload.operationId, { ownerId: auth.ownerId }); break;
      case 'cancel': object(payload, ['operationId', 'expectedStateRevision']); id(payload.operationId); integer(payload.expectedStateRevision, 0, Number.MAX_SAFE_INTEGER, 'state revision'); if (backend) return backend.cancel(payload.operationId, { ownerId: auth.ownerId, expectedStateRevision: payload.expectedStateRevision }); break;
      case 'exportPreview': object(payload, []); return this.exportPreview();
      default: throw new OomError('E_METHOD', 'Unsupported plugin method');
    }
    throw new OomError('E_BRIDGE_UNAVAILABLE', 'A verified launcher bridge is required');
  }
  dispose() {
    if (!this.disposing) { this.closed = true; clearTimeout(this.timer); this.timer = null; this.scanController.abort(); this.disposing = (async () => { await this.initialized.catch(() => {}); await this.store.close(); await this.crashFlight?.catch(() => {}); this.history.rows = []; this.history.bytes = 0; this.crashCache = null; })(); }
    return this.disposing;
  }
}
