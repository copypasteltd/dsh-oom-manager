# Isolated native acceptance

These scripts exercise the real native controller, real Electron dialog, actual Node24 DSH Host/plugin, persisted next-launch configuration, and unmodified restart helper. They do not install a production patch or replace a server.

The first launch uses a byte-identical copy of the signed installed Electron executable and its ordinary runtime siblings, a minimal trusted test main, an empty DSH profile, and isolated userData/APPDATA/DSH_HOME. The real Host imports installed physical Host packages read-only. Only the plugin state uses a newly owned drive-root directory so the real JsonStore can validate ancestors without granting access to the user profile. Node permissions restrict writes to owned scratch; the existing integration guard blocks non-loopback network operations and process/worker creation.

The test manifest and minimal test archive are owned by the harness. The real helper hashes these artifacts and its unchanged copied modules, waits for inherited IPC proof and parent/Host exit, then launches the copied executable with no arguments. Its default app is the minimal acceptance app. This does not exercise createRc5ShellBridge or the production shell task/tray/update lifecycle.

Run with the installed Node24 executable (no package install or network is needed):

~~~sh
node tests/native/preflight.mjs
node tests/native/prepare.mjs
node tests/native/relocate-state.mjs
node tests/native/run.mjs
~~~

Coordinate desktop ownership before launching. An operator must inspect and attend both real native dialogs: Save next launch (512 → 768 MiB), then Prepare normal restart. Both adapters have a 120-second IPC response deadline. A late response must be reported as unknown/recovery required, never retried automatically. After real helper readiness, close only the labeled ISOLATED NATIVE ACCEPTANCE window normally. The helper reopens the same isolated copy, whose fresh real Host reads revision 1 / 768 MiB and exits gracefully. There is no high-heap allocation test.

The scripts retain private paths, copied official binaries and raw records only under ignored scratch. Public evidence must disclose that this is isolated native integration and include exact failures/untested scope. The earlier acceptance run observed native configure success, followed by a late helper confirmation after the 120-second RPC timeout. The real helper still prepared through private IPC; its reopen/cleanup results are recorded separately from that failed Host receipt. After the deadline fix froze, a fresh attended run completed both native confirmations within 120 seconds, preserved the old Host at 512 MiB, received the real helper readiness receipt, and reopened a fresh real Host at 768 MiB. Both runs and the initial filesystem-layout failure remain disclosed in the combined public evidence.

Use process-status.mjs to check only owned copied executable paths; it never terminates a process. Summarize evidence only after fresh Host results exist, then safely remove the exact owned drive-root state directory after all test processes have exited. Never commit scratch, copied binaries, local tokens, or private profiles.
