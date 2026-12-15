import { randomBytes } from 'node:crypto';
import { legacyDesktopSupported } from '../../src/shared/runtime-support.mjs';
import { CAPABILITIES, MAX_REQUEST_MS, PROTOCOL, REQUEST_TYPE, RESPONSE_TYPE, DesktopBridgeError, applyInput, configureInput, fail, record } from './protocol.mjs';

// This transport is only for the Host process already owned by the patched shell.
// It creates no HTTP endpoint, socket listener, or renderer IPC authority.
export function createCooperativeDesktopAdapter({ processObject = process, timeoutMs = 120000, legacyOptIn = false, runtimeIdentity } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_REQUEST_MS) fail('E_INPUT', 'Invalid bridge timeout');
  // Legacy private IPC is unsafe on current Desktop protocol 5.
  const proof = runtimeIdentity && Object.freeze({ ...runtimeIdentity });
  const supported = () => processObject.env?.DSH_OOM_BRIDGE_PROTOCOL === '1' && legacyDesktopSupported({ legacyOptIn, runtimeIdentity: proof, processObject });
  const pending = new Map(); let disposed = false;
  const rejectAll = () => { for (const item of pending.values()) item.reject(new DesktopBridgeError('E_BRIDGE_UNAVAILABLE', 'Desktop parent IPC disconnected')); };
  const onMessage = message => {
    if (!message || message.type !== RESPONSE_TYPE || message.protocol !== PROTOCOL || typeof message.requestId !== 'string') return;
    const item = pending.get(message.requestId); if (!item) return;
    if (Date.now() >= item.expiresAt || performance.now() - item.started >= timeoutMs) {
      item.reject(new DesktopBridgeError('E_BRIDGE_UNAVAILABLE', 'Desktop confirmation deadline elapsed; inspect before retrying')); return;
    }
    try {
      record(message, ['type', 'protocol', 'requestId', 'ok', 'result', 'error'], 'IPC response');
      if (message.ok === true && !Object.hasOwn(message, 'error') && Object.hasOwn(message, 'result')) item.resolve(message.result);
      else if (message.ok === false && !Object.hasOwn(message, 'result')) {
        record(message.error, ['code', 'message'], 'bridge error');
        if (typeof message.error.code !== 'string' || !/^E_[A-Z_]{1,48}$/.test(message.error.code)) fail('E_BRIDGE', 'Invalid bridge error');
        // The parent controls the text; still bound it and never expose stack/details.
        item.reject(new DesktopBridgeError(message.error.code, typeof message.error.message === 'string' ? message.error.message.slice(0, 200) : 'Desktop bridge rejected request'));
      } else fail('E_BRIDGE', 'Invalid bridge response');
    } catch { item.reject(new DesktopBridgeError('E_BRIDGE', 'Invalid desktop bridge response')); }
  };
  processObject.on?.('message', onMessage); processObject.on?.('disconnect', rejectAll);
  async function request(operation, input) {
    if (!supported() || disposed || !processObject.connected || typeof processObject.send !== 'function') fail('E_BRIDGE_UNAVAILABLE', 'An explicitly selected verified legacy rc.5 Desktop owner is required');
    if (pending.size) fail('E_BRIDGE_BUSY', 'A Desktop confirmation is already pending');
    const requestId = randomBytes(16).toString('hex'), expiresAt = Date.now() + timeoutMs; let timer;
    try {
      return await new Promise((resolve, reject) => {
        pending.set(requestId, { resolve, reject, expiresAt, started: performance.now() });
        timer = setTimeout(() => reject(new DesktopBridgeError('E_BRIDGE_UNAVAILABLE', 'Desktop parent did not respond; inspect before retrying')), timeoutMs);
        processObject.send({ type: REQUEST_TYPE, protocol: PROTOCOL, requestId, operation, input, expiresAt }, error => { if (error) reject(new DesktopBridgeError('E_BRIDGE_UNAVAILABLE', 'Desktop parent IPC failed')); });
      });
    } finally { clearTimeout(timer); pending.delete(requestId); }
  }
  return Object.freeze({
    capabilities: () => {
      const connected = supported() && !disposed && processObject.connected === true;
      return { ...CAPABILITIES, runtimeInfo: connected, launchConfig: connected, nativeConfirmation: connected, deferredApply: connected, connected };
    },
    inspectRuntime: () => request('inspect', {}),
    inspectLaunchConfig: async () => (await request('inspect', {})).launchConfig,
    requestConfigure: input => request('configure', configureInput(input)),
    requestNativeApply: input => request('apply', applyInput(input)),
    dispose() { disposed = true; processObject.removeListener?.('message', onMessage); processObject.removeListener?.('disconnect', rejectAll); rejectAll(); },
  });
}
