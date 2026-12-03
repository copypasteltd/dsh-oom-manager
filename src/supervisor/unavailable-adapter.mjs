import { OomError } from '../shared/errors.mjs';

export const UNAVAILABLE_REASON = Object.freeze({ capability: 'canRestartSafely', code: 'E_BRIDGE_UNAVAILABLE', detail: 'This DSH installation has no verified cooperative launcher bridge. Diagnostics remain available; runtime changes and restart are unavailable.' });

/** The default never falls back to terminal commands, IPC guesses or ASAR edits. */
export class UnavailableAdapter {
  async capabilities() {
    return { protocolVersion: 1, adapterId: null, adapterVersion: null, installGeneration: null, canInspect: false, canPlan: false,
      canAcquireRuntime: false, canApplyLaunchConfig: false, canSwitchRuntime: false, canRestartSafely: false, canRollbackOwnedChange: false,
      reasons: [{ ...UNAVAILABLE_REASON }] };
  }
  async inspectInstallation() { throw new OomError('E_BRIDGE_UNAVAILABLE', UNAVAILABLE_REASON.detail, { effectState: 'none', recovery: 'install-supported-bridge' }); }
}
export function adapterUnavailable() { return new UnavailableAdapter(); }
