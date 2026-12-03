import { createHash } from 'node:crypto';

export const PROTOCOL = 1;
export const MAX_REQUEST_MS = 120000;
export const REQUEST_TYPE = 'runtime-manager';
export const RESPONSE_TYPE = 'runtime-manager-result';
export const RUNTIME_IDS = Object.freeze(['packaged-node', 'packaged-electron']);
export const CAPABILITIES = Object.freeze({
  protocol: PROTOCOL, localRc5Adapter: true, runtimeInfo: true, launchConfig: true,
  nativeConfirmation: true, deferredApply: true, runtimeDefault: true, transactionalRestart: false,
  externalExecutorRequired: true, automaticQuit: false,
});
export class DesktopBridgeError extends Error {
  constructor(code, message) { super(message); this.name = 'DesktopBridgeError'; this.code = code; }
}
export function fail(code, message) { throw new DesktopBridgeError(code, message); }
export function record(value, keys, label = 'request') {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Object.keys(value).some(key => !keys.includes(key))) fail('E_INPUT', 'Invalid ' + label);
  return value;
}
export function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
export function canonical(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean'
    || typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  record(value, Object.keys(value));
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}
export const digest = value => sha256(canonical(value));
export function runtimeId(value) {
  if (!RUNTIME_IDS.includes(value)) fail('E_RUNTIME', 'Only packaged-node and packaged-electron are supported');
  return value;
}
export function oldSpace(value, { preserve = true } = {}) {
  record(value, ['mode', 'limitMiB'], 'old-space policy');
  if (value.mode === 'preserve' && preserve && !Object.hasOwn(value, 'limitMiB')) return { mode: 'preserve' };
  if (value.mode === 'runtime-default' && !Object.hasOwn(value, 'limitMiB')) return { mode: 'runtime-default' };
  if (value.mode !== 'explicit' || !Number.isSafeInteger(value.limitMiB)
    || value.limitMiB < 256 || value.limitMiB > 32768 || value.limitMiB % 256 !== 0) {
    fail('E_HEAP', 'Old-space must be 256..32768 MiB in 256 MiB steps');
  }
  return { mode: 'explicit', limitMiB: value.limitMiB };
}
export function expected(value) {
  record(value, ['generation', 'revision', 'digest'], 'expected revision');
  if (typeof value.generation !== 'string' || !/^[a-f0-9]{64}$/.test(value.generation)
    || typeof value.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.digest)
    || !Number.isSafeInteger(value.revision) || value.revision < 0) fail('E_INPUT', 'Invalid expected revision');
  return { generation: value.generation, revision: value.revision, digest: value.digest };
}
export function configureInput(value) {
  record(value, ['expected', 'runtimeId', 'oldSpace']);
  return { expected: expected(value.expected), runtimeId: runtimeId(value.runtimeId), oldSpace: oldSpace(value.oldSpace) };
}
export function applyInput(value) {
  record(value, ['expected']); return { expected: expected(value.expected) };
}
export function parseRequest(value) {
  record(value, ['type', 'protocol', 'requestId', 'operation', 'input', 'expiresAt'], 'IPC envelope');
  if (value.type !== REQUEST_TYPE || value.protocol !== PROTOCOL || typeof value.requestId !== 'string'
    || !/^[a-f0-9]{32}$/.test(value.requestId)) fail('E_INPUT', 'Invalid IPC envelope');
  if (!Number.isSafeInteger(value.expiresAt) || value.expiresAt <= 0) fail('E_INPUT', 'A bounded request deadline is required');
  if (value.operation === 'inspect') { record(value.input, []); return { ...value, input: {} }; }
  if (value.operation === 'configure') return { ...value, input: configureInput(value.input) };
  if (value.operation === 'apply') return { ...value, input: applyInput(value.input) };
  fail('E_INPUT', 'Unsupported bridge operation');
}
export function publicError(error) {
  return { code: error instanceof DesktopBridgeError ? error.code : 'E_BRIDGE',
    message: error instanceof DesktopBridgeError ? error.message : 'Desktop bridge operation failed' };
}
