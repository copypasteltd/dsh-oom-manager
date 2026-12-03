export class OomError extends Error {
  constructor(code, message, { phase = null, effectState = 'none', recovery = 'manual', details = null } = {}) {
    super(message); this.name = 'OomError'; Object.assign(this, { code, phase, effectState, recovery, details });
  }
}
export function publicError(error) {
  if (error instanceof OomError) return { code: error.code, message: error.message, phase: error.phase, effectState: error.effectState, recovery: error.recovery };
  return { code: 'E_INTERNAL', message: 'The operation could not complete. Inspect the local diagnostic report.', phase: null, effectState: 'unknown', recovery: 'status' };
}
export function object(input, keys, label = 'request') {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !keys.includes(k))) throw new OomError('E_INPUT', 'Invalid ' + label);
  return input;
}
export function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new OomError('E_INPUT', 'Invalid ' + label);
  return value;
}
