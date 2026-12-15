# Historical managed DSH Host adapter — archived experiment

**0.2.0 status (2026-12-15): retained DSH 0.2.2-rc.5 / Node 24.21.0 isolated experimental source, not current DSH 0.3 Desktop compatibility.** Legacy construction requires explicit `legacyOptIn:true` and exact version/hash/manifest proof; an opt-in flag alone cannot qualify a runtime. The ordinary Host plugin does not construct this adapter or a Desktop facade. Launch remains fully disabled by default, including with the old protocol marker set.

The rc.2 10/10 result is official-service integration with synthetic credentials, not this managed launcher, Desktop/native protocol 5 or browser acceptance. Current production rc.1 repaired-package/UI acceptance is not yet recorded. Every runtime, launch and health result below retains its historical rc.5 scope.

This adapter owns a real, separately launched DSH Host. It does not attach to an existing desktop Host, modify an installed application, patch ASAR files, replace Electron, or expose arbitrary executable/argument/environment controls to a browser. It requires native Node24+, an operator-reviewed compatible runtime catalogue, a dedicated data directory, an external long-lived supervisor process, and an identity-pinned lifecycle guard installed as a real Host plugin.

The implementation was exercised on Windows x64 with the real unpacked DSH0.2.2-rc.5 Host and Node24.21.0. The tested profile is isolated, starts with empty credentials, and has no task, scheduler, session or provider bundles. Its real DSH authentication remains enabled. The included guard supports that profile only. Ordinary profiles with background work are unsupported until an independently validated guard proves their core admission, task safe points and unsaved state. A successful isolated test is not evidence for a production desktop/task profile.

## Native owner setup

Use absolute paths chosen by the trusted native operator. They must not come from Web/RPC input. The following example uses environment variables solely as operator-supplied native configuration; it deliberately contains no machine-specific paths or live values.

~~~js
import { ManagedHostAdapter, createManagedIsolatedProfile,
  inspectManagedRuntime } from './managed-host.mjs';
import { Supervisor, hash } from '../supervisor/index.mjs';

// Verify publisher trust, compatibility, architecture, dependencies and complete
// runtime bundle independently before constructing this local catalogue.
const runtime = await inspectManagedRuntime({
  legacyOptIn: true, // Also reads and verifies the selected legacy manifests.
  runtimeId: 'reviewed-node24-bundle',
  executable: process.env.MANAGED_NODE_EXECUTABLE,
  runtimeRoot: process.env.MANAGED_DSH_RUNTIME_ROOT,
  hostEntry: process.env.MANAGED_DSH_HOST_ENTRY,
  nodeVersion: '24.21.0',
  runtimeDigest: process.env.MANAGED_VERIFIED_RUNTIME_DIGEST,
  resourceSetDigest: process.env.MANAGED_VERIFIED_RESOURCE_SET_DIGEST,
  // Example format only. Supply ranges actually verified for this exact build.
  heapPolicies: [512, 768].map(oldSpaceMiB => ({
    id: 'reviewed-heap-' + oldSpaceMiB, oldSpaceMiB,
    minHeapLimitBytes: oldSpaceMiB * 1024 * 1024,
    maxHeapLimitBytes: (oldSpaceMiB + 384) * 1024 * 1024,
  })),
});

// This helper refuses a nonempty data root. It creates only the restricted
// isolated profile; it is not a migration/import path for user data.
const profile = await createManagedIsolatedProfile({
  dataDirectory: process.env.MANAGED_EMPTY_DATA_DIRECTORY,
  // Optional: absolute operator-owned plugin root, for actual Host plugin tests.
  // pluginDirectory: process.env.MANAGED_OOM_PLUGIN_DIRECTORY,
});
const adapter = await ManagedHostAdapter.create({
  ...profile,
  stateDirectory: process.env.MANAGED_ADAPTER_STATE_DIRECTORY,
  catalog: [runtime],
  initialRuntimeId: runtime.runtimeId,
  initialOldSpace: {mode:'explicit',limitMiB:512},
});
const supervisor = new Supervisor({
  adapter,
  stateDirectory: process.env.MANAGED_SUPERVISOR_STATE_DIRECTORY,
  // Bind the actual trusted native desktop confirmation implementation.
  // Display the complete frozen plan including target, digest and one recovery.
  confirm: async plan => nativeConfirmationForExactPlan(plan),
});

try {
  const initial = await adapter.launchInitial();
  // Initial identity contains no raw boot nonce. Do not expose native adapter
  // methods or local paths as unrestricted Web commands.
  const observation = await supervisor.inspect();
  const plan = await supervisor.plan({
    target:{runtime:{mode:'preserve'},oldSpace:{mode:'explicit',limitMiB:768}},
    observationFingerprint:observation.observationFingerprint,
    ownerId:'authenticated-native-owner',
  });
  const operation = await supervisor.apply({
    planId:plan.planId,planDigest:plan.planDigest,
    requestId:crypto.randomUUID(),ownerId:'authenticated-native-owner',
  });
  // Keep this owner process alive through the terminal operation. Query using
  // operation.operationId; do not submit apply again after a transport timeout.
  const terminal = new Set(['COMMITTED','ABORTED','ROLLED_BACK','RECOVERY_REQUIRED']);
  let current;
  do {
    current = await supervisor.status(operation.operationId, {
      ownerId:'authenticated-native-owner',
    });
    if (!terminal.has(current.state)) {
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  } while (!terminal.has(current.state));
  // Report current.state/effectState. RECOVERY_REQUIRED is not success.
  // Do not automatically resubmit apply or delete a retained recovery lock.
} finally {
  // Invoke only after the transaction has settled. This sends stock DSH
  // shutdown IPC and requires shutdown-complete + actual exit. Never force-kill.
  // An unresolved transaction keeps its native maintenance/recovery lock.
  await adapter.close();
}
~~~

The example's nativeConfirmationForExactPlan and transaction-completion loop belong to the embedding application. A browser confirmation boolean is never a substitute. initialOldSpace is only used for a new owned configuration; an existing configuration is preserved and validated. Runtime selection uses catalogue IDs only. Runtime acquisition/download is outside this adapter.

inspectManagedRuntime computes stable local file identities. It does **not** prove publisher trust, release authenticity, complete-bundle compatibility, native addon ABI, or runtime provenance. Supply only independently reviewed runtime entries. Executable/Host/guard file changes, profile changes, protocol mismatches and unsupported Node builds fail closed. Runtime and profile files remain read-only to the isolated child; the child can write only its dedicated data root under the Node permission model.

## Lifecycle guard integration

ManagedHostAdapter.create requires an operator-pinned guard descriptor for mutation capability:

~~~js
lifecycleGuard: {
  id:'reviewed-core-aware-guard-v1',
  modulePath: absoluteNativePluginEntry,
  moduleDigest: verifiedModuleSha256,
  packageName:'operator-installed-guard-package', // defaults dsh-oom-managed-guard
  protocolVersion:1,
  readinessKind:'managed-headless',
  isolatedOnly:false,
}
~~~

The operator installs/configures that guard in the managed profile. The adapter checks that the profile actually resolves the pinned module, verifies its file identity, and requires its authenticated child-IPC handshake. Missing/not-live/unverified guard means canPlan/canApplyLaunchConfig/canRestartSafely are false. A third-party core-aware guard is an integration contract, not a bundled tested capability.

The guard uses inherited parent-child IPC only, never a public unauthenticated HTTP controller. Requests have type dsh-oom-managed-request, protocolVersion1, random requestId, per-launch bootNonce, fixed action initialize/probe/quiesce/resume and deadlineAt. Responses use dsh-oom-managed-response and repeat requestId/bootNonce; successful replies carry ok:true/data, failures carry a bounded error. The native adapter accepts replies only from its exact owned child and pending request. The guard must never publish that nonce, tokens, cookies or arbitrary process data.

A probe attests guardId, lifecycleGuardVerified:true, readinessKind:'managed-headless', approved profileDigest, actual PID/startTime, real isMainThread/threadId, actual old-space argument, actual V8 heap limit and actual Node/V8/Electron versions. Quiesce must prove safe:true, admissionClosed:true, unsavedStateSafe:true, tasksDrained:true and the same profileDigest after blocking new admission and draining existing work. Resume must restore admission for a safe pre-switch abort. A core-aware guard must implement those facts for all supported task/scheduler/session sources; it cannot return success based only on idle HTTP traffic.

The bundled managed-lifecycle-guard.mjs checks its generated no-task profile, blocks upgrades, closes HTTP admission during maintenance, tracks active requests, reads real V8 metrics in the Host main isolate and observes normal Cordis lifecycle cleanup. managed-host-bootstrap.mjs restricts this isolated mode to loopback networking/DNS and prevents ancestor package probes from escaping Node read permissions. These restrictions are for the isolated mode; they are not a claim that ordinary DSH tasks were drained.

## Verification and recovery

A normal operation records durable prepare/handoff and original configuration before stopping the old Host. Normal shutdown requires stock DSH shutdown-complete, matching run/PID/start identity and actual exit code0. No forcekill, process-name search, arbitrary argv or business-action replay exists. Runtime/config activation compares generation/revision/digest and records its own before/after evidence. At most one authorized rollback restores only the owned launch selection/settings using CAS; it does not restore credentials, database/session files, workspace files or completed external effects.

Verification uses the exact new Host child, per-launch nonce and attempt, actual main-isolate heap, real DSH token-to-cookie exchange, missing/invalid-cookie denial and a real30second health window. The receipt explicitly says readinessKind:'managed-headless'. The legacy desktopReady field means readiness for that approved managed control policy; it is not an Electron window or desktop UI attestation. Supervisor accepts that policy only from a constructor-trusted adapter with allowManagedHeadless:true and lifecycleGuardVerified:true, and binds it into the immutable plan. A Web request cannot enable the mode or change the receipt policy.

The owner/maintenance locks, configuration and per-operation journal live under the native adapter state directory. Supervisor journal/state must remain in a separate private directory. User-only ACLs and local filesystem durability require platform validation; Node mode bits do not prove Windows ACL policy. A stale owner/maintenance lock is not stolen. Uncertain effects remain unknown and require trusted/manual reconciliation, with no blind activate/start replay. Do not remove recovery files or locks while an owned child or operation may remain alive.

The adapter assumes a long-lived native supervisor owner outside the child Host. It does not make an embedding browser process or Host-owned Promise durable. Parent IPC loss asks stock DSH to stop normally; a crashed parent does not prove that exit happened. Restarting a new adapter against a leftover lock therefore refuses automatic takeover. Independent service/watchdog installation, automatic cross-OS-reboot ownership recovery, and production lifecycle-guard validation are not included.

## Test evidence

Run with native Node24+:

~~~sh
node --test tests/managed-host.test.mjs
node --test tests/supervisor.test.mjs
~~~

The managed tests require a real compatible unpacked DSH runtime. DSH_RUNTIME_ROOT and DSH_NODE_EXECUTABLE may identify it in the native test environment; if absent the runtime-discovery helper can use a locally available unpacked distribution. Absent runtime is explicitly skipped, not replaced by a mock. A configured/bad runtime or unsupported parent Node version fails. Tests use a separate empty data root, genuine DSH authentication, real guard plugin, stock shutdown IPC, actual new PID/run identity, measured V8 heap, a measured30second window and a protected business-data sentinel. No production profile, credentials, runtime installation or desktop process is modified. Every owned test child is stopped through normal IPC.

Separate deterministic supervisor tests cover stale/expiry/confirmation denial, ownership/idempotency, unknown effects/no replay, journal failures, CAS rollback conflicts and trusted readiness policy. Their fake adapter evidence is not presented as installed-Host validation. Current real managed coverage does not establish publisher trust/acquisition, Electron desktop readiness, arbitrary task-profile safety, model/tool/provider behavior or production recovery.
