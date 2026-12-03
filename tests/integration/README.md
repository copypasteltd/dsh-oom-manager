# Isolated real DSH Host integration

These checks start the unpacked desktop Host with a new synthetic profile. They never read the installed production profile, its credentials, or user settings. The profile declares `bundles: []` and explicitly loads a private credentials file, a loopback webserver on port 0, Connection, an isolated static index, and this plugin resolved through the profile's `node_modules/dsh-oom-manager` directory symlink/junction.

Run from the project root with Node 24 available:

```sh
node scripts/integration-host.mjs
# Explicitly select another unpacked local runtime when needed:
DSH_RUNTIME_ROOT=/absolute/path/to/runtime/dsh node scripts/integration-host.mjs
# Optionally select its bundled Node 24 executable:
DSH_NODE_EXECUTABLE=/absolute/path/to/node node scripts/integration-host.mjs
```

The runner prefers the sibling desktop-host-isolation runtime when present, then discovers the installed runtime from LOCALAPPDATA or its own bundled Node location. An explicit runtime must be a local directory containing verified DSH package identities and the real desktop Host entry. Missing runtime is the sole test skip condition; a present but incomplete runtime, missing Node 24, startup failure, or failed assertion fails the suite. The wrapper uses bundled Node 24 for both the test process and Host even when the caller's `node` is older.

The Host uses Node permissions with reads limited to runtime/plugin/scratch, writes limited to scratch, addons allowed for the bundled runtime, and no child-process or worker permission. A preload denies external sockets/DNS, UDP and public listeners, verifies those guards, and collects observed socket activity. Native addons are trusted runtime dependencies; this is a test confinement measure, not a claim that JavaScript interposition contains hostile native code.

On Windows the fixture creates a random disposable directory immediately below the temporary drive root. The storage implementation validates every ancestor for links. Node's permissions otherwise reject even the metadata checks on real user-profile ancestors. Using a drive-root scratch avoids granting reads or writes to those ancestors; it is a fixture constraint, not a requirement for ordinary plugin use. Only that new directory receives permission, and it is deleted after graceful Host shutdown. An inability to create it fails explicitly.

Assertions exercise real token exchange (401/303/200), cookie and origin enforcement at the plugin route, the actual Host PID versus the test PID, same-process V8 heap readings, owner monitoring and draft persistence, revision conflicts, input limits, bridge-unavailable plan/apply, and shutdown-complete with exit 0. A requested old-space limit is not the total V8 heap limit: the measured value is independently obtained in the same Host at startup and compared exactly to the plugin report.

To write a path-free public JSON result to a new file:

```sh
DSH_INTEGRATION_EVIDENCE=assets/evidence/real-host.json node scripts/integration-host.mjs
```

The destination must not exist. The result contains versions, PIDs, redacted flag roles, observed heap limits, HTTP/RPC outcomes, confinement checks and coverage limitations. It contains no live URL/token/cookie or private filesystem paths. Always inspect `outcome` and the test exit status; failed evidence is never a passing check.

## Actual DSH settings modules

```sh
node scripts/integration-host.mjs --settings-browser
```

This optional browser check needs the installed unpacked frontend artifacts, Playwright Core, and Chrome. Set `DSH_CHROME_EXECUTABLE` if Chrome is not in its standard location. It adds only explicit Typert transport, access, config editor, settings, locale, module-loader and renderer modules. It serves the official DSH frontend assets through an isolated index. A tiny test plugin supplies labeled root chrome and an explicit absent-Session scope adapter; the official Plugins settings section, this plugin's client factory, Connection client, RPC, and Host are real. This is not the full default desktop UI/profile.

A fresh headless Chrome context blocks browser requests to any origin other than the fixture. It verifies the actual Host PID/heap and no page errors, then captures English and Chinese screenshots plus about 15 seconds of live viewport frames. The action manifest records real monotonic times: EN to Chinese, monitoring interval 10 to 15 seconds, saving a 16 GiB next-launch draft, and refreshing unchanged live Host/heap readings. It never calls apply or plan. Pages, contexts, browser, Host and scratch are closed/removed in `finally`. Frames are generated test artifacts, not source or a simulated demo; the lead can encode the supplied ffconcat timing into a final media deliverable before discarding the temporary frames.

`--settings-ui` starts the same fixture for manual inspection, bounded to ten minutes. It prints only a private-info-file location, not the URL token. That private scratch file contains the local authenticated URL and a stop-file path; creating the stop file requests graceful shutdown. Do not copy private info into public evidence. The lead must close every browser tab it opens before signaling stop.

Not covered: production profile/install, package-manager add/update lifecycle, Electron embedded-Node launch, runtime acquisition, model/provider calls, native bridge confirmation/apply/restart/rollback, OS private commit, or aggregate worker memory. Bundle manifest and profile-local package resolution are checked without installing into production.
