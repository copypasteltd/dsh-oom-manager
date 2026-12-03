# Cooperative supervisor v1

This is a dependency-free Node ESM library. It does not spawn processes, issue shell commands, change DSH, edit an ASAR, fetch runtimes or install a bridge. A fully cooperative native launcher/external executor must implement the contract below. An absent or incomplete adapter returns honest unavailable capabilities and a null observation fingerprint. A bridge that can only configure the next launch must not advertise transactional restart.

## Public API

~~~js
import { Supervisor } from './index.mjs';
const supervisor = new Supervisor({
  adapter,                 // Trusted native object, never constructed from Web input.
  stateDirectory,          // Absolute private native directory, local filesystem only.
  confirm: async plan => { // Trusted native desktop callback, constructor only.
    // Display exact plan.planDigest, target, scope, interruption and one recovery.
    // Resolve literal true only after the human approves this frozen plan.
  },
  clock: Date.now          // Optional function, or an object with now(): milliseconds.
});
await supervisor.capabilities();
const observation = await supervisor.inspect();
const plan = await supervisor.plan({ target, observationFingerprint: observation.observationFingerprint, ownerId });
const { operationId, state } = await supervisor.apply({ planId: plan.planId, planDigest: plan.planDigest, requestId, ownerId });
await supervisor.status(operationId, { ownerId });
await supervisor.cancel(operationId, { ownerId, expectedStateRevision });
// Object forms: status({operationId,ownerId}), cancel({operationId,ownerId,expectedStateRevision}).
~~~

All methods are asynchronous. apply returns after its durable reservation and starts confirmation/execution asynchronously; its first state is PLANNED. The caller should poll status using its original operationId, including after connection loss. The Host transport must always pass authenticated ownerId to status/cancel. The string-only overload is reserved for trusted native callers; these methods are not unauthenticated RPC endpoints. The Host still owns authentication, permission, Origin/CSRF checks and request rate limits.

confirm cannot be a boolean. apply rejects confirm, grant, argv, env, command, URL, EXE or path fields. A digest is a binding identifier, not authentication. Returning anything other than literal true denies the plan; the one-use plan remains consumed and the operation becomes ABORTED without preparing or stopping. The callback must show and approve the plan's single owned-settings recovery. There is no general-purpose authorize RPC.

Targets are exact whitelist objects:

~~~js
{
  runtime: {mode:'preserve'} /* or {mode:'select',runtimeId} */,
  oldSpace: {mode:'preserve'} /* or {mode:'runtime-default'} or {mode:'explicit',limitMiB} */
}
~~~

Explicit limits are safe integers 256..32768 in steps of 256 MiB. Preserve and runtime-default have distinct meanings. Runtime-default removes only this adapter's owned old-space setting; it must not strip arbitrary NODE_OPTIONS, TLS, proxy or other user configuration. The adapter is responsible for rejecting unsafe conflicts. Resource acquisition is separate: canAcquireRuntime is false in this library, and needs-acquisition plans fail apply with E_RUNTIME_NOT_READY without confirmation or effects.

Plans are canonical-JSON SHA-256 bound, deeply frozen on return, durable, owner-bound and expire after five minutes. The server rechecks the installation fingerprint, source host and trusted resource/heap policy before reservation, after confirmation and immediately before prepare. Expiration after a successful prepare does not interrupt an accepted transaction. Resource/config/generation checks continue; natural heap/RSS changes are excluded from the fingerprint. Same owner/requestId plus same payload returns its original operation, even in a fresh Supervisor instance; a different payload fails E_IDEMPOTENCY_CONFLICT, and consuming the plan with another requestId fails E_PLAN_CONSUMED.

Status includes schemaVersion, operationId, owner/install/profile, planDigest, requestIdDigest, state, stateRevision, effectState, lastDurableStep, createdAt/updatedAt, target, canCancel, cancellationAllowed, cancelRequested, bounded history, redacted error, recoveryAction, and validated receipt summaries. Boot/grant nonces and raw adapter errors are never returned or journaled. canCancel is the UI field. cancel is a revision CAS; late cancellation requests convergence rather than promising immediate undo. COMMITTED/ROLLED_BACK/ABORTED are terminal; RECOVERY_REQUIRED freezes new operations and is never auto-pruned.

## Adapter identity and capabilities

Every field below is required unless explicitly nullable. IDs use 1..128 ASCII letters/digits or ._:- (first character alphanumeric). Digests are lower-case 64 hexadecimal characters, optionally prefixed sha256:. Times are ISO UTC. Unknown/extra adapter fields are not persisted.

~~~js
await adapter.capabilities() === {
  protocolVersion: 1, adapterId, adapterVersion, installGeneration,
  canInspect: true, canPlan: true, canAcquireRuntime: false,
  canApplyLaunchConfig: true, canSwitchRuntime: true,
  canRestartSafely: true, canRollbackOwnedChange: true,
  reasons: [] // {capability,code,detail}[] when unavailable
};
await adapter.inspectInstallation() === {
  schemaVersion:1, installId, profileScopeId, hostRunId, installGeneration,
  appBuildDigest, adapterProtocol:1, helperDigest:null /* or digest */,
  controlledFlagsDigest, relevantEnvironmentDigest,
  runtime:{runtimeId,runtimeDigest},
  launchConfig:{revision,digest,oldSpace:{mode:'explicit',limitMiB} /* or runtime-default */},
  process:{pid,startTime}, // Actual controlled Host identity, retained after it exits.
  runtimes:[{
    runtimeId,runtimeDigest,resourceSetDigest,ready:true,
    heapPolicies:[{id,oldSpaceMiB:null /* or explicit limit */,minHeapLimitBytes,maxHeapLimitBytes}]
  }]
};
~~~

The adapter must populate runtime entries from its authenticated, version-compatible catalogue, never user-supplied runtime facts. Digests alone do not establish publisher trust. Each requested old-space value needs exactly one policy from that trusted catalogue. There must also be an original-runtime policy for the one permitted recovery. A policy describes a bounded range for measured total V8 heap, not byte equality with old-space. Pointer compression/build ceilings must be represented by truthful policy values. Current runtime identity must exist in the catalogue.

The stable observation fingerprint binds install/profile, installGeneration, appBuildDigest, current runtime digest, launchConfig revision/digest, controlled flags digest, relevant environment digest, adapter protocol and helper digest. The adapter must only hash its relevant non-secret environment whitelist; never return full env/cmdline, auth cookies or tokens.

## Cooperative lifecycle

The required methods are inspectInstallation, capabilities, preflight, prepare, quiesce, stopGracefully, activate, start, verify, rollbackOwnedChange. Missing methods or explicit false safe-restart/rollback capabilities disable planning and application. Optional cancel enables a proved safe abort after preparation; absent cancel makes uncertain cleanup RECOVERY_REQUIRED. Optional status allows read-only reconciliation after a supervisor is reconstructed. An existing private DSH desktop IPC does not by itself implement these methods.

The normal sequence is PLANNED → AUTHORIZED → PREPARING → PREPARED → QUIESCING → STOPPED → SWITCHED → STARTING → VERIFYING → COMMITTED. Before each effect the library flushes a pendingAction intent; it records only validated after-evidence. Lost replies, timed-out effects and failed post-effect journal writes remain unknown. They never cause a repeated activate/start or an unproven rollback.

preflight(plan) is read-only and must verify generation, version/signature trust, free memory/disk, permissions, updater conflicts, launch flag precedence and resource readiness. It returns:

~~~js
{ok:true,installGeneration,launchConfigRevision,launchConfigDigest,resourceSetDigest}
~~~

Trusted capability/installation/preflight/status reads are bounded to two seconds, confirmation to the remaining plan lifetime, and prepare to thirty seconds. A late confirmation cannot resurrect an expired/consumed plan.

prepare(plan,grant) is a bounded native operation. It must own an installation-wide maintenance lock, save original config/runtime selection and safe recovery material, durably journal its own recovery/handoff outside the Host lifetime, and establish the external executor before acknowledging. It must not stop the Host. A malformed or uncertain prepare never proceeds to quiesce. The supervisor-issued grant is deeply frozen and contains:

~~~js
{
  grantId,operationId,executorLeaseId,planDigest,installId,profileScopeId,ownerId,
  actions:['apply','rollback-owned-change'],expiresAt,nonce,nonceDigest,consumed:true
}
~~~

The raw nonce is delivered only in process to prepare and must not be logged. The adapter verifies all binding fields, consumes that grant exactly once and refuses any different operation. The supervisor journal stores only nonceDigest. expiresAt applies to starting prepare, not killing an accepted long transaction. prepare returns:

~~~js
{operationId,handoffAccepted:true,maintenanceLockHeld:true,recoveryMaterialDurable:true,
 installGeneration,expectedRevision,expectedConfigDigest}
~~~

Every later method is called as method(operationId,context). Context contains a cooperative AbortSignal and deadlineAt; the native executor must observe both. No adapter may use a timeout as permission to force kill. Default budgets are quiesce 120s, graceful stop/activate/rollback/cancel 30s, start 60s and verification 120s. A timed-out effect is unknown even if a late promise subsequently resolves; the library never executes a follow-up mutation on that basis.

quiesce freezes new admission and reaches safe points across requests, tools, scheduled tasks, reminders and unsaved state. It returns:

~~~js
{safe:true,admissionClosed:true,unsavedStateSafe:true,tasksDrained:true}
~~~

A failed safe-point receipt triggers adapter.cancel only when no activation/stop effect is pending. cancel(id,{phase:'abort-before-activation',...}) must release admission and its own staging/maintenance lock, preserving the original live host, and return {operationId,activated:false,originalHostAlive:true,released:true}. Missing/uncertain cancellation cannot claim ABORTED.

stopGracefully context phase is old or candidate and includes exact identities. It returns one receipt for each controlled identity:

~~~js
[{hostRunId,pid,startTime,exited:true,shutdownAcknowledged:true,exitCode:0}]
~~~

PID alone is insufficient: PID plus exact startTime and hostRunId must match. An unproven old exit prevents activation and replacement launch. An unproven candidate exit prevents rollback and recovery launch. No forced kill, lock stealing, process-name matching or broad process termination is supported.

activate context binds expectedRevision, expectedConfigDigest, installGeneration. The adapter must CAS the complete owned LaunchConfig and runtime route while it still holds the maintenance lock, preserve other settings, and return:

~~~js
{operationId,installGeneration,previousRevision,previousConfigDigest,
 launchConfigRevision,launchConfigDigest,runtimeDigest,casApplied:true}
~~~

The new revision must increase. A complete runtime bundle is required, not just one copied EXE. Throwing OomError with effectState:'none' is an explicit trusted assertion that the effect did not happen; a raw exception or unknown/partial reply cannot be interpreted as this assertion.

start context phase is candidate or recovery and includes supervisor-generated launchAttemptId and bootNonce. Their durable hash/intention is written before the call; the raw nonce is never written. Start exactly once, with only approved structured config. Return:

~~~js
{operationId,launchAttemptId,bootNonce,hostRunId,pid,startTime}
~~~

The new identity must differ from the previous writer. An uncertain start cannot trigger another launch or automatic recovery.

verify checks trusted child/core IPC, real Host main-isolate metrics, desktop and authentication readiness and a 30s stable window. It must not equate a port, HTTP200/401, process version probe, synthetic sample or health-shaped untrusted JSON with a verified host. Context repeats the attempt ID/nonce and stableWindowMs. Return:

~~~js
{
  schemaVersion:1,operationId,launchAttemptId,bootNonce,hostRunId,
  installGeneration,runtimeDigest,launchConfigDigest,pid,startTime,
  mainIsolate:{isMainThread:true,threadId:0},
  actualOldSpaceArgMiB:null /* or actual integer */,observedHeapLimitBytes,
  nodeVersion,v8Version,electronVersion:null /* or actual string */,ipcProtocol:1,
  desktopReady:true,authentication:{ok:true},stableWindowMs:30000,
  issuedAt,authenticatedProof:true,maintenanceLockReleased:true
}
~~~

authenticatedProof is an in-process attestation by this trusted native adapter after it verifies the real proof; it is not an accepted Web boolean, signature format or public token. Proof verification and IPC caller authentication remain adapter duties. maintenanceLockReleased attests native finalization after successful verification; on a failed receipt the adapter must retain or safely reacquire the maintenance lock before any recovery CAS. Receipt must not precede its launch intent, be older than 120s, or be over 5s in the future. Heap argument must exactly equal the approved old-space policy; measured total heap must lie in its policy range. Missing/untrusted policy or actual heap can never produce COMMITTED.

## One recovery and unknown-effect reconciliation

Only a known failed verification or a known stopped/pre-switch failure may enter ROLLING_BACK. The plan/native confirmation includes at most one automatic recovery. The attempt count becomes durable before the first recovery effect. A known candidate is first stopped gracefully with the exact identity receipt. rollbackOwnedChange context binds the actual activated revision/digest (or pre-activation original CAS), generation, originalConfigDigest, ownedOnly:true, businessDataRollback:false, candidateExited:true. Return:

~~~js
{operationId,casApplied:true,ownedOnly:true,businessDataUntouched:true,
 restoredOriginalConfigDigest,restoredRevision,restoredConfigDigest,runtimeDigest}
~~~

restoredOriginalConfigDigest equals the plan's original config digest. restoredRevision must monotonically increase past the expected revision; restoredConfigDigest represents the newly revisioned restored config. runtimeDigest must equal the original trusted runtime. No session, DB, credential, workspace or completed external action may be restored, changed or replayed. After the one CAS, start and verify an original-config host once with recovery context; only its valid receipt produces ROLLED_BACK. CAS conflict, incompatible data/schema, missing exit proof or a second failure freezes at RECOVERY_REQUIRED.

The executor lease and 2MiB reserved recovery capacity remain when the outcome is unknown. A new Supervisor never steals leases based on PID, timestamp or apparent process death. It may query adapter.status(operationId), which is read-only and must return authenticated evidence from the existing executor. Terminal reconciliation requires:

~~~js
{schemaVersion:1,authenticatedProof:true,operationId,ownerId,installId,planDigest,
 state:'COMMITTED' /* or ROLLED_BACK/ABORTED */,executorQuiescent:true,
 executorLeaseId,maintenanceLockReleased:true,healthReceipt /* committed/rolled-back */}
// ABORTED additionally requires activated:false, originalHostAlive:true,
// originalHostRunId equal to the approved source host.
~~~

The exact lease ID was supplied in prepare's grant. Only this proof can release that matching lease after a reconstructed instance sees a complete terminal journal history/receipt. Absence, malformed evidence or incomplete durable state stays unknown; no lifecycle mutation is replayed. Status never converts an already terminal operation to an active one. A leftover writer lock requires native/manual recovery and is never deleted by the library. Conflicting/newer user or updater config is preserved.

## Reviewed managed-headless readiness extension

An operator-constructed native adapter may advertise trustedReadinessKind:'managed-headless' only together with allowManagedHeadless:true and lifecycleGuardVerified:true. Otherwise planning/application remain unavailable. The plan durably binds verification.readinessKind; the health receipt must match it exactly. Missing readinessKind retains the existing desktop policy. No plan/apply request accepts readiness flags. desktopReady in a managed-headless receipt attests the explicitly selected managed control readiness, not an Electron window.

The concrete ManagedHostAdapter requires a native trusted runtime catalogue and an installed, identity-pinned lifecycle guard. The included isolated-no-tasks guard supports only its dedicated generated profile, closes HTTP admission, waits active requests, and cannot attest task/scheduler/session safety for an ordinary profile. General task profiles require an independently validated core-aware guard and are not covered by the included test. The real managed DSH Host test covers authentication, stock IPC graceful shutdown, CAS, nonce/main-isolate/actual heap, and a real30second window in a synthetic empty profile. It does not validate production data, Electron desktop UI, downloaded runtime trust or general task draining.

## Storage guarantees and limits

All state paths are derived beneath constructor stateDirectory, never Web input. Files use exclusive creation and restrictive mode on supporting systems. Existing state directory/files must be real directories/regular files, not symlinks or hardlinks. The native launcher must additionally set and verify user-only ACLs on Windows; portable Node POSIX mode bits do not prove a Windows ACL. Use a trusted local filesystem and protect parent directories. This library does not claim arbitrary network-filesystem safety or defend against a malicious process already running as the same user.

Each atomic journal transaction acquires an exclusive writer lock, reads and CAS-checks its revision, writes/flushed a fresh temp file, atomically renames it and flushes the parent directory where supported. On Windows a bounded retry handles transient sharing violations on that same rename while holding the lock; it never unlinks the destination. Node does not expose a portable Windows directory flush, so power-loss rename persistence needs native adapter/platform validation. The adapter's prepared WAL/recovery attestation is required; file rename alone is not whole-bundle or arbitrary power-loss atomicity.

Budgets: each operation <=2MiB, pending plans <=128, active switch <=1, terminated operations <=20MiB retained up to30days (oldest first). Active and RECOVERY_REQUIRED records are never auto-deleted. Insufficient journal/disk space rejects before native confirmation or prepare. Raw errors/proofs/boot nonces/auth cookies are never persisted. Capacity reserves survive unknown effects. Locks and operation journal are separate so read-only status works while the external executor owns maintenance.

## Verification evidence and limits

Run: node --test tests/supervisor.test.mjs

The deterministic suite uses actual independent temporary files and a cooperative fake adapter for stale/expiry, confirmation denial, idempotency and ownership, atomic journal/CAS failures, unsafe stop, trusted health identity/heap mismatch, single recovery, unknown effects and no business-data rollback. These are library/transaction tests, not claims of a working DSH restart bridge.

The same suite includes a native isolated fixture E2E: a real ordinary Node child with an explicit 256MiB heap exits by its IPC shutdown path; a separate real 512MiB child is launched once, reports its real V8 heap and echoed nonce over a private child IPC channel, and stays alive for a measured 30s health window. Its launcher config/handoff and protected business sentinel are actual temporary files. Desktop-ready/authentication are fixture attestations, not a real DSH desktop sign-in verification. It does not exercise Electron, DSH runtime assets, native addons, publisher trust/download, an installed core bridge, packaged application relaunch or production recovery. Those capabilities must remain unavailable until independently implemented and validated.
