# Historical Windows rc.5 Desktop bridge — archived experiment

**0.2.0 status (2026-12-15): this guide is only for DSH 0.2.2-rc.5 / Node 24.21.0 historical experiments. It is not a DSH 0.3 installation guide.** The current Host plugin disables launch completely by default, does not construct the Desktop facade, and sends no legacy IPC even with `DSH_OOM_BRIDGE_PROTOCOL=1`. rc.1/rc.2 Desktop/native startup protocol 5 remains unqualified; disabling it is not an implemented launcher fix.

Legacy constructor use requires explicit `legacyOptIn:true` plus exact version/hash/manifest proof. The flag or protocol marker alone is insufficient. All support, commands, probes and test results below refer only to the pinned historical rc.5 builds. Old alpha.4 installed checks do not prove current Desktop compatibility.

This transparent adapter supports the exact official stock Windows rc.5 build and one separately identified experimental local Node baseline. It is not an official, all-version Desktop API. Nothing in this directory runs installation, profile changes, quit, or restart automatically.

Supported exact baselines (Windows x64, build commit 3f85d888b1297107937d9bd5b853f7e733e179a4):

| Distribution | Archive SHA-256 | Main SHA-256 | Missing config default |
| --- | --- | --- | --- |
| Official stock rc.5 | 5ec8acd9e72b93b6680c953c1be44a729fd3a5170e472e8025690a1713d20f69 | 837418111658dcc404ab991957dc3143af4c25dacf2781362a8785ee368fbb25 | packaged-electron, runtime-default |
| Experimental local Node baseline | 4b1cd190c31cf9fe5a2a3d134c64ace9af9aefa0b03544bc8b5b711c285facf0 | 6ad48d61e2c850b0ef0b7c8aeaa2b98c44883e8ce3ce089134efabfa46ba3307 | packaged-node, explicit 16384 MiB |

Experimental baseline metadata:

| Field | Exact value |
| --- | --- |
| Desktop | Windows x64, 0.2.2-rc.5 |
| Build commit | 3f85d888b1297107937d9bd5b853f7e733e179a4 |
| Original archive SHA-256 | 4b1cd190c31cf9fe5a2a3d134c64ace9af9aefa0b03544bc8b5b711c285facf0 |
| Original main SHA-256 | 6ad48d61e2c850b0ef0b7c8aeaa2b98c44883e8ce3ce089134efabfa46ba3307 |

The experimental baseline already uses packaged Node, a physical runtime/dsh tree, runtime/host-bin, and a 16384 MiB old-space flag. The patch preserves those defaults. Stock preparation creates those physical resources while retaining stock Electron/runtime-default selection until a native-confirmed configuration change. Only packaged-node and packaged-electron can be selected. Electron also uses the physical runtime/dsh tree with ELECTRON_RUN_AS_NODE=1. The versioned launch config cannot name executable paths, URLs, arguments, environment variables, or consent flags.

## Prepare and review

Use the packaged ordinary Node executable or Node 24+. Commands below use placeholders; none installs anything by default. Official stock preparation reads its physical native siblings from the selected resources directory, verifies all 20,563 files in the pinned desktop-runtime manifest, changes only the Host package-manager Electron environment conditional, and writes a matching updated descriptor. It copies ordinary Node 24.21.0 from the pinned bundled primary runtime; no network download or arbitrary Node source is accepted. The primary manifest, Node executable, pnpm entry, and pnpm package hashes are pinned.

~~~sh
node integration/desktop/prepare-stock-rc5.mjs <stock-app.asar> <stock-resources-directory> <NEW-review-directory>
node integration/desktop/install-rc5.mjs <review-directory> <stock-resources-directory>
~~~

The existing experimental local Node baseline uses this separate preparation command:

~~~sh
node integration/desktop/patch-rc5.mjs <supported-resources/app.asar> <NEW-review-directory>
node integration/desktop/install-rc5.mjs <review-directory> <supported-resources-directory>
~~~

The generator hashes the entire original archive, checks its package/main members, and replaces exact, unique source anchors. It emits a complete candidate archive, a review-only main, physical adapter modules, and the original archive/member metadata. It refuses any other archive and refuses output beneath the installation tree. There is no generic patch fallback, remote download, package installation, or launch-config migration. Do not add generated official source/archive files to git.

The installer recomputes the candidate archive from the pinned baseline and this distribution, then verifies every adapter module. Its default action is a read-only plan. After reviewing the bundle and quitting Desktop normally, an operator can explicitly request:

~~~sh
node integration/desktop/install-rc5.mjs <review-directory> <supported-resources-directory> --install
~~~

Installation refuses a running DeepSeek Harness executable, takes an exclusive installation lock, verifies a full backup, stores original metadata, stages and rechecks candidate bytes, and preserves the backup. It does not write the user profile or launch Desktop. An interrupted install is an operator recovery situation: inspect the backup and current hashes before any manual action. A later DSH update invalidates this adapter; do not rerun it on a different baseline. Stock install plans additionally verify the complete physical runtime manifest, Node, and shims, refuse existing physical runtime destination directories, and clean only newly owned staging paths after failure.

Restore/uninstall begins with a read-only plan and requires an explicit offline action:

~~~sh
node integration/desktop/restore-rc5.mjs <owned-backup-directory> <resources-directory>
node integration/desktop/restore-rc5.mjs <owned-backup-directory> <resources-directory> --restore
~~~

Restoration verifies the exact original archive backup, recomputes the expected patched archive, and requires the current archive and installed module identities to match. It uses the installation lock and rechecks before atomic replacement. Original backup, added runtime directories, bridge files, and all user data are retained. Restoring the stock archive disables this bridge; retained files can be reviewed separately instead of deleting possible external references.

## Cooperative Host interface

Import createCooperativeDesktopAdapter from [cooperative-adapter.mjs](./cooperative-adapter.mjs). Keep this adapter separate from RuntimeAdapterV1. It does not implement the transactional supervisor contract.

~~~js
// Historical isolated harness only; also provide the exact required proof.
const bridge = createCooperativeDesktopAdapter({
  legacyOptIn: true, runtimeIdentity: verifiedLegacyRuntimeIdentity,
});
const state = await bridge.inspectRuntime();
const saved = await bridge.requestConfigure({
  expected: state.launchConfig.expected,
  runtimeId: 'packaged-node',
  oldSpace: { mode: 'explicit', limitMiB: 16384 },
});
// A second native dialog prepares the helper. It does not quit DSH.
const prepared = await bridge.requestNativeApply({ expected: saved.launchConfig.expected });
~~~

Methods:

| Method | Behavior |
| --- | --- |
| capabilities() | Local capability declaration; unavailable marker/IPC makes connected and actionable capabilities false |
| inspectRuntime() | capabilities, generation, activeLaunch, runtimes, launchConfig |
| inspectLaunchConfig() | launchConfig only |
| requestConfigure(input) | Native parent confirmation, generation/revision/digest CAS, saved-for-next-start result |
| requestNativeApply({expected}) | Native parent confirmation, private external helper preparation, awaiting-normal-user-quit result |
| dispose() | Releases Host listeners and pending requests |

Every request requires DSH_OOM_BRIDGE_PROTOCOL=1 on the current Host plus inherited parent IPC. Only the patched shell sets that marker on its selected Host child; old shells therefore receive no unknown IPC. The marker is compatibility negotiation, not authentication. Ownership comes from the exact ChildProcess object and its inherited IPC channel. This bridge opens no HTTP/JSON endpoint, named pipe, renderer grant, file-based authorization channel, or additional listener socket.

Wire request:

~~~js
{ type: 'runtime-manager', protocol: 1, requestId: '<random 32 lowercase hex>',
  operation: 'inspect' | 'configure' | 'apply', input: { /* strict per-operation keys */ } }
~~~

Responses use type runtime-manager-result with the same protocol/requestId and either ok/result or ok:false/error:{code,message}. Public errors omit stacks, environment values, paths, and private details. Request IDs are one-use and bounded per Host lifetime; concurrent requests are rejected. Extra payload fields, including approved or confirmed, cannot satisfy consent.

Launch config lives at the Electron-owned userData path with the fixed basename oom-launch.v1.json. Missing config resolves to schemaVersion:1, revision:0 without creating a file. Stock selects packaged-electron/runtime-default; the experimental baseline selects packaged-node/explicit 16384 MiB. Configure permits {mode:'explicit',limitMiB} for integers 256..32768 in 256 MiB steps, {mode:'runtime-default'} to omit this adapter's heap flag, or {mode:'preserve'} to retain the current policy. Preserve is resolved before persistence. Both expected revision and exact file digest must match. The generation binds the patched archive, module bytes, packaged runtime binaries, selected physical launch resources, and profile location. Checks run before/after the native dialog and again at the final CAS mutation. Links/junctions and nonregular/oversized config files are rejected. An existing lock is never stolen.

## Explicit normal restart

The native apply dialog prepares the external [restart helper](./restart-helper.mjs) using the fixed packaged Node executable and a private inherited IPC channel. The caller receives awaiting-normal-user-quit only after the helper confirms readiness. It remains the user's choice to quit from the ordinary Desktop menu/tray. Closing the window may only hide it; use the application's normal Quit command.

The patch leaves the existing quit/task inspection flow intact. The helper cannot request quit, call stop, signal a process, or bypass task checks. The shell supplies the final proof only after ordinary finishQuit cleanup, an acknowledged Host shutdown, a zero exit, and completion within the existing graceful deadline. Recovery quits, OS session ending, installer handoffs, missing acknowledgments, failures, and forced termination do not produce that proof. The helper waits for the old parent and Host to be absent, rechecks the exact generation/config, and launches only the same packaged Desktop executable with no caller-selected arguments. PID reuse causes refusal. Disconnect without proof causes refusal. Standalone helper execution, stdin, JSON files, or spoofed approval fields cannot authorize it.

[normal-restart-cli.mjs](./normal-restart-cli.mjs) exports prepareNormalRestart for an existing trusted Host CLI/task context. Running it as an unrelated terminal process fails E_BRIDGE_UNAVAILABLE: a subprocess does not inherit the Host's parent IPC authority. The externally prepared restart helper is the process that survives the owner's normal quit. No separate unauthenticated command endpoint is supplied.

Capabilities deliberately report transactionalRestart:false and externalExecutorRequired:true. There is no durable transaction journal, cross-process maintenance admission lock, nonce-bound new Host verification, 30-second healthy-window proof, or automatic owned rollback here. A manually confirmed normal restart must not be advertised as canRestartSafely or wired into supervisor Apply. Use the separate UI wording for next-start configuration and manual normal quit.

## Heap evidence and validation

A fixed, short-lived local probe on this installation observed:

| Engine | Node version | Electron version | Requested old-space MiB | Observed heap_size_limit bytes |
| --- | --- | --- | --- | --- |
| packaged-node | 24.21.0 | none | 16384 | 17381195776 |
| packaged-electron | 24.21.0 | 44.7.0 | 16384 | 4395630592 |

The Electron engine has an effective heap constraint even when it accepts the flag. Requested old-space is not an assertion of achieved heap capacity. Read actual Host/isolate heap statistics after launch. A nonempty inherited NODE_OPTIONS fails closed with E_ENV_CONFLICT, including certificate/TLS options the adapter cannot safely parse; its contents are never returned. It must be reviewed outside this adapter rather than silently removed. Empty NODE_OPTIONS variants and inherited NODE_PATH/ELECTRON_RUN_AS_NODE mode variants are removed per child, with only the selected mode/bridge marker added. The adapter never overwrites process.env or global/user NODE_OPTIONS. runtimeDefault:true is declared and supported without an owned heap flag.

Run the scoped tests:

~~~sh
node --test tests/desktop-bridge*.test.mjs
~~~

Set DSH_STOCK_RC5_ARCHIVE explicitly to enable the stock archive tests. DSH_RC5_RESOURCES, DSH_RC5_BASELINE_ASAR, and DSH_RC5_ELECTRON override optional installed fixtures; otherwise the local installation is discovered through LOCALAPPDATA. Missing or changed fixtures produce a stated skip rather than fabricated coverage.

Tests cover native denial/unavailable consent, payload spoof rejection, owned child identity and replay, no-send behavior for old shells, launch flags and actual Node version probes, CAS concurrency/same-revision edits/stale generation, input bounds, physical resource/link validation, helper proof refusal, archive integrity/unchanged sibling bytes, exact-version generation, candidate tampering, installer dry planning, and production archive hash preservation. Native dialogs and a full installed application restart have not been exercised against the production profile in this task.
