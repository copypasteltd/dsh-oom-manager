# DSH OOM Manager

[简体中文](<README.zh-CN.md>) · [Single requirements/design document](<docs/需求文档.md>) · [0.2.0 release notes](<releases/0.2.0.md>)

**Read the actual DSH Host runtime and V8 heap limit, monitor bounded history, and save revisioned monitoring settings and launch drafts.**

This independent project is not an official DeepSeek extension. Increasing old-space is a capacity change, not a cure for every crash, leak or stack overflow.

## 0.2.0 compatibility and implementation status — 2026-12-15

The package declares exact DSH versions `0.3.0-rc.1 || 0.3.0-rc.2` and Node `^24.22.3 || >=26.13.1`. A manifest match permits plugin loading; it does not qualify a Desktop launcher. See the [machine-readable support matrix](<compatibility/supported.json>).

| Scope | Current status |
|---|---|
| rc.2 Cordis/WebServer/Connection service integration | 10/10 tests passed using actual official services, a synthetic credential provider and temporary storage |
| rc.1 installed production Host/settings UI | 0.2.0 candidate hot-upgraded (`applied`); actual Host readings and monitoring save/restore passed; 50 other bundle identities unchanged |
| Current settings UI/browser acceptance | Actual rc.1 Desktop smoke passed for readings, monitoring save/restore and bilingual panel; theme switching not exercised |
| rc.1/rc.2 Desktop launch, runtime selection and restart | Disabled; native Desktop startup/protocol 5 remains unqualified |
| rc.5 Desktop and managed Host adapters | Historical experiments only; require explicit `legacyOptIn:true` and exact version/hash/manifest proof |

## Settings and permissions

Open **Settings → Runtime & memory**, an independent `settings.section`. The Client registers locale resources through the Host locale service and subscribes to its changes. Chinese/English controls temporarily override only this mounted panel; a Host locale change clears that override. Fonts and theme tokens inherit from DSH. The installed rc.1 smoke verified metrics, monitoring save/restore and bilingual panel rendering; theme switching and rc.2 Desktop startup remain outside that acceptance.

| Capability | 0.2.0 behavior |
|---|---|
| Host identity and measurements | Actual Host PID/isolate, Node/V8/Electron, measured heap limit, used/allocated heap, RSS and external memory |
| Monitoring/history | Default 10-second samples, 720 samples, at most 1 MiB history; bounded pressure signals |
| Crash evidence/export | Bounded scan and sanitized output; exit 134 alone does not establish heap OOM |
| Monitoring settings and launch draft | Revision/CAS writes for an authenticated local owner under the checks below; a draft never changes the heap |
| Authenticated remote owner | Diagnostic reads only; monitoring/draft writes denied |
| Launch plan/apply/configure/restart | Disabled by default; no Desktop facade is constructed and no legacy IPC is sent, even with `DSH_OOM_BRIDGE_PROTOCOL=1` |

The HTTP handler uses the third `Peer` argument already admitted by WebServer with `auth:'required'`. It does not admit the same request twice. The confirmed HTTP 400 regression involved repeated admission and missing nested authentication injection; the repaired path preserves Host authentication and explicit dependency injection.

A monitoring/draft write additionally requires an owner principal, a loopback-bound server, a loopback request socket, matching local Host and port, `allowsRemoteAuthorities === false`, and no `Forwarded`, `X-Forwarded-*` or `X-Real-IP` headers. A remotely exposed deployment remains read-only even for a genuine owner. Neither loopback alone nor a frontend button grants permission.

## Build and install the plugin

Use the supported Node range above and the pinned pnpm lockfile:

~~~sh
git clone git@github.com:copypasteltd/dsh-oom-manager.git
cd dsh-oom-manager
pnpm install --frozen-lockfile
pnpm build
npm pack --ignore-scripts
~~~

Install the generated 0.2.0 `.tgz` with the installed DSH carrier's plugin manager or local-package UI. Follow that carrier's supported profile/update workflow; a generic standalone CLI may refuse the reserved Desktop profile. The [bundle patch](<cordis.patch.yml>) registers the Host and built Client. Package publication, installation and UI verification are separate steps; this document does not claim the release has already been published or installed.

Installing this plugin does not change the selected runtime, heap flags or launcher. Disable/remove it through DSH's plugin manager to clean up its sampler, routes and subscriptions. Monitoring settings and drafts are private plugin state; disabling does not delete user business data.

## Understand the measurements

- `old-space MiB` is a next-process request, not preallocation or a total-process cap.
- `heap_size_limit` belongs to the sampled Host isolate. Worker, renderer and tool heaps are not aggregated.
- RSS includes more than JS heap; ArrayBuffers are already part of external memory.
- A stack overflow from recursion is distinct from heap OOM.
- Saving a draft or reloading a plugin cannot rebuild the running V8 isolate.

~~~sh
node src/cli.mjs inspect
node src/cli.mjs crashes --log-directory /absolute/owner-controlled/logs
~~~

CLI measurements describe the CLI process. Use the plugin for actual Host measurements.

## Verification and development

~~~sh
pnpm build
pnpm test
pnpm check
pnpm --dir tests/fixtures/rc030-runtime install --frozen-lockfile --ignore-scripts --ignore-workspace --config.auto-install-peers=false
DSH_COMPAT_RUNTIME="$(node -p 'require("node:path").resolve("tests/fixtures/rc030-runtime")')" pnpm test:compat030
~~~

The [rc.2 integration suite](<tests/integration/rc030.test.mjs>) loads pinned official Cordis, WebServer and Connection services. Its synthetic credential provider creates genuine Peers; it checks actual PID, monitoring/draft revisions and files, owner boundaries, missing authentication, cross-origin requests, Peer revocation, remote-authority read-only policy and unload/reload cleanup. Reported 10/10 coverage is service integration, not Desktop launch, browser or production-profile acceptance. The suite requires its explicit runtime fixture; an absent fixture is a skip and a wrong supplied fixture fails.

`pnpm preview` provides an independent development preview whose metrics belong to its own process. It does not update or replace an installed DSH GUI. Keep unit/model tests, official-service integration, browser acceptance and installed Desktop checks distinct.

## Historical rc.5 archive

The retained [Desktop guide](<integration/desktop/README.md>) and [managed Host guide](<src/adapters/README.md>) describe exact DSH **0.2.2-rc.5 / Node 24.21.0** experiments, including the old plugin alpha.4 installation. They are not 0.3 installation instructions. Legacy constructors require `legacyOptIn:true` plus exact version/hash/manifest proof; the flag alone is insufficient. The 0.2.0 Host plugin never enables that bridge automatically.

[Old settings recording](<assets/media/settings-demo.gif>) · [recording manifest](<assets/media/recording-manifest.json>) · [old alpha.4 installed screenshot](<assets/screenshots/native-installed-alpha4.png>) · [old installed check](<assets/evidence/installed-native-alpha4.json>) · [old theme checks](<assets/evidence/native-theme.json>) · [old Host checks](<assets/evidence/real-host.json>) · [old native helper experiment](<assets/evidence/native-desktop.json>). All are historical rc.5 evidence with their original scope; none qualifies rc.1/rc.2 UI, Desktop protocol 5 or launch behavior. [Architecture/roadmap artifacts](<assets/diagrams/index.html>) also depict historical experiments and future targets.

## Safety and maintenance

No automatic forced GC, heap snapshots, forced quits, task replay, arbitrary executable/argv/env/URL, global environment mutation, hidden telemetry or production-profile migration. Exports/logs are bounded and allowlisted; redaction cannot identify every opaque secret. Store paths must be owner-controlled. Windows ACL and power-loss guarantees require platform validation; same-account malicious code is outside the plugin's isolation model.

Update both READMEs, [CHANGELOG](<CHANGELOG.md>), the [single requirements status](<docs/需求文档.md#implementation-status-020>) and compatibility/tests/evidence with behavior changes. Credentials, official DSH binaries/source archives, private profiles, node_modules and temporary recordings stay out of Git. [MIT license](<LICENSE>).
