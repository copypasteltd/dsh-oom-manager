# DSH OOM Manager

[简体中文](<README.zh-CN.md>) · [Single requirements/design document](<docs/需求文档.md>) · [Architecture & roadmap](<assets/diagrams/index.html>)

**Know which runtime owns your Host, measure its real V8 heap limit, and change supported next-launch settings with desktop confirmation.**

This repository contains a DSH Host/Client plugin, a version-pinned Windows Desktop adapter, and a separate cooperative supervisor library. It is an independent project, not an official DeepSeek extension. Increasing old-space is a capacity change, not a cure for every crash or memory leak.

![Actual DSH settings operation](<assets/media/settings-demo.gif>)

*Recorded from a real, isolated DSH rc.5 Host with official frontend/settings modules and synthetic root chrome. The demo changes the monitoring interval, saves a 16 GiB draft, and confirms the live heap remains unchanged. It does not apply a runtime change. [MP4](<assets/media/settings-demo.mp4>) · [recording evidence](<assets/media/recording-manifest.json>).*

**Last recorded installed-Desktop check (alpha.4; not a v0.1.0 installation claim):** [actual alpha.4 settings screenshot](<assets/screenshots/native-installed-alpha4.png>) · [installed verification](<assets/evidence/installed-native-alpha4.json>). Updated using the existing plugin manager; the Host was not restarted and other 22 plugin versions, dependency declarations and profile configuration were preserved.

## Native settings appearance (alpha.4)

The panel now follows **Settings → Built-in plugins** directly: DSH `--dsw-*` color aliases, user fonts, native rounding, compact headings, 34 px fields and parameter-group surfaces. There is no private light/dark palette or OS-theme override. Host theme/token changes apply without remounting the panel. Layout responds to the **settings column**, not the screen width.

[Light](<assets/screenshots/native-theme/light-settings-header.png>) · [Dark](<assets/screenshots/native-theme/dark-settings-header.png>) · [Narrow](<assets/screenshots/native-theme/dark-narrow-header.png>) · [Theme verification](<assets/evidence/native-theme.json>). These images use a real isolated DSH Host and official settings modules, with an explicitly labeled synthetic root and native reference field; they are not production-profile screenshots. Older recordings below show alpha.1 behavior and appearance.

## Download release

**Stable release: [v0.1.0](https://github.com/copypasteltd/dsh-oom-manager/releases/tag/v0.1.0).** Installable releases and SHA-256 checksums are published at [GitHub Releases](https://github.com/copypasteltd/dsh-oom-manager/releases). Choose the `.tgz` asset, not GitHub’s auto-generated source archive. Stable SemVer tags publish normal/latest Releases; suffixed alpha/beta/rc versions remain prereleases. The release channel does not expand the compatibility and safety boundaries below.

## What it does

| Capability | Plugin alone | Supported Desktop adapter |
|---|---|---|
| Identify ordinary Node vs Electron Node-mode | Actual Host process/isolate | Same |
| Read actual V8 heap limit, used/allocated heap, RSS and external memory | Yes, inside the Host | Same |
| Bounded history and persistent-pressure indicators | Yes; default 10 seconds, 720 samples, 1 MiB history ceiling | Same |
| Crash evidence and sanitized export | Bounded local scan; exit 134 alone is not classified as heap OOM | Same |
| Monitoring settings and revisioned launch draft | Yes; drafts never change the current heap | Same |
| Save runtime/old-space for the next launch | Disabled without a trusted bridge | Native desktop confirmation + generation/revision/digest CAS |
| Prepare reopening after a normal user quit | Unavailable | A second native confirmation prepares an external helper; the user still quits normally |
| Fully automatic task drain/restart/rollback | Disabled | Not a capability of the local Desktop adapter; requires the complete supervisor contract |

Use **Settings → Plugins → Runtime & memory**. The panel has Chinese and English views. Inspect the [English screenshot](<assets/screenshots/real-dsh-settings-en.png>) or [Chinese screenshot](<assets/screenshots/real-dsh-settings-zh.png>).

## Why a plugin needs a launcher

The launcher chooses the executable and V8 flags before plugins load. Saving a setting, changing NODE_OPTIONS in an already running process, or reloading a plugin does not rebuild its V8 isolate.

~~~text
DSH settings Client
    │ authenticated, owner-scoped requests
Host diagnostics + bounded storage + immutable plan
    │ only when the owned Desktop bridge advertises support
Native desktop confirmation → revisioned next-launch config
    │ optional separate confirmation
External helper waits for normal quit → same Desktop executable

Independent cooperative Supervisor:
trusted native adapter → durable handoff → graceful stop → activate
    → start → actual Host/heap/auth health → commit / one owned recovery
~~~

The first path is implemented for exact supported Windows builds. The second includes a concrete owned managed-Host adapter tested with a real DSH no-task headless profile and a trusted lifecycle guard. It does not take over an existing Desktop or certify production task profiles; a local next-launch bridge must never pretend to implement it. See [supervisor API](<src/supervisor/CONTRACT.md>), [managed Host API and restrictions](<src/adapters/README.md>) and [Desktop adapter](<integration/desktop/README.md>).

![Runtime architecture](<assets/diagrams/runtime-memory.png>)

[Editable draw.io](<assets/diagrams/runtime-memory.drawio>) · [SVG](<assets/diagrams/runtime-memory.svg>) · [Interactive diagram overview](<assets/diagrams/index.html>) · [Dated planning estimates](<docs/roadmap.mmd>)

## Install the plugin

Requires **Node 24+** for development/CLI and a compatible DSH Host. The real integration baseline is DSH **0.2.2-rc.5**, Windows x64, Node **24.21.0**. Unknown builds keep diagnostic capabilities and disable unsupported operations.

~~~sh
git clone git@github.com:copypasteltd/dsh-oom-manager.git
cd dsh-oom-manager
pnpm install --frozen-lockfile
pnpm build
npm pack --ignore-scripts
~~~

Install the generated tarball using the **installed DSH carrier's** plugin manager, or its local package UI. For a Desktop profile, initialize Desktop once and fully quit it before the installed carrier's CLI modifies that profile:

~~~sh
dsh plugin --profile desktop add /absolute/path/to/dsh-oom-manager-0.1.0.tgz
~~~

A generic standalone DSH CLI may prohibit the reserved Desktop profile; use the Desktop-installed carrier instead of bypassing that guard. Restart/reload through DSH's supported workflow, then open the settings tab. No npm registry publication is implied. The bundle patch is [cordis.patch.yml](<cordis.patch.yml>); the package ships its built Client and has no install-time execution script.

Installing the plugin **does not modify app.asar, select a new Node runtime, increase the heap, or restart Desktop**. Those are separate explicit operations.

## Enable supported next-launch controls

The adapter is build-pinned. It never falls back to pattern-patching unknown DSH versions. Read the exact baselines and current policy in [the adapter guide](<integration/desktop/README.md>) and [compatibility manifest](<compatibility/supported.json>).

For the exact stock Windows rc.5 build, prepare an offline bundle from the user's own installed resources:

~~~sh
node integration/desktop/prepare-stock-rc5.mjs /path/to/resources/app.asar /path/to/resources /new/review-directory
node integration/desktop/install-rc5.mjs /new/review-directory /path/to/resources
~~~

The second command only previews. Preparation validates the archive, packaged ordinary Node/pnpm identity, and complete physical Host resource set. Generated official archives/source/resources stay on the user's machine and must not be committed. A separate path supports the explicitly listed previous local ordinary-Node baseline through [patch-rc5.mjs](<integration/desktop/patch-rc5.mjs>).

After reviewing the plan and quitting Desktop normally, installation is explicit:

~~~sh
node integration/desktop/install-rc5.mjs /new/review-directory /path/to/resources --install
~~~

The installer requires Desktop to be offline, verifies a backup, takes a lock, and checks the exact candidate. It does not launch Desktop or write its business profile. Stock defaults remain Electron/default heap until explicitly changed; the previous local baseline preserves its existing ordinary Node/16 GiB policy. Updates invalidate the adapter's generation and must be reviewed again.

In the panel:

1. Read **actual Host/isolate**, **actual heap limit**, and **current startup request**.
2. Choose a packaged runtime and old-space preset/custom target. Save a **draft**.
3. Preview the target and compatibility warnings. Choose **Save with desktop confirmation**.
4. Confirm in the parent Desktop's native dialog. The result is **saved for next start**, not an observed heap change.
5. Save work and quit Desktop normally. Optionally prepare its normal-quit reopen helper through the separate native-confirmed action.
6. Reopen/read the actual Host metrics. A parameter accepted by Electron does not prove that its effective heap grew.

The helper cannot force quit, kill processes, or bypass task confirmation. A missing shutdown acknowledgment, nonzero/forced exit, updater handoff, stale configuration or PID reuse prevents reopening. Local plan/operation deduplication is **Host-session scoped**; lost native replies become unknown and are not replayed. Native requests expire within 120 seconds. The parent rechecks expiry after confirmation and immediately before configuration publication or helper preparation, so an expired confirmation cannot authorize a later change.

## Restore or remove

Disable/remove the plugin with the installed DSH plugin manager. This stops its sampler/subscriptions and does not silently change the chosen runtime or delete user data. To restore an installed adapter, use its recorded backup directory:

~~~sh
node integration/desktop/restore-rc5.mjs /path/to/recorded-backup /path/to/resources
node integration/desktop/restore-rc5.mjs /path/to/recorded-backup /path/to/resources --restore
~~~

Restore is preview first, offline, and checks the current patch/digests before replacing the owned archive. It retains added runtime resources and all business data. It refuses conflicting updates rather than overwriting them. Interrupted installation/recovery requires inspecting actual files and backup evidence; do not delete locks or repeatedly rerun mutations blindly.

## Understand the numbers

- **old-space MiB** is a next-process request, not preallocation or a total-process memory cap.
- **heap_size_limit** is measured from the current Host isolate. Worker heaps, renderers and other processes are not aggregated.
- **RSS** includes more than JS heap. **ArrayBuffers are already included in external**; do not add them twice.
- An observed Node build may support a larger heap than an Electron build. Build flags alone do not prove why a particular crash occurred.
- **Stack overflow** from recursion is different from heap OOM; increasing old-space does not fix it.

The CLI's scope is intentionally explicit:

~~~sh
node src/cli.mjs inspect
node src/cli.mjs crashes --log-directory /absolute/owner-controlled/logs
~~~

CLI inspect describes **the CLI process**, not the running DSH Host. Use the plugin settings page for Host readings.

## Development and verification

~~~sh
pnpm build
pnpm test
pnpm check
node scripts/integration-host.mjs
node scripts/integration-host.mjs --settings-browser
~~~

The integration wrapper discovers a real unpacked DSH runtime or accepts DSH_RUNTIME_ROOT/DSH_NODE_EXECUTABLE. It starts an isolated, explicit minimal profile; no production sessions/credentials, model providers, scheduler or default profile are loaded. Tests check real PID, heap, auth, owner settings, input limits and graceful shutdown. The browser fixture uses official modules with labeled synthetic root chrome.

For an independent development preview, run pnpm preview and open the printed loopback URL. Its banner states that metrics belong to the **preview process**. This is not a replacement server for the installed DSH GUI.

Evidence: [test summary](<assets/evidence/test-results.json>) · [isolated native confirmation and helper reopen](<assets/evidence/native-desktop.json>) · [offline tarball installation](<assets/evidence/packaged-install.json>) · [real Host](<assets/evidence/real-host.json>) · [settings run](<assets/evidence/settings-browser.json>) · [diagram checks](<assets/diagrams/quality.json>). Unit/model tests, isolated real Host tests, browser tests and actual installed Desktop execution are different evidence levels. The release notes must state unrun native/long-duration/platform checks; a 30-second test is not a 24-hour stability guarantee.

## Safety and limits

No automatic forced GC, heap dumps, task replay, global environment mutation, arbitrary executable/URL/argv, hidden telemetry or production-profile migration. Logs/exports are bounded and allowlisted; redaction cannot identify every opaque secret. Store paths must be owner-controlled. Windows ACL/power-loss guarantees require platform validation; same-account malicious code is outside the plugin's isolation model.

The local adapter rejects nonempty inherited NODE_OPTIONS instead of silently discarding or incompletely parsing user TLS/CA flags. Resolve the conflict explicitly before switching. It does not disable official security updates, signatures or renderer isolation. See [single requirements document](<docs/需求文档.md>) for the full target and the embedded implementation-status notes.

## Repository and maintenance

~~~text
src/host          real Host diagnostics, authenticated API, bounded configuration
src/client        bilingual settings component
src/shared        validation, redaction and errors
src/supervisor    durable cooperative transaction library
src/adapters      trusted managed Host integration
integration/desktop  exact-build offline prepare/install/restore + native bridge
scripts, tests    build/checks, isolated real Host/browser fixtures
assets            screenshots, actual recording, editable/interactive diagrams
~~~

Every behavior update must change tests, both READMEs, [CHANGELOG](<CHANGELOG.md>), compatibility/evidence as appropriate, then be reviewed, committed and pushed to the authorized origin without force-pushing. Credentials, official DSH binaries/source archives, node_modules, temporary recordings and private profiles are excluded. Requirements remain one file. License: [MIT](<LICENSE>).
