# Changelog / 更新说明

## 0.2.0 — 2026-12-15

- Declare exact DSH `0.3.0-rc.1 || 0.3.0-rc.2` and Node `^24.22.3 || >=26.13.1`. / 精确声明当前DSH与Node范围。
- Repair HTTP 400 caused by repeated admission and missing nested authentication injection: consume WebServer's third admitted Peer with required authentication. / 使用WebServer已准入Peer，保留认证。
- Permit revisioned monitoring/draft writes only for a local owner with loopback server/socket, matching Host/port, remote authorities disabled and no forwarding headers; remote owners remain read-only. / 本地owner严格校验后可保存，远程owner只读。
- Disable all launch capabilities by default without constructing the Desktop facade or sending IPC, even when the old protocol marker is set. Retain rc.5 code only behind explicit legacy opt-in and exact proof. / 默认不构造旧桥、不发送IPC，旧适配仅作隔离实验。
- Register independent `settings.section`; use native locale registration/subscription, temporary panel-only Chinese/English override cleared on Host locale change, and inherited font/theme tokens. / 独立设置入口、跟随宿主语言与字体。
- rc.2 official-service integration reports 10/10: actual Cordis/WebServer/Connection, synthetic credential provider, PID, storage revisions, owner/auth/origin/revocation and unload/reload boundaries. / 服务集成与实际Desktop、浏览器验收分开。
- Actual rc.1 candidate installation and Desktop metric/monitoring-save/language smoke passed without Host restart; rc.2 Desktop/native protocol 5 remains unverified and launch stays disabled. / rc.1真实读数、监测保存／恢复、中英面板已验收，启动兼容未扩大。

All earlier entries below describe historical DSH 0.2.2-rc.5 work and their original plugin versions. / 以下记录属于历史rc.5及其原插件版本。

## 0.1.0 — 2026-12-06

- Harden Windows atomic journal publication against transient sharing/filter holds with a bounded 1710ms same-rename retry window; permanent failures still preserve the old journal and fail closed. / Windows日志原子替换增加有界1710ms同次rename重试，持续失败仍保留原日志并安全停止。

- First normal/latest GitHub Release of the verified alpha.6 baseline; no Host/Client behavior or launcher compatibility expansion. / 将已验证的alpha.6基线整理为首个普通/latest正式Release，不改变Host/Client行为或扩大启动器兼容范围。
- Add version-bound stable/prerelease policy, per-version notes and regression tests; the artifact manifest reports the release channel and prerelease flag. / 新增正式/预发布版本策略、版本对应说明及回归测试，构建清单记录发布通道和预发布标志。
- Retain exact Windows adapter pins, diagnostics-only fallback, explicit native consent and the separate managed-profile verification boundaries. / 保留精确Windows适配摘要、诊断降级、显式原生确认及managed隔离验收边界。

## 0.1.0-alpha.6 — 2026-12-06

- Canonicalize isolated CI temporary paths before tests so Windows short-path aliases do not violate storage safety checks. Production path validation remains unchanged. / CI测试临时目录规范化，避免Windows短路径别名触发安全拒绝，生产路径校验不变。

## 0.1.0-alpha.5 — 2026-12-06

- Fix concurrent atomic journal reads while retaining link/hardlink safety checks. / 修复原子替换日志时的并发读取竞态，保留链接及硬链接安全检查。
- Make native-expiry tests deterministic with controlled timers; require Windows and Ubuntu regression gates before GitHub prerelease publication. / 以受控时钟稳定原生确认超时测试，GitHub预发布增加Windows和Ubuntu双平台回归门禁。
- Frontend bytes and launch behavior remain unchanged from alpha.4. / 前端工件及启动行为保持alpha.4不变。

## 0.1.0-alpha.4 — 2026-12-06

- Add tagged GitHub prerelease builds with verified installable tarball, SHA-256 checksums and source-bound release manifest. / 新增标签触发的GitHub预发布构建，提供经验证的安装包、SHA-256和绑定源码提交的构建清单。

- Correct the native primary foreground and pressed-state colors, and protect every started test Host with cleanup. / 修正原生主按钮文字及按下状态语义色，补齐测试Host的异常清理保护。

## 0.1.0-alpha.3 — 2026-12-06

- Rebuild the entire settings panel around DSH native `--dsw-*` theme aliases, inherited fonts, native section typography, parameter-group surfaces and 34 px fields. Remove the independent purple palette, theme detection, large hero and padded card shell. / 全面采用DSH原生主题变量、字体、分组和34px表单，移除独立紫色配色、主题判断、大标题及卡片外壳。
- React to the Host theme and custom token overrides immediately; system color preference no longer overrides an explicit DSH theme. Use container queries for narrow settings columns and preserve keyboard focus, reduced-motion and forced-color behavior. / 随宿主深浅主题和自定义覆盖即时变化，以容器宽度响应布局，保留键盘焦点、减少动效和系统高对比能力。
- Add real isolated DSH settings/browser checks against native computed styles in six theme/width cases. Host metrics, authentication, monitoring data and launch behavior are unchanged. / 新增六组真实隔离设置浏览器验证；不改Host指标、认证、监测数据和启动行为。

## 0.1.0-alpha.2 — 2026-12-03

- Fix physical app.asar hashing inside Electron using original-fs, while retaining virtual member access. Installation preflight caught the difference from ordinary Node. / 修复Electron内物理ASAR哈希读取，保留虚拟成员访问；安装预检发现普通Node与Electron的文件系统差异。
- Add a real installed Electron carrier regression comparing the physical archive SHA-256 with ordinary Node. / 新增真实Electron归档回归，与普通Node物理摘要交叉校验。

## 0.1.0-alpha.1 — 2026-12-03

### Added / 新增

- In-process Host runtime/isolate identity, actual V8 heap limits, separate JS/native/system metrics, bounded history and persistent-pressure rules. / Host原位运行时识别、实际堆边界、分域内存、有界历史与持续压力规则。
- Bilingual DSH settings tab, monitoring/draft revision checks, scoped history paging, sanitized crash evidence and exports. / 双语设置、监测与草稿修订、历史分页、崩溃证据和脱敏导出。
- Strict authenticated/owner HTTP interface preserving DSH admission rules and request budgets. / 保留DSH准入规则、按owner授权及请求预算。
- Exact Windows stock rc.5 and previous local Node baseline prepare/install/restore chain; complete physical resource verification. / 精确Windows官方rc.5和已有本地Node基线准备、安装、恢复及完整资源校验。
- Native-confirmed next-launch runtime/old-space settings, default preservation, a separate opt-in normal-quit reopening helper, no automatic task interruption. / 原生确认的下次启动配置、保留默认及独立确认的正常退出后重开助手。
- Durable cooperative Supervisor and concrete owned managed-Host integration with trusted lifecycle-guard requirement. / 耐久Supervisor及要求可信生命周期guard的managed Host适配。
- Real isolated DSH Host/auth/settings tests and actual-action recording, editable draw.io, checked Archify HTML, dated estimated roadmap. / 真实隔离Host/认证/设置测试与实际操作录制、可编辑图和路线图。

### Scope and evidence / 范围与证据

- This is an alpha engineering delivery, not a claim that every target in the complete requirements has passed production acceptance. / 本版为alpha工程交付，不表示完整目标所有项目均通过生产验收。
- Local Desktop mode saves next-launch settings and optionally prepares reopening after normal quit; it does not claim full automatic drain/restart/rollback or durable post-exit operation history. / 本地Desktop不冒充完整自动事务，操作历史限Host会话。
- Managed-headless real transaction tests use an explicit isolated no-task profile. General production task profiles need an independently verified core-aware guard. / 实际managed事务测试使用明确无任务隔离profile，生产任务需额外可信guard。
- No production profile, installation, credentials or runtime was changed by repository tests. / 仓库测试未改生产profile、安装、凭据或运行时。
- No 24-hour soak, cross-platform Desktop install, official updater coordination or universal signed runtime-download service is claimed. / 未宣称24小时长稳、跨平台Desktop安装、官方更新器集成或通用签名下载服务通过。

### Verified / 验证

- Stable-source tests:168 passed; real isolated Host RPC:9 passed; local tarball installation:1 passed; final deadline-affected config/consent/candidate/restore:27 passed. Suites overlap; counts must not be summed as unique cases. / 测试组存在重叠，不将数字相加冒充独立用例总量。
- Real isolated Electron native confirmation and helper reopening passed on the fixed source: old Host512MiB remained unchanged after save; normal quit reopened a new Host768MiB with measured V8 heap1,006,632,960bytes. This is a minimal test-owned app, not production shell acceptance. / 修复后真实隔离原生确认与助手重开通过，范围不等于生产完整shell验收。
- Archify HTML was source-pinned to6b0d1d4 and passed all four gates; editable draw.io and a dated estimated roadmap are included. / 图表固定到修复提交并通过检查，提供可编辑图与估算路线图。

### Fixed during acceptance / 验收修复

- Expired native confirmation no longer authorizes a late configuration write or restart-helper preparation. Required IPC deadlines, wall/monotonic checks, native-dialog cancellation, disconnect cancellation, and the final configuration publication guard were added with regression tests. / 修复原生确认过期后仍可能产生晚到副作用的问题：IPC期限、双时钟、原生弹窗/断连取消和最终提交边界检查均有回归测试。

### Maintenance / 维护

Update tests, both READMEs, the single requirements status, compatibility and release evidence with behavior changes. Commit and push authorized updates to origin without force push. / 行为更新同步测试、中英README、单份需求实施状态、兼容与证据；提交并推送授权origin，不force-push。
