window.__ModuleLoader__.load({id:"dsh-oom-manager",factory:(require)=>{const React=require("react");
// No imports: DSH embeds this module after removing its ES export declarations.
const CLIENT_HISTORY_LIMIT = 1440;
const DEFAULT_HISTORY_LIMIT = 720;
const HISTORY_PAGE_LIMIT = 720;
const HISTORY_PAGE_BUDGET = 16;
const HISTORY_BYTE_BUDGET = 1024 * 1024;
const SPARKLINE_LIMIT = 120;
const MiB = 1024 * 1024;
const GiB = MiB * 1024;
const presets = [4096, 8192, 12288, 16384];
const TRANSLATIONS = {
  "en": {
    "title": "Runtime & memory",
    "subtitle": "DSH host diagnostics and next-launch settings",
    "language": "Language",
    "refresh": "Refresh readings",
    "loading": "Loading host readings…",
    "refreshing": "Reading…",
    "export": "Export diagnostics",
    "overview": "Current host",
    "hostScope": "Backend host · current JavaScript isolate",
    "node": "Node",
    "v8": "V8",
    "electron": "Electron",
    "pid": "Process ID",
    "started": "Process started",
    "uptime": "Uptime",
    "thread": "Thread",
    "main": "Main thread",
    "worker": "Worker thread",
    "executable": "Executable",
    "unknown": "Unknown",
    "unavailable": "Unavailable",
    "yes": "Yes",
    "no": "No",
    "engineNode": "Standalone Node",
    "engineElectron": "Electron · Node mode",
    "engineUnknown": "Unrecognized host runtime",
    "sampled": "Sampled",
    "validity": "Data validity",
    "valid": "Valid",
    "partial": "Partial",
    "stale": "Stale",
    "invalid": "Invalid",
    "sequence": "Sequence",
    "heap": "JavaScript heap capacity",
    "used": "Used",
    "allocated": "Currently allocated",
    "limit": "Measured V8 heap limit",
    "headroom": "Heap headroom",
    "heapNote": "This isolate’s total V8 heap limit. An old-space target is a startup request, not a process memory cap.",
    "native": "Process & native memory",
    "rss": "Resident process memory · RSS",
    "external": "External allocations",
    "buffers": "ArrayBuffers",
    "nativeMemoryNote": "RSS covers this host process. ArrayBuffers are included in external allocations; these values overlap and must not be added.",
    "nativeNote": "The trusted desktop confirmation binds to this exact plan. Confirming in this webpage cannot authorize a runtime change or restart.",
    "system": "System memory",
    "available": "Available physical memory",
    "total": "Total physical memory",
    "systemNote": "System memory is shared by all applications and is separate from the JavaScript heap.",
    "warnings": "Readings & warnings",
    "pressureNormal": "Host reports normal heap pressure",
    "pressureWarning": "Host reports a heap warning",
    "pressureCritical": "Host reports critical heap pressure",
    "pressureUnknown": "Heap pressure unavailable",
    "thresholdNote": "Pressure states use persistent host samples and hysteresis. They do not predict whether an OOM will occur.",
    "systemLow": "Available physical memory is below 10%.",
    "staleNote": "The latest reading is stale or invalid. Refresh before drawing conclusions.",
    "incompleteNote": "Some readings are unavailable; missing values are not zero.",
    "mismatchNote": "The observed heap does not match the launch verification policy.",
    "cageNote": "Pointer compression or a shared V8 cage is reported. Increasing old-space may not increase the measured heap limit.",
    "history": "Memory history",
    "historyNote": "Bounded history for this host and thread only. Gaps are not interpolated.",
    "noHistory": "No valid heap history is available for this scope.",
    "historyBound": "samples retained in this view",
    "chartBound": "points plotted",
    "truncated": "Source history was truncated.",
    "scope": "History scope",
    "recentSamples": "Recent samples",
    "time": "Time",
    "crashes": "Crash evidence",
    "refreshCrashes": "Read crash reports",
    "noCrashes": "No crash reports in the scanned coverage.",
    "crashNote": "A bounded log scan may miss events. An exit code alone does not establish a heap OOM.",
    "evidence": "Evidence lines",
    "exitCode": "Exit code",
    "coverage": "Scan coverage",
    "heapOom": "JavaScript heap OOM",
    "stackOverflow": "Call stack overflow",
    "stackNote": "Increasing old-space does not fix recursive call stack overflow.",
    "rendererCrash": "Renderer crash",
    "abnormalExit": "Abnormal exit",
    "unknownCrash": "Unknown crash",
    "next": "Next launch",
    "nextNote": "Save a draft, preview its effects, then request native confirmation. Actual runtime and heap remain visible above.",
    "runtime": "Runtime",
    "preserveRuntime": "Preserve current runtime",
    "chooseRuntime": "Choose a supported runtime",
    "runtimeId": "Supported runtime",
    "oldSpace": "Old-space target",
    "preserve": "Preserve current setting",
    "runtimeDefault": "Runtime default",
    "runtimeDefaultUnsupported": "This launcher cannot safely restore the runtime default. Preserve the current setting or select an explicit old-space limit.",
    "custom": "Custom",
    "customMiB": "Custom old-space · MiB",
    "customHelp": "256–32768 MiB, in steps of 256 MiB. Compatibility is checked by the host.",
    "customError": "Enter a whole number from 256 to 32768 MiB in steps of 256.",
    "runtimeError": "Select an available supported runtime.",
    "savedTarget": "Saved draft target",
    "unsavedTarget": "Unsaved draft",
    "requested": "Committed old-space request",
    "noRequest": "No explicit request reported",
    "observed": "Currently observed heap limit",
    "verification": "Launch verification",
    "unverified": "Unverified",
    "pendingRestart": "Pending restart",
    "verified": "Verified",
    "mismatch": "Target not reached",
    "savedNote": "A saved draft does not change launch configuration or prove that a heap target is active.",
    "draftOnlyNote": "This target can still be saved as a draft. Preview and apply require a compatible launcher and runtime.",
    "reloadDraft": "Reload saved draft",
    "reloadMonitor": "Reload saved monitoring",
    "operationHistory": "Operation history",
    "recovery": "Recovery guidance",
    "saveDraft": "Save draft",
    "preview": "Preview launch plan",
    "discard": "Discard edits",
    "revision": "Revision",
    "compatibility": "Compatibility",
    "supported": "Available",
    "unsupported": "Unavailable",
    "canPlan": "Create a preview",
    "canApply": "Apply launch configuration",
    "canSwitch": "Switch runtime",
    "canRestart": "Restart safely",
    "canConfigureNextLaunch": "Save next-launch configuration",
    "canSelectRuntimeNextLaunch": "Select runtime for next launch",
    "canPrepareNormalRestart": "Prepare restart after normal quit",
    "prepareRestart": "Prepare restart after normal quit",
    "prepareRestartNote": "A second desktop confirmation prepares a helper to start DSH after you quit normally from its menu. This action does not quit DSH. Save your work before you quit.",
    "restartPrepared": "Restart helper prepared. Save your work and quit DSH normally from its menu; the helper will then start DSH. The current host heap remains unverified against the saved target.",
    "prepareRestartSubmitted": "Restart preparation was submitted. Read operation status before taking further action; this request will not be replayed.",
    "noReasons": "No additional capability details reported.",
    "noAdapter": "A supported launcher is required for this action. Readings and monitoring remain available.",
    "noFingerprint": "A trusted host observation is required to create a plan.",
    "saveFirst": "Save draft changes before previewing.",
    "planTitle": "Launch plan preview",
    "planTarget": "Planned target",
    "affected": "Affected processes",
    "restart": "Restart required",
    "configDiff": "Launch configuration changes",
    "expires": "Expires",
    "expired": "This plan has expired. Create a new preview.",
    "readiness": "Execution readiness",
    "ready": "Ready for native confirmation",
    "needsAcquisition": "Runtime resources must be prepared before applying",
    "blocked": "Execution unavailable",
    "planWarnings": "Plan warnings",
    "noDiff": "No configuration changes reported.",
    "nativeConfirm": "Apply with native confirmation",
    "nativeSave": "Save with desktop confirmation",
    "nextLaunchNote": "Save a draft, preview its effects, then save next-launch settings through desktop confirmation. Quit DSH normally and reopen it when your work is saved.",
    "nativeSaveNote": "Desktop confirmation saves these settings for the next launch. Save your work, quit DSH normally, then reopen it. Verify the new host readings after reopening.",
    "awaitingNormalQuit": "Next-launch configuration saved. Save your work, quit DSH normally, then reopen it. The current host has not been verified against these saved settings.",
    "persistedLaunchTarget": "Saved next-launch configuration",
    "currentHostUnchanged": "Current host readings remain separate from the saved next-launch configuration.",
    "monitor": "Monitoring",
    "enabled": "Enable host monitoring",
    "monitorNote": "Monitoring settings take effect without a restart. The panel pauses automatic reads while hidden.",
    "interval": "Sample interval · seconds",
    "retained": "Maximum history samples",
    "warning": "Heap warning · %",
    "critical": "Heap critical · %",
    "monitorError": "Use 5–60 seconds, 60–1440 samples, warning 50–94%, and critical 51–95% above warning.",
    "saveMonitor": "Save monitoring",
    "persisted": "Saved monitoring configuration",
    "defaultPolling": "Panel refreshes every 10 seconds by default.",
    "monitoringOff": "Automatic readings are paused because monitoring is disabled. Manual refresh remains available.",
    "operation": "Operation status",
    "operationId": "Operation ID",
    "lookup": "Read status",
    "cancel": "Cancel operation",
    "state": "State",
    "effects": "Effect state",
    "reconnectNote": "After a disconnect, read this operation’s status before starting anything else.",
    "cancelNote": "Cancellation is available only in a stage reported as cancellable. Already applied effects may remain.",
    "requestUnknown": "Apply did not return a confirmed operation. Keep this request ID and read status before retrying.",
    "requestId": "Request ID",
    "noOperation": "No operation started in this panel.",
    "applyOnce": "This preview was submitted. Read operation status or create a new preview.",
    "diagnosticTitle": "Sanitized diagnostic preview",
    "diagnosticNote": "Only the host-provided sanitized report is exported. Review this text before saving; it is not uploaded.",
    "download": "Save diagnostic file",
    "close": "Close preview",
    "draftSaved": "Draft saved. Launch configuration is unchanged.",
    "monitorSaved": "Monitoring configuration saved.",
    "planCreated": "Launch plan ready for review.",
    "exportReady": "Sanitized diagnostic preview is ready.",
    "cancelled": "Cancellation response received.",
    "statusLoaded": "Operation status loaded.",
    "busy": "Working…",
    "flags": "V8 build flags",
    "pointerCompression": "Pointer compression",
    "sharedCage": "Shared cage",
    "v8Sandbox": "V8 sandbox",
    "readOnly": "Host diagnostics",
    "invalidPlan": "The host returned an incomplete plan. Refresh and create a new preview.",
    "invalidOperation": "The host did not return an operation ID.",
    "serviceMissing": "The runtime service is unavailable.",
    "exportInvalid": "The host did not provide a valid diagnostic report.",
    "hideHistory": "Hide recent samples",
    "showHistory": "Show recent samples",
    "operationSucceeded": "Operation finished; verify the host readings above.",
    "operationFailed": "Operation stopped. Review its effect and verification state.",
    "statusUnknown": "Status unknown",
    "cancelUnavailable": "Cancellation is not available for this stage."
  },
  "zh": {
    "title": "运行时与内存",
    "subtitle": "DSH 宿主诊断与下次启动设置",
    "language": "语言",
    "refresh": "刷新读数",
    "loading": "正在读取宿主指标…",
    "refreshing": "读取中…",
    "export": "导出诊断",
    "overview": "当前宿主",
    "hostScope": "后台宿主 · 当前 JavaScript isolate",
    "node": "Node",
    "v8": "V8",
    "electron": "Electron",
    "pid": "进程 ID",
    "started": "进程启动时间",
    "uptime": "已运行",
    "thread": "线程",
    "main": "主线程",
    "worker": "工作线程",
    "executable": "可执行文件",
    "unknown": "未知",
    "unavailable": "不可用",
    "yes": "是",
    "no": "否",
    "engineNode": "独立 Node",
    "engineElectron": "Electron · Node 模式",
    "engineUnknown": "未识别的宿主运行时",
    "sampled": "采样时间",
    "validity": "数据有效性",
    "valid": "有效",
    "partial": "部分有效",
    "stale": "已过期",
    "invalid": "无效",
    "sequence": "采样序号",
    "heap": "JavaScript 堆容量",
    "used": "已用",
    "allocated": "当前已分配",
    "limit": "实测 V8 总堆上限",
    "headroom": "堆剩余空间",
    "heapNote": "这是当前 isolate 的 V8 总堆上限。老生代目标是启动请求，不是进程内存上限。",
    "native": "进程与原生内存",
    "rss": "进程驻留内存 · RSS",
    "external": "外部分配",
    "buffers": "ArrayBuffers",
    "nativeMemoryNote": "RSS 覆盖此宿主进程。ArrayBuffers 已包含在外部分配中；这些指标存在重叠，不能相加。",
    "nativeNote": "受信桌面确认将绑定此计划。在本网页中确认不能授权更改运行时或重启。",
    "system": "系统内存",
    "available": "可用物理内存",
    "total": "物理内存总量",
    "systemNote": "系统内存由所有应用共享，与 JavaScript 堆分别统计。",
    "warnings": "读数与提示",
    "pressureNormal": "宿主报告堆压力正常",
    "pressureWarning": "宿主报告堆预警状态",
    "pressureCritical": "宿主报告堆高压状态",
    "pressureUnknown": "堆压力不可用",
    "thresholdNote": "压力状态由宿主持续采样与滞回规则决定，不能预测是否一定发生 OOM。",
    "systemLow": "可用物理内存低于 10%。",
    "staleNote": "最新样本已过期或无效。请刷新后再判断。",
    "incompleteNote": "部分读数不可用；缺失值不等于零。",
    "mismatchNote": "实测堆未满足启动验证策略。",
    "cageNote": "检测到指针压缩或共享 V8 cage。增大老生代可能不会提高实测堆上限。",
    "history": "内存历史",
    "historyNote": "仅展示同一宿主与线程的有界历史。缺失样本不插值。",
    "noHistory": "当前范围暂无有效堆历史。",
    "historyBound": "个样本保留在当前视图",
    "chartBound": "个绘制点",
    "truncated": "历史数据源已截断。",
    "scope": "历史范围",
    "recentSamples": "最近样本",
    "time": "时间",
    "crashes": "崩溃证据",
    "refreshCrashes": "读取崩溃报告",
    "noCrashes": "本次扫描范围内没有崩溃报告。",
    "crashNote": "有界日志扫描可能遗漏事件。单凭退出码不能认定为堆 OOM。",
    "evidence": "证据行",
    "exitCode": "退出码",
    "coverage": "扫描覆盖",
    "heapOom": "JavaScript 堆 OOM",
    "stackOverflow": "调用栈溢出",
    "stackNote": "增大老生代无法解决递归导致的调用栈溢出。",
    "rendererCrash": "渲染进程崩溃",
    "abnormalExit": "异常退出",
    "unknownCrash": "未知崩溃",
    "next": "下次启动",
    "nextNote": "保存草稿、预览影响，再发起本机确认。上方始终显示实际运行时与堆读数。",
    "runtime": "运行时",
    "preserveRuntime": "保留当前运行时",
    "chooseRuntime": "选择受支持的运行时",
    "runtimeId": "受支持的运行时",
    "oldSpace": "老生代目标",
    "preserve": "保留当前设置",
    "runtimeDefault": "运行时默认",
    "runtimeDefaultUnsupported": "此启动器无法安全恢复运行时默认值。请保留当前设置或选择明确的老生代上限。",
    "custom": "自定义",
    "customMiB": "自定义老生代 · MiB",
    "customHelp": "256–32768 MiB，步长 256 MiB。由宿主检查兼容性。",
    "customError": "请输入 256–32768 MiB 之间、以 256 为步长的整数。",
    "runtimeError": "请选择可用的受支持运行时。",
    "savedTarget": "已保存的草稿目标",
    "unsavedTarget": "尚未保存的草稿",
    "requested": "已提交的老生代请求",
    "noRequest": "未报告显式请求",
    "observed": "当前实测堆上限",
    "verification": "启动验证",
    "unverified": "未验证",
    "pendingRestart": "待重启",
    "verified": "已验证",
    "mismatch": "未达到目标",
    "savedNote": "保存草稿不会修改启动配置，也不代表堆目标已经生效。",
    "draftOnlyNote": "此目标仍可保存为草稿；预览和应用需要兼容的启动器与运行时。",
    "reloadDraft": "重新读取已保存草稿",
    "reloadMonitor": "重新读取已保存监测配置",
    "operationHistory": "操作历史",
    "recovery": "恢复指引",
    "saveDraft": "保存草稿",
    "preview": "预览启动计划",
    "discard": "放弃修改",
    "revision": "版本",
    "compatibility": "兼容性",
    "supported": "可用",
    "unsupported": "不可用",
    "canPlan": "创建预览",
    "canApply": "应用启动配置",
    "canSwitch": "切换运行时",
    "canRestart": "安全重启",
    "canConfigureNextLaunch": "保存下次启动配置",
    "canSelectRuntimeNextLaunch": "选择下次启动运行时",
    "canPrepareNormalRestart": "准备正常退出后重启",
    "prepareRestart": "准备正常退出后重启",
    "prepareRestartNote": "第二次桌面确认将准备辅助程序，在您从菜单正常退出后启动 DSH。此操作不会退出 DSH。请在退出前保存工作。",
    "restartPrepared": "重启辅助程序已准备，等待您手动从菜单正常退出 DSH；之后辅助程序将启动 DSH。当前宿主堆尚未按已保存目标完成验证。",
    "prepareRestartSubmitted": "重启准备请求已提交。请先读取操作状态再采取后续操作；此请求不会重复发送。",
    "noReasons": "宿主未报告其他能力详情。",
    "noAdapter": "此操作需要受支持的启动器；指标和监测仍可使用。",
    "noFingerprint": "创建计划需要可信的宿主观测信息。",
    "saveFirst": "预览前请先保存草稿修改。",
    "planTitle": "启动计划预览",
    "planTarget": "计划目标",
    "affected": "受影响的进程",
    "restart": "需要重启",
    "configDiff": "启动配置变更",
    "expires": "有效期至",
    "expired": "计划已过期，请重新创建预览。",
    "readiness": "执行准备状态",
    "ready": "可发起本机确认",
    "needsAcquisition": "应用前需要准备运行时资源",
    "blocked": "当前无法执行",
    "planWarnings": "计划提示",
    "noDiff": "未报告配置变更。",
    "nativeConfirm": "通过本机确认应用",
    "nativeSave": "经桌面确认后保存",
    "nextLaunchNote": "保存草稿、预览影响，再经桌面确认保存下次启动设置。保存工作后，正常退出 DSH 并重新打开。",
    "nativeSaveNote": "桌面确认后将保存此设置供下次启动使用。请保存工作、正常退出 DSH，再重新打开，并核对新宿主读数。",
    "awaitingNormalQuit": "下次启动配置已保存。请保存工作、正常退出 DSH 后重新打开。当前宿主尚未按此已保存配置完成验证。",
    "persistedLaunchTarget": "已保存的下次启动配置",
    "currentHostUnchanged": "当前宿主读数与已保存的下次启动配置分别展示。",
    "monitor": "监测设置",
    "enabled": "启用宿主监测",
    "monitorNote": "监测设置无需重启即可生效。页面隐藏时暂停自动读取。",
    "interval": "采样间隔 · 秒",
    "retained": "最多保留样本数",
    "warning": "堆预警阈值 · %",
    "critical": "堆高压阈值 · %",
    "monitorError": "请使用 5–60 秒、60–1440 个样本，预警阈值 50–94%，高压阈值 51–95% 且高于预警值。",
    "saveMonitor": "保存监测设置",
    "persisted": "已保存的监测配置",
    "defaultPolling": "页面默认每 10 秒刷新一次。",
    "monitoringOff": "监测已禁用，自动读数已暂停；仍可手动刷新。",
    "operation": "操作状态",
    "operationId": "操作 ID",
    "lookup": "读取状态",
    "cancel": "取消操作",
    "state": "状态",
    "effects": "已发生效果",
    "reconnectNote": "断开连接后，请先读取此操作的状态，再发起其他操作。",
    "cancelNote": "仅当宿主报告当前阶段可取消时才提供取消。已经生效的变更可能保留。",
    "requestUnknown": "应用请求未返回已确认的操作。请保留请求 ID 并先查询状态，再决定是否重试。",
    "requestId": "请求 ID",
    "noOperation": "当前面板尚未发起操作。",
    "applyOnce": "此预览已提交。请读取操作状态或重新创建预览。",
    "diagnosticTitle": "脱敏诊断预览",
    "diagnosticNote": "仅导出宿主提供的脱敏报告。保存前请检查内容；不会上传报告。",
    "download": "保存诊断文件",
    "close": "关闭预览",
    "draftSaved": "草稿已保存，启动配置尚未改变。",
    "monitorSaved": "监测配置已保存。",
    "planCreated": "启动计划已生成，请检查预览。",
    "exportReady": "脱敏诊断预览已就绪。",
    "cancelled": "已收到取消操作的响应。",
    "statusLoaded": "操作状态已更新。",
    "busy": "处理中…",
    "flags": "V8 构建标记",
    "pointerCompression": "指针压缩",
    "sharedCage": "共享 cage",
    "v8Sandbox": "V8 沙箱",
    "readOnly": "宿主诊断",
    "invalidPlan": "宿主返回的计划不完整。请刷新并重新预览。",
    "invalidOperation": "宿主未返回操作 ID。",
    "serviceMissing": "运行时服务不可用。",
    "exportInvalid": "宿主未提供有效的诊断报告。",
    "hideHistory": "收起最近样本",
    "showHistory": "展开最近样本",
    "operationSucceeded": "操作已结束；请核对上方宿主读数与验证状态。",
    "operationFailed": "操作已停止，请检查已发生效果与验证状态。",
    "statusUnknown": "状态未知",
    "cancelUnavailable": "当前阶段不可取消。"
  }
};
const words = TRANSLATIONS;
const operationLabels = {
  helper_prepared_waiting_normal_quit: ['Helper prepared · awaiting normal quit', '辅助程序已准备 · 等待正常退出'],
  awaiting_normal_quit: ['Saved · awaiting normal quit', '已保存 · 等待正常退出'], 'awaiting-normal-quit': ['Saved · awaiting normal quit', '已保存 · 等待正常退出'],
  planned: ['Plan accepted', '计划已接受'], authorized: ['Native confirmation accepted', '本机确认已接受'], quiescing: ['Waiting for safe shutdown', '等待安全退出'], stopped: ['Previous host stopped', '旧宿主已停止'], switched: ['Runtime switched', '运行时已切换'], starting: ['Starting new host', '启动新宿主'], aborted: ['Aborted', '已中止'], recovery_required: ['Recovery required', '需要恢复'], 'recovery-required': ['Recovery required', '需要恢复'],
  created: ['Created', '已创建'], awaiting_confirmation: ['Awaiting native confirmation', '等待本机确认'], 'awaiting-confirmation': ['Awaiting native confirmation', '等待本机确认'], confirming: ['Awaiting native confirmation', '等待本机确认'], pending: ['Pending', '等待中'], preparing: ['Preparing', '准备中'], prepared: ['Prepared', '准备完成'], draining: ['Waiting for safe shutdown', '等待安全退出'], switching: ['Switching runtime', '正在切换运行时'], restarting: ['Restarting', '重启中'], verifying: ['Verifying new host', '验证新宿主'], committed: ['Committed', '已提交'], succeeded: ['Succeeded', '已完成'], completed: ['Completed', '已结束'], cancelled: ['Cancelled', '已取消'], failed: ['Failed', '失败'], rolling_back: ['Rolling back', '回退中'], 'rolling-back': ['Rolling back', '回退中'], rolled_back: ['Rolled back', '已回退'], 'rolled-back': ['Rolled back', '已回退'], manual_recovery: ['Manual recovery required', '需要手动恢复'], 'manual-recovery': ['Manual recovery required', '需要手动恢复'], rejected: ['Rejected', '已拒绝'], unknown: ['Unknown', '未知']
};
const terminalStates = new Set(['committed', 'succeeded', 'completed', 'cancelled', 'failed', 'rolled_back', 'rolled-back', 'manual_recovery', 'manual-recovery', 'rejected', 'aborted']);
const blockedStates = new Set(['recovery_required', 'recovery-required', 'manual_recovery', 'manual-recovery', 'awaiting_normal_quit', 'awaiting-normal-quit', 'helper_prepared_waiting_normal_quit']);
const finite = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const text = value => value == null ? '' : String(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const language = value => /^en(?:$|[-_])/i.test(text(value)) ? 'en' : 'zh';
const timestamp = value => typeof value === 'number' ? value : Date.parse(value);
const epoch = value => { const n = timestamp(value); return Number.isFinite(n) ? n : null; };
const normalizedState = value => text(value).toLowerCase();
function operationLabel(value, locale, t) {
  const key = normalizedState(value);
  return operationLabels[key]?.[locale === 'zh' ? 1 : 0] || text(value) || t.statusUnknown;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function formatBytes(value, locale = 'en') {
  if (!finite(value)) return '—';
  const [unit, divisor] = value >= GiB ? ['GiB', GiB] : value >= MiB ? ['MiB', MiB] : value >= 1024 ? ['KiB', 1024] : ['B', 1];
  return new Intl.NumberFormat(language(locale) === 'zh' ? 'zh-CN' : 'en-US', { maximumFractionDigits: divisor === 1 ? 0 : 2 }).format(value / divisor) + ' ' + unit;
}
function validMetric(sample, key) {
  if (!sample || !finite(sample[key])) return null;
  const validity = sample.validity;
  if (validity === false || ['invalid', 'stale', 'missing', 'unavailable'].includes(validity)) return null;
  if (validity && typeof validity === 'object') {
    if (validity.valid === false || ['invalid', 'stale'].includes(validity.status)) return null;
    const field = validity[key];
    if (field === false || ['invalid', 'missing', 'unavailable'].includes(field) || field && typeof field === 'object' && field.valid === false) return null;
  }
  return sample[key];
}
function validityName(sample) {
  const value = sample && sample.validity;
  if (value === false) return 'invalid';
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') return value.status || (value.valid === false ? 'invalid' : 'partial');
  return value === true ? 'valid' : 'unknown';
}
function sampleKey(sample) { return text(sample && sample.sequence) + ':' + text(sample && sample.sampledAt); }
function boundHistory(samples, limit = DEFAULT_HISTORY_LIMIT) {
  const size = Number.isSafeInteger(limit) ? clamp(limit, 1, CLIENT_HISTORY_LIMIT) : CLIENT_HISTORY_LIMIT;
  const result = new Map();
  for (const sample of (Array.isArray(samples) ? samples.slice(-CLIENT_HISTORY_LIMIT * 2) : [])) {
    if (sample && typeof sample === 'object') result.set(sampleKey(sample), sample);
  }
  const rows = [...result.values()].sort((a, b) => (epoch(a.sampledAt) || 0) - (epoch(b.sampledAt) || 0) || (a.sequence || 0) - (b.sequence || 0)).slice(-size);
  let bytes = 0;
  for (let index = rows.length - 1; index >= 0; index--) {
    bytes += new TextEncoder().encode(JSON.stringify(rows[index])).byteLength;
    if (bytes > HISTORY_BYTE_BUDGET) return rows.slice(index + 1);
  }
  return rows;
}
function sparklineData(samples, pointLimit = SPARKLINE_LIMIT) {
  const bounded = boundHistory(samples, CLIENT_HISTORY_LIMIT);
  const maxPoints = Number.isSafeInteger(pointLimit) ? clamp(pointLimit, 2, SPARKLINE_LIMIT) : SPARKLINE_LIMIT;
  const stride = Math.max(1, Math.ceil(bounded.length / maxPoints));
  const chosen = bounded.filter((_, index) => index % stride === 0 || index === bounded.length - 1).slice(-maxPoints);
  const valid = chosen.filter(s => validMetric(s, 'heapUsedBytes') !== null && validMetric(s, 'heapSizeLimitBytes') > 0 && epoch(s.sampledAt) !== null);
  if (valid.length === 0) return { paths: [], points: 0, start: null, end: null, ceiling: null };
  const start = epoch(chosen[0].sampledAt) ?? epoch(valid[0].sampledAt);
  const end = epoch(chosen[chosen.length - 1].sampledAt) ?? epoch(valid[valid.length - 1].sampledAt);
  const ceiling = Math.max(...valid.map(s => s.heapSizeLimitBytes), 1);
  const paths = [];
  let path = '';
  let previous = null;
  let previousIndex = -1;
  const indices = new Map(bounded.map((sample, index) => [sample, index]));
  for (const sample of chosen) {
    const at = epoch(sample.sampledAt);
    const used = validMetric(sample, 'heapUsedBytes');
    const limit = validMetric(sample, 'heapSizeLimitBytes');
    const broken = used === null || !(limit > 0) || at === null;
    const sampleIndex = indices.get(sample);
    const skippedInvalid = previous && bounded.slice(previousIndex + 1, sampleIndex).some(row => validMetric(row, 'heapUsedBytes') === null || !(validMetric(row, 'heapSizeLimitBytes') > 0));
    const gap = previous && (skippedInvalid || at - epoch(previous.sampledAt) > Math.max(120000, stride * 90000) || finite(previous.sequence) && finite(sample.sequence) && sample.sequence - previous.sequence > stride + 1);
    if (broken || gap) { if (path) paths.push(path); path = ''; }
    if (!broken) {
      const x = 6 + (at - start) / Math.max(1, end - start) * 588;
      const y = 100 - clamp(used / ceiling, 0, 1) * 88;
      path += (path ? ' L' : 'M') + x.toFixed(2) + ',' + y.toFixed(2);
      previous = sample; previousIndex = sampleIndex;
    } else { previous = null; previousIndex = -1; }
  }
  if (path) paths.push(path);
  return { paths, points: valid.length, start, end, ceiling };
}
function normalizeTarget(target) {
  const runtime = target && target.runtime || {};
  const oldSpace = target && target.oldSpace || {};
  return {
    runtime: runtime.mode === 'select' ? { mode: 'select', runtimeId: text(runtime.runtimeId) } : { mode: 'preserve' },
    oldSpace: oldSpace.mode === 'explicit' ? { mode: 'explicit', limitMiB: oldSpace.limitMiB } : { mode: oldSpace.mode === 'runtime-default' ? 'runtime-default' : 'preserve' }
  };
}
function validateDraftTarget(target) {
  if (!['preserve', 'select'].includes(target.runtime.mode) || target.runtime.mode === 'select' && (typeof target.runtime.runtimeId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(target.runtime.runtimeId))) return 'runtimeError';
  if (!['preserve', 'runtime-default', 'explicit'].includes(target.oldSpace.mode)) return 'customError';
  const value = target.oldSpace.limitMiB;
  if (target.oldSpace.mode === 'explicit' && (!Number.isSafeInteger(value) || value < 256 || value > 32768 || value % 256 !== 0)) return 'customError';
  return null;
}
function validateTarget(target, runtimes = []) {
  return validateDraftTarget(target) || (target.runtime.mode === 'select' && !runtimes.some(runtime => runtime.id === target.runtime.runtimeId) ? 'runtimeError' : null);
}
function validateMonitoring(config) {
  return !!config && typeof config.enabled === 'boolean' && Number.isSafeInteger(config.sampleIntervalMs) && config.sampleIntervalMs >= 5000 && config.sampleIntervalMs <= 60000 && Number.isSafeInteger(config.historyMaxSamples) && config.historyMaxSamples >= 60 && config.historyMaxSamples <= 1440 && Number.isSafeInteger(config.warningPercent) && config.warningPercent >= 50 && config.warningPercent <= 94 && Number.isSafeInteger(config.criticalPercent) && config.criticalPercent >= 51 && config.criticalPercent <= 95 && config.criticalPercent > config.warningPercent;
}
function monitorFields(config) {
  return { enabled: config.enabled, sampleIntervalMs: config.sampleIntervalMs, historyMaxSamples: config.historyMaxSamples, warningPercent: config.warningPercent, criticalPercent: config.criticalPercent };
}
function errorInfo(error) { return { code: text(error && error.code || 'E_CLIENT'), message: text(error && error.message || error || 'Unknown error') }; }
function printable(value, max = 18000) {
  try { return (typeof value === 'string' ? value : JSON.stringify(value, null, 2) || '').slice(0, max); } catch { return '—'; }
}
function requestKey() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return 'oom-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}
function dateLabel(value, locale, timeOnly = false) {
  const at = epoch(value);
  if (at === null) return '—';
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', timeOnly ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' }).format(at);
}
function uptimeLabel(seconds) {
  if (!finite(seconds)) return '—';
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm' : minutes + 'm ' + Math.floor(seconds % 60) + 's';
}
function engineName(engine, t) {
  if (['node', 'standalone-node', 'plain-node'].includes(engine)) return t.engineNode;
  if (['electron', 'electron-node', 'electron-node-mode'].includes(engine)) return t.engineElectron;
  return engine ? t.engineUnknown + ' · ' + text(engine) : t.engineUnknown;
}
function verificationName(value, t) { return ({ unverified: t.unverified, 'pending-restart': t.pendingRestart, verified: t.verified, mismatch: t.mismatch })[value] || t.unknown; }
function targetSummary(target, runtimes, t) {
  if (!target) return '—';
  const runtime = target.runtime.mode === 'select' ? (runtimes.find(item => item.id === target.runtime.runtimeId)?.label || target.runtime.runtimeId || t.unknown) : t.preserveRuntime;
  const memory = target.oldSpace.mode === 'explicit' ? text(target.oldSpace.limitMiB) + ' MiB' : target.oldSpace.mode === 'runtime-default' ? t.runtimeDefault : t.preserve;
  return runtime + ' · ' + memory;
}
function canCancelOperation(operation) {
  return !!operation && !terminalStates.has(normalizedState(operation.state)) && !blockedStates.has(normalizedState(operation.state)) && operation.cancelRequested !== true && (operation.canCancel === true || operation.cancellable === true);
}
function readStoredOperation() {
  try { return globalThis.sessionStorage?.getItem('dsh-oom-manager.operation') || ''; } catch { return ''; }
}
function storeOperation(id) {
  try { globalThis.sessionStorage?.setItem('dsh-oom-manager.operation', id); } catch { /* Storage can be unavailable in embedded settings. */ }
}

function createPanel(React) {
  const h = React.createElement;
  const { useState, useEffect, useRef, useCallback } = React;
  function Panel({ service, hostLocale, translate, initialLocale = 'zh-CN' }) {
    const [hostSnapshot, setHostSnapshot] = useState(() => hostLocale?.getSnapshot());
    const [localeOverride, setLocaleOverride] = useState(null);
    useEffect(() => {
      let live = true;
      let active = hostSnapshot?.active;
      const update = () => {
        if (!live) return;
        const next = hostLocale?.getSnapshot();
        if (next?.active !== active) setLocaleOverride(null);
        active = next?.active;
        setHostSnapshot(next);
      };
      setLocaleOverride(null);
      const unsubscribe = hostLocale?.subscribe(update);
      update();
      return () => { live = false; unsubscribe?.(); };
    }, [hostLocale]);
    // Chinese/EN is a mount-local override. A Host locale switch clears it;
    // never call setLocale, which persists the user's global preference.
    const locale = localeOverride || (hostSnapshot ? /^zh(?:$|[-_])/i.test(hostSnapshot.active) ? 'zh' : 'en' : language(initialLocale));
    const setLocale = value => setLocaleOverride(value);
    const t = !localeOverride && hostSnapshot && translate
      ? Object.fromEntries(Object.keys(words.en).map(key => [key, translate(key)]))
      : words[locale];
    const [report, setReport] = useState(null);
    const [history, setHistory] = useState({ samples: [], scopeKey: null, truncated: false });
    const [crashes, setCrashes] = useState(null);
    const [monitorSaved, setMonitorSaved] = useState(null);
    const [monitorEdit, setMonitorEdit] = useState(null);
    const [draft, setDraft] = useState(null);
    const [target, setTarget] = useState(() => normalizeTarget(null));
    const [oldSpaceChoice, setOldSpaceChoice] = useState('preserve');
    const [customLimit, setCustomLimit] = useState('4096');
    const [plan, setPlan] = useState(null);
    const [submitted, setSubmitted] = useState(null);
    const [operation, setOperation] = useState(null);
    const [restartRequests, setRestartRequests] = useState({});
    const [operationInput, setOperationInput] = useState(readStoredOperation);
    const [diagnostic, setDiagnostic] = useState(null);
    const [busy, setBusy] = useState({});
    const [errors, setErrors] = useState({});
    const [notice, setNotice] = useState(null);
    const [now, setNow] = useState(Date.now);
    const [samplesOpen, setSamplesOpen] = useState(false);
    const mounted = useRef(false);
    const generation = useRef(0);
    const inFlight = useRef(new Map());
    const reportRef = useRef(null);
    const historyRef = useRef({ samples: [], scopeKey: null, afterSequence: 0, truncated: false });
    const monitorRef = useRef(null);
    const operationRef = useRef(null);
    const submittedRef = useRef(null);
    const restartRequestsRef = useRef(new Map());
    const unknownApply = useRef(false);
    const id = useRef(null);
    if (id.current === null) id.current = 'oom-' + requestKey();
    const call = useCallback((method, payload = {}) => {
      if (!service || typeof service.call !== 'function') return Promise.reject({ code: 'E_SERVICE_UNAVAILABLE', message: words.en.serviceMissing });
      return service.call(method, payload);
    }, [service]);
    const setError = useCallback((area, error) => setErrors(current => ({ ...current, [area]: error ? errorInfo(error) : null })), []);
    const work = useCallback(async (area, task) => {
      if (inFlight.current.has(area)) return undefined;
      const token = generation.current;
      const request = {};
      inFlight.current.set(area, request);
      setBusy(current => ({ ...current, [area]: true }));
      setError(area, null);
      try { return await task(() => mounted.current && token === generation.current); }
      catch (error) { if (mounted.current && token === generation.current) setError(area, error); return undefined; }
      finally {
        if (inFlight.current.get(area) === request) inFlight.current.delete(area);
        if (mounted.current && token === generation.current) setBusy(current => ({ ...current, [area]: false }));
      }
    }, [setError]);
    const adoptDraft = useCallback(value => {
      const next = normalizeTarget(value.target);
      setDraft({ ...value, target: next }); setTarget(next);
      const choice = next.oldSpace.mode === 'explicit' ? presets.includes(next.oldSpace.limitMiB) ? text(next.oldSpace.limitMiB) : 'custom' : next.oldSpace.mode;
      setOldSpaceChoice(choice);
      if (next.oldSpace.mode === 'explicit') setCustomLimit(text(next.oldSpace.limitMiB));
    }, []);
    const adoptOperation = useCallback(value => {
      const operationId = value && (value.operationId || value.id);
      if (!operationId) throw { code: 'E_OPERATION_INVALID', message: words.en.invalidOperation };
      const next = { ...value, operationId };
      operationRef.current = next; setOperation(next); setOperationInput(operationId); storeOperation(operationId);
    }, []);
    const refreshTelemetry = useCallback((force = false) => work('readings', async live => {
      const value = await call('inspect', force === true ? { refresh: true } : {});
      if (!live()) return;
      const previous = reportRef.current;
      reportRef.current = value; setReport(value); setNow(Date.now());
      if (previous && previous.observationFingerprint !== value.observationFingerprint) setPlan(null);
      const scopeKey = value.historyScopeKey;
      if (historyRef.current.scopeKey !== scopeKey) historyRef.current = { samples: [], scopeKey, afterSequence: 0, truncated: false };
      const publishHistory = () => {
        const current = historyRef.current;
        const keep = monitorRef.current?.historyMaxSamples || DEFAULT_HISTORY_LIMIT;
        current.samples = boundHistory([...current.samples, value.sample], keep);
        setHistory({ samples: current.samples, scopeKey: current.scopeKey, truncated: current.truncated });
      };
      publishHistory();
      if (scopeKey) {
        let bytes = 0;
        try {
          for (let page = 0; page < HISTORY_PAGE_BUDGET && bytes < HISTORY_BYTE_BUDGET; page++) {
            const afterSequence = historyRef.current.afterSequence;
            const result = await call('history', { historyScopeKey: scopeKey, afterSequence, limit: HISTORY_PAGE_LIMIT });
            if (!live()) return;
            if (result.scopeKey !== scopeKey) { setError('history', { code: 'E_HISTORY_SCOPE', message: 'History belongs to a different host scope.' }); return; }
            bytes += new TextEncoder().encode(JSON.stringify(result)).byteLength;
            const rows = (Array.isArray(result.samples) ? result.samples : []).filter(row => row && Number.isSafeInteger(row.sequence) && row.sequence > afterSequence);
            const nextSequence = rows.reduce((latest, row) => Math.max(latest, row.sequence), afterSequence);
            historyRef.current.samples = [...historyRef.current.samples, ...rows];
            historyRef.current.afterSequence = nextSequence;
            historyRef.current.truncated = result.truncated === true;
            publishHistory();
            if (!result.truncated || nextSequence <= afterSequence) break;
          }
          setError('history', null);
        } catch (error) { if (live()) setError('history', error); }
      }
    }), [call, setError, work]);
    const refreshCrashes = useCallback(() => work('crashes', async live => {
      const result = await call('crashes', { limit: 10 });
      if (live()) setCrashes({ reports: Array.isArray(result.reports) ? result.reports.slice(0, 10) : [], coverage: result.coverage });
    }), [call, work]);
    const readOperation = useCallback(operationId => work('status', async live => {
      if (inFlight.current.has('prepareRestart')) return;
      const result = await call('status', { operationId });
      if (live()) { adoptOperation(result); unknownApply.current = false; setNotice('statusLoaded'); }
    }), [adoptOperation, call, work]);
    useEffect(() => {
      mounted.current = true;
      generation.current += 1;
      const token = generation.current;
      inFlight.current.clear(); restartRequestsRef.current.clear(); setRestartRequests({});
      setBusy({});
      const live = () => mounted.current && token === generation.current;
      reportRef.current = null; historyRef.current = { samples: [], scopeKey: null, afterSequence: 0, truncated: false }; monitorRef.current = null; operationRef.current = null; submittedRef.current = null; unknownApply.current = false;
      setReport(null); setHistory({ samples: [], scopeKey: null, truncated: false }); setCrashes(null); setMonitorSaved(null); setMonitorEdit(null); setDraft(null); setPlan(null); setSubmitted(null); setOperation(null); setDiagnostic(null); setErrors({}); setNotice(null);
      void refreshTelemetry(); void refreshCrashes();
      void work('monitorRead', async () => {
        const result = await call('getMonitoringConfig');
        if (live()) { monitorRef.current = result; setMonitorSaved(result); setMonitorEdit(monitorFields(result)); }
      });
      void work('draftRead', async () => { const result = await call('getDraft'); if (live()) adoptDraft(result); });
      setTarget(normalizeTarget(null)); setOldSpaceChoice('preserve');
      const existing = readStoredOperation();
      if (existing) void readOperation(existing);
      return () => { mounted.current = false; generation.current += 1; };
    }, [service, call, refreshTelemetry, refreshCrashes, work, adoptDraft, readOperation]);
    useEffect(() => {
      let timer;
      let disposed = false;
      const interval = clamp(monitorSaved?.sampleIntervalMs || 10000, 5000, 60000);
      const tick = async () => {
        if (disposed) return;
        setNow(Date.now());
        const visible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
        if (visible && monitorRef.current?.enabled !== false) await refreshTelemetry();
        const active = operationRef.current;
        if (visible && active && !terminalStates.has(normalizedState(active.state))) await readOperation(active.operationId);
        if (!disposed) timer = setTimeout(tick, interval);
      };
      timer = setTimeout(tick, interval);
      return () => { disposed = true; clearTimeout(timer); };
    }, [monitorSaved?.sampleIntervalMs, monitorSaved?.enabled, refreshTelemetry, readOperation]);
    const draftDirty = !!draft && !same(target, draft.target);
    const monitorDirty = !!monitorSaved && !!monitorEdit && !same(monitorEdit, monitorFields(monitorSaved));
    useEffect(() => {
      if ((!draftDirty && !monitorDirty) || typeof window === 'undefined') return;
      const guard = event => { event.preventDefault(); event.returnValue = ''; };
      window.addEventListener('beforeunload', guard);
      return () => window.removeEventListener('beforeunload', guard);
    }, [draftDirty, monitorDirty]);
    useEffect(() => {
      if (!plan) return;
      const expires = epoch(plan.expiresAt);
      if (expires === null) return;
      const delay = expires - Date.now();
      if (delay <= 0) { setNow(Date.now()); return; }
      const timer = setTimeout(() => setNow(Date.now()), Math.min(delay + 20, 2147483647));
      return () => clearTimeout(timer);
    }, [plan]);
    const caps = report?.capabilities || {};
    const runtimes = Array.isArray(caps.runtimes) ? caps.runtimes : [];
    const currentTarget = normalizeTarget(target);
    const draftError = validateDraftTarget(currentTarget);
    const targetError = validateTarget(currentTarget, runtimes) || (currentTarget.oldSpace.mode === 'runtime-default' && caps.supportsRuntimeDefault === false ? 'runtimeDefaultUnsupported' : null);
    const monitorError = monitorEdit && !validateMonitoring(monitorEdit);
    const operationActive = !!operation && !terminalStates.has(normalizedState(operation.state));
    const launchBusy = !!busy.draft || !!busy.plan || !!busy.apply || operationActive || unknownApply.current;
    const canEdit = !!draft && !busy.draftRead && !launchBusy;
    const expiresAt = plan ? epoch(plan.expiresAt) : null;
    const planExpired = !!plan && (expiresAt === null || expiresAt <= now);
    const planReady = plan?.executionReadiness === 'ready';
    const configureNextLaunch = caps.canConfigureNextLaunch === true && caps.canRestartSafely === false;
    const canSelectRuntime = caps.canSwitchRuntime === true || configureNextLaunch && caps.canSelectRuntimeNextLaunch === true;
    const nativeActionLabel = configureNextLaunch ? t.nativeSave : t.nativeConfirm;
    const canPreview = !!draft && !busy.draftRead && !draftDirty && !targetError && (currentTarget.runtime.mode !== 'select' || canSelectRuntime) && !!report?.observationFingerprint && caps.canPlan === true && !launchBusy;
    const canApply = !!plan && !planExpired && planReady && plan.sourceFingerprint === report?.observationFingerprint && !targetError && !draftDirty && caps.canPlan === true && caps.canApplyLaunchConfig === true && (configureNextLaunch || caps.canRestartSafely === true) && (plan.target?.runtime?.mode !== 'select' || canSelectRuntime) && !launchBusy && !submitted;
    const changeTarget = next => { setTarget(next); setPlan(null); submittedRef.current = null; setSubmitted(null); setNotice(null); };
    const reloadDraft = () => work('draftRead', async live => {
      const result = await call('getDraft');
      if (live()) { adoptDraft(result); setPlan(null); setError('draft', null); }
    });
    const reloadMonitoring = () => work('monitorRead', async live => {
      const result = await call('getMonitoringConfig');
      if (live()) { monitorRef.current = result; setMonitorSaved(result); setMonitorEdit(monitorFields(result)); setError('monitor', null); }
    });
    const saveDraft = () => work('draft', async live => {
      if (!canEdit || draftError || !draftDirty) return;
      const result = await call('saveDraft', { target: currentTarget, expectedRevision: draft.revision });
      if (live()) { adoptDraft({ ...result, target: result.target || currentTarget }); setPlan(null); setNotice('draftSaved'); }
    });
    const previewPlan = () => work('plan', async live => {
      if (!canPreview) return;
      setPlan(null); submittedRef.current = null; setSubmitted(null);
      const result = await call('plan', { draftRevision: draft.revision, observationFingerprint: report.observationFingerprint });
      if (!live()) return;
      if (!result.planId || !result.planDigest || !result.target || !result.effects || epoch(result.expiresAt) === null) throw { code: 'E_PLAN_INVALID', message: t.invalidPlan };
      if (reportRef.current?.observationFingerprint !== report.observationFingerprint) throw { code: 'E_PLAN_STALE', message: t.noFingerprint };
      if (!same(normalizeTarget(result.target), draft.target) || typeof result.effects.restartRequired !== 'boolean') throw { code: 'E_PLAN_INVALID', message: t.invalidPlan };
      setPlan({ ...result, sourceFingerprint: report.observationFingerprint }); setNow(Date.now()); setNotice('planCreated');
    });
    const applyPlan = () => {
      if (!canApply || submittedRef.current || epoch(plan.expiresAt) <= Date.now()) { setNow(Date.now()); return; }
      const request = { planId: plan.planId, planDigest: plan.planDigest, requestId: requestKey() };
      submittedRef.current = request; setSubmitted(request); unknownApply.current = true;
      return work('apply', async live => {
        const result = await call('apply', request);
        if (live()) { adoptOperation(result); unknownApply.current = false; setNotice(null); }
      });
    };
    const prepareNormalRestart = () => {
      const current = operationRef.current;
      if (!current || normalizedState(current.state) !== 'awaiting_normal_quit' || reportRef.current?.capabilities?.canPrepareNormalRestart !== true || !Number.isSafeInteger(current.stateRevision) || restartRequestsRef.current.has(current.operationId) || inFlight.current.has('status') || inFlight.current.has('cancel') || inFlight.current.has('apply')) return;
      const payload = { operationId: current.operationId, expectedStateRevision: current.stateRevision, requestId: requestKey() };
      restartRequestsRef.current.set(current.operationId, payload);
      setRestartRequests(previous => ({ ...previous, [current.operationId]: payload }));
      return work('prepareRestart', async live => {
        const result = await call('prepareRestart', payload);
        if (live()) { adoptOperation(result); setNotice(null); }
      });
    };
    const saveMonitoring = () => work('monitor', async live => {
      if (!monitorDirty || monitorError) return;
      const result = await call('updateMonitoringConfig', { config: monitorFields(monitorEdit), expectedRevision: monitorSaved.revision });
      if (live()) { monitorRef.current = result; setMonitorSaved(result); setMonitorEdit(monitorFields(result)); setNotice('monitorSaved'); }
    });
    const cancelOperation = () => work('cancel', async live => {
      if (!canCancelOperation(operation)) return;
      const payload = { operationId: operation.operationId };
      if (Number.isSafeInteger(operation.stateRevision)) payload.expectedStateRevision = operation.stateRevision;
      const result = await call('cancel', payload);
      if (live()) { adoptOperation(result); setNotice('cancelled'); }
    });
    const previewExport = () => work('export', async live => {
      const result = await call('exportPreview');
      if (typeof result.text !== 'string' || !result.text.trim() || result.text.length > 1048576) throw { code: 'E_EXPORT_INVALID', message: t.exportInvalid };
      if (live()) { setDiagnostic({ text: result.text, filename: text(result.filename || 'dsh-runtime-diagnostics.txt').split(/[\\/]/).pop().replace(/[<>:"|?*\x00-\x1f]/g, '_') || 'dsh-runtime-diagnostics.txt' }); setNotice('exportReady'); }
    });
    const downloadExport = () => work('download', async () => {
      if (!diagnostic || typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') throw { code: 'E_DOWNLOAD_UNAVAILABLE', message: t.exportInvalid };
      const url = URL.createObjectURL(new Blob([diagnostic.text], { type: 'text/plain;charset=utf-8' }));
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = diagnostic.filename; anchor.rel = 'noopener'; anchor.style.display = 'none';
      try { document.body.appendChild(anchor); anchor.click(); } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
    });
    const sample = report?.sample;
    const used = validMetric(sample, 'heapUsedBytes');
    const heapTotal = validMetric(sample, 'heapTotalBytes');
    const limit = validMetric(sample, 'heapSizeLimitBytes');
    const percent = used !== null && limit > 0 ? used / limit * 100 : null;
    const freshness = epoch(sample?.sampledAt);
    const stale = !!sample && (['stale', 'invalid'].includes(validityName(sample)) || freshness === null || now - freshness > Math.max(30000, (monitorSaved?.sampleIntervalMs || 10000) * 3));
    const pressureLevel = report?.pressure?.level;
    const pressure = stale || percent === null || !['normal', 'warning', 'critical'].includes(pressureLevel) ? 'unknown' : pressureLevel;
    const pressureText = ({ normal: t.pressureNormal, warning: t.pressureWarning, critical: t.pressureCritical, unknown: t.pressureUnknown })[pressure];
    const available = validMetric(sample, 'systemAvailableBytes');
    const systemTotal = validMetric(sample, 'systemTotalBytes');
    const chart = sparklineData(history.samples);
    const cid = name => id.current + '-' + name;
    const button = (label, action, disabled = false, primary = false, extra = {}) => h('button', { type: 'button', className: 'oom-button' + (primary ? ' oom-primary' : ''), disabled, onClick: action, ...extra }, label);
    const info = (label, value, key = label) => h('div', { className: 'oom-fact', key }, h('dt', null, label), h('dd', null, value == null || value === '' ? '—' : value));
    const metric = (label, value) => h('div', { className: 'oom-metric', key: label }, h('span', null, label), h('strong', null, formatBytes(value, locale)));
    const errorBox = area => errors[area] ? h('p', { className: 'oom-error', role: 'alert', key: area }, h('strong', null, errors[area].code), ' · ', errors[area].message) : null;
    const section = (name, title, body, action) => h('section', { className: 'oom-section', 'aria-labelledby': cid(name), key: name }, h('div', { className: 'oom-section-heading' }, h('h3', { id: cid(name) }, title), action), body);
    const field = (label, name, control, help) => h('div', { className: 'oom-field', key: name }, h('label', { htmlFor: cid(name) }, label), control, help ? h('p', { id: cid(name + '-help'), className: 'oom-help' }, help) : null);
    const host = report?.host || {};
    const capabilityRows = [['canPlan', t.canPlan], ['canApplyLaunchConfig', t.canApply], ['canSwitchRuntime', t.canSwitch], ['canRestartSafely', t.canRestart], ['canConfigureNextLaunch', t.canConfigureNextLaunch], ['canSelectRuntimeNextLaunch', t.canSelectRuntimeNextLaunch], ['canPrepareNormalRestart', t.canPrepareNormalRestart]];
    const reasonItems = (Array.isArray(caps.reasons) ? caps.reasons : []).slice(0, 20);
    const launchDisabledReason = !caps.canPlan ? t.noAdapter : !report?.observationFingerprint ? t.noFingerprint : draftDirty ? t.saveFirst : '';
    const oldChoice = event => {
      const choice = event.target.value;
      if (choice === 'runtime-default' && caps.supportsRuntimeDefault === false) return;
      setOldSpaceChoice(choice);
      changeTarget({ ...target, oldSpace: choice === 'custom' ? { mode: 'explicit', limitMiB: Number(customLimit) } : presets.includes(Number(choice)) ? { mode: 'explicit', limitMiB: Number(choice) } : { mode: choice } });
    };
    const operationState = normalizedState(operation?.state);
    const currentOperationLabel = operationLabel(operation?.state, locale, t);
    const opSucceeded = ['committed', 'succeeded', 'completed'].includes(operationState);
    const awaitingNormalQuit = ['awaiting_normal_quit', 'awaiting-normal-quit'].includes(operationState);
    const restartPrepared = operationState === 'helper_prepared_waiting_normal_quit';
    const showPrepareRestart = awaitingNormalQuit && caps.canPrepareNormalRestart === true;
    const restartRequest = operation && restartRequests[operation.operationId];
    return h('div', { className: 'dsh-oom-panel', lang: locale === 'zh' ? 'zh-CN' : 'en', 'data-testid': 'runtime-memory-panel' },
      h('style', null, panelCss),
      h('header', { className: 'oom-header' }, h('div', null, h('h2', null, t.title), h('p', { className: 'oom-muted' }, t.subtitle)), h('div', { className: 'oom-header-actions' }, h('div', { className: 'oom-locale', role: 'group', 'aria-label': t.language }, button('中文', () => setLocale('zh'), false, false, { 'aria-pressed': locale === 'zh', lang: 'zh-CN' }), button('EN', () => setLocale('en'), false, false, { 'aria-pressed': locale === 'en', lang: 'en' })), button(busy.readings ? t.refreshing : t.refresh, () => refreshTelemetry(true), !!busy.readings), button(t.export, previewExport, !!busy.export))),
      h('div', { className: 'oom-announcement', role: 'status', 'aria-live': 'polite', 'aria-atomic': true }, notice ? t[notice] : !report && busy.readings ? t.loading : ''),
      errorBox('readings'),
      section('overview', t.overview, h('div', null,
        h('div', { className: 'oom-host-banner' }, h('strong', null, engineName(host.engine, t)), h('span', { className: 'oom-muted' }, t.hostScope)),
        h('dl', { className: 'oom-facts' }, info(t.node, host.nodeVersion), info(t.v8, host.v8Version), info(t.electron, host.electronVersion), info(t.pid, host.pid), info(t.started, dateLabel(host.processStartTime, locale)), info(t.uptime, uptimeLabel(host.uptimeSeconds)), info(t.thread, host.isMainThread === true ? t.main + ' · ' + text(host.threadId ?? 0) : host.isMainThread === false ? t.worker + ' · ' + text(host.threadId ?? '—') : t.unknown), info(t.executable, host.executableLabel)),
        h('details', { className: 'oom-details' }, h('summary', null, t.flags), h('dl', { className: 'oom-facts' }, ...['pointerCompression', 'sharedCage', 'v8Sandbox'].map(key => info(t[key], typeof report?.buildFlags?.[key] === 'boolean' ? report.buildFlags[key] ? t.yes : t.no : t.unknown, key))))
      )),
      section('memory', t.heap, h('div', null,
        h('div', { className: 'oom-heap-top' }, h('div', { className: 'oom-heap-reading' }, h('span', null, t.used), h('strong', null, formatBytes(used, locale)), h('span', null, '/ ', formatBytes(limit, locale))), h('span', { className: 'oom-badge oom-' + pressure }, percent !== null && !stale ? percent.toFixed(1) + '% · ' + pressureText : pressureText)),
        h('div', { className: 'oom-rail', role: 'meter', 'aria-label': t.heap, 'aria-valuemin': 0, 'aria-valuemax': 100, ...(percent !== null && !stale ? { 'aria-valuenow': clamp(percent, 0, 100) } : {}), 'aria-valuetext': formatBytes(used, locale) + ' / ' + formatBytes(limit, locale) }, h('div', { className: 'oom-rail-allocated', style: { width: (heapTotal !== null && limit > 0 ? clamp(heapTotal / limit * 100, 0, 100) : 0) + '%' } }), h('div', { className: 'oom-rail-used oom-' + pressure, style: { width: (percent === null ? 0 : clamp(percent, 0, 100)) + '%' } })),
        h('dl', { className: 'oom-heap-details' }, info(t.allocated, formatBytes(heapTotal, locale)), info(t.limit, formatBytes(limit, locale)), info(t.headroom, formatBytes(used !== null && limit > 0 ? Math.max(0, limit - used) : null, locale))),
        h('p', { className: 'oom-help' }, t.heapNote),
        h('div', { className: 'oom-memory-grid' }, h('div', { className: 'oom-memory-group' }, h('h4', null, t.native), metric(t.rss, validMetric(sample, 'rssBytes')), metric(t.external, validMetric(sample, 'externalBytes')), metric(t.buffers, validMetric(sample, 'arrayBuffersBytes')), h('p', { className: 'oom-help' }, t.nativeMemoryNote)), h('div', { className: 'oom-memory-group' }, h('h4', null, t.system), metric(t.available, available), metric(t.total, systemTotal), h('p', { className: 'oom-help' }, t.systemNote))),
        h('div', { className: 'oom-sample-meta' }, h('span', null, t.sampled, ': ', dateLabel(sample?.sampledAt, locale)), h('span', null, t.validity, ': ', stale ? t.stale : t[validityName(sample)] || t.unknown), h('span', null, t.sequence, ': ', text(sample?.sequence ?? '—')))
      )),
      section('warnings', t.warnings, h('div', null, h('p', { className: 'oom-signal oom-' + pressure }, pressureText), h('ul', { className: 'oom-notes' }, h('li', null, t.thresholdNote), stale ? h('li', null, t.staleNote) : null, sample && [used, limit, available, systemTotal, validMetric(sample, 'rssBytes')].some(value => value === null) ? h('li', null, t.incompleteNote) : null, !stale && report?.pressure?.systemPressure === true ? h('li', null, t.systemLow) : null, report?.launch?.verification === 'mismatch' ? h('li', null, t.mismatchNote) : null, report?.buildFlags?.pointerCompression === true || report?.buildFlags?.sharedCage === true ? h('li', null, t.cageNote) : null))),
      section('history', t.history, h('div', null,
        h('p', { className: 'oom-help' }, t.historyNote), errorBox('history'),
        chart.points > 0 ? h('figure', { className: 'oom-chart' }, h('svg', { viewBox: '0 0 600 112', preserveAspectRatio: 'none', role: 'img', 'aria-label': t.history + ' · ' + chart.points + ' ' + t.chartBound }, h('title', null, t.history + ' · ' + t.used), ...[12, 56, 100].map(y => h('line', { key: y, x1: 0, x2: 600, y1: y, y2: y, className: 'oom-chart-grid' })), ...chart.paths.map((d, index) => h('path', { key: index, d, fill: 'none', className: 'oom-chart-line', vectorEffect: 'non-scaling-stroke' }))), h('figcaption', null, h('span', null, dateLabel(chart.start, locale, true)), h('span', null, t.used + ' / ' + formatBytes(chart.ceiling, locale)), h('span', null, dateLabel(chart.end, locale, true)))) : h('p', { className: 'oom-empty' }, t.noHistory),
        h('p', { className: 'oom-help' }, history.samples.length, ' ', t.historyBound, ' · ', chart.points, ' ', t.chartBound, history.truncated ? ' · ' + t.truncated : ''),
        h('details', { className: 'oom-details' }, h('summary', null, t.scope), h('code', { className: 'oom-wrap' }, history.scopeKey || '—')),
        button(samplesOpen ? t.hideHistory : t.showHistory, () => setSamplesOpen(!samplesOpen), history.samples.length === 0, false, { 'aria-expanded': samplesOpen, 'aria-controls': cid('sample-table') }),
        samplesOpen ? h('div', { className: 'oom-table-scroll', id: cid('sample-table') }, h('table', null, h('caption', { className: 'oom-sr-only' }, t.recentSamples), h('thead', null, h('tr', null, ...[t.time, t.used, t.limit, 'RSS', t.validity].map(label => h('th', { scope: 'col', key: label }, label)))), h('tbody', null, ...history.samples.slice(-12).reverse().map(item => h('tr', { key: sampleKey(item) }, h('td', null, dateLabel(item.sampledAt, locale, true)), h('td', null, formatBytes(validMetric(item, 'heapUsedBytes'), locale)), h('td', null, formatBytes(validMetric(item, 'heapSizeLimitBytes'), locale)), h('td', null, formatBytes(validMetric(item, 'rssBytes'), locale)), h('td', null, t[validityName(item)] || t.unknown)))))) : null
      )),
      section('next', t.next, h('div', null,
        h('p', { className: 'oom-help' }, configureNextLaunch ? t.nextLaunchNote : t.nextNote), errorBox('draftRead'), errorBox('draft'), errorBox('plan'),
        h('div', { className: 'oom-form-grid' },
          field(t.runtime, 'runtime-mode', h('select', { id: cid('runtime-mode'), value: target.runtime.mode, disabled: !canEdit, onChange: event => changeTarget({ ...target, runtime: event.target.value === 'select' ? { mode: 'select', runtimeId: runtimes[0]?.id || '' } : { mode: 'preserve' } }) }, h('option', { value: 'preserve' }, t.preserveRuntime), h('option', { value: 'select', disabled: !canSelectRuntime || runtimes.length === 0 }, t.chooseRuntime))),
          target.runtime.mode === 'select' ? field(t.runtimeId, 'runtime-id', h('select', { id: cid('runtime-id'), value: target.runtime.runtimeId, disabled: !canEdit || !canSelectRuntime, onChange: event => changeTarget({ ...target, runtime: { mode: 'select', runtimeId: event.target.value } }) }, !runtimes.some(item => item.id === target.runtime.runtimeId) ? h('option', { value: target.runtime.runtimeId || '', disabled: true }, t.unavailable) : null, ...runtimes.map(item => h('option', { key: item.id, value: item.id }, item.label + (item.engine ? ' · ' + item.engine : ''))))) : null,
          field(t.oldSpace, 'old-space', h('select', { id: cid('old-space'), value: oldSpaceChoice, disabled: !canEdit, onChange: oldChoice }, h('option', { value: 'preserve' }, t.preserve), h('option', { value: 'runtime-default', disabled: caps.supportsRuntimeDefault === false }, t.runtimeDefault), ...presets.map(value => h('option', { key: value, value: text(value) }, value / 1024 + ' GiB · ' + value + ' MiB')), h('option', { value: 'custom' }, t.custom))),
          oldSpaceChoice === 'custom' ? field(t.customMiB, 'custom-limit', h('input', { id: cid('custom-limit'), type: 'number', inputMode: 'numeric', min: 256, max: 32768, step: 256, value: customLimit, disabled: !canEdit, 'aria-describedby': cid('custom-limit-help'), 'aria-invalid': targetError === 'customError', onChange: event => { setCustomLimit(event.target.value); changeTarget({ ...target, oldSpace: { mode: 'explicit', limitMiB: event.target.value === '' ? null : Number(event.target.value) } }); } }), t.customHelp) : null),
        caps.supportsRuntimeDefault === false && targetError !== 'runtimeDefaultUnsupported' ? h('p', { className: 'oom-help' }, t.runtimeDefaultUnsupported) : null,
        targetError ? h('p', { className: 'oom-error', role: 'alert' }, t[targetError]) : null,
        targetError && !draftError ? h('p', { className: 'oom-help' }, t.draftOnlyNote) : null,
        h('div', { className: 'oom-comparison' }, h('dl', { className: 'oom-target-facts' }, info(draftDirty ? t.unsavedTarget : t.savedTarget, targetSummary(currentTarget, runtimes, t)), info(t.revision, draft?.revision)), h('dl', { className: 'oom-target-facts' }, info(t.requested, finite(report?.launch?.requestedOldSpaceMiB) ? report.launch.requestedOldSpaceMiB + ' MiB' : t.noRequest), info(t.observed, formatBytes(report?.launch?.observedHeapLimitBytes, locale)), info(t.verification, verificationName(report?.launch?.verification, t)))),
        h('p', { className: 'oom-help' }, t.savedNote),
        h('div', { className: 'oom-actions' }, button(t.saveDraft, saveDraft, !canEdit || !draftDirty || !!draftError || oldSpaceChoice === 'custom' && customLimit.trim() === ''), button(t.discard, () => { adoptDraft(draft); setPlan(null); }, !draftDirty || launchBusy), button(t.preview, previewPlan, !canPreview, false, { title: launchDisabledReason || undefined }), button(t.reloadDraft, reloadDraft, !!busy.draftRead || launchBusy)),
        launchDisabledReason ? h('p', { className: 'oom-help' }, launchDisabledReason) : null,
        h('details', { className: 'oom-details', open: caps.canPlan !== true }, h('summary', null, t.compatibility), h('dl', { className: 'oom-capabilities' }, ...capabilityRows.map(([key, label]) => info(label, caps[key] === true ? t.supported : t.unsupported, key))), reasonItems.length ? h('ul', { className: 'oom-notes' }, ...reasonItems.map((reason, index) => h('li', { key: index }, h('code', null, reason.code), ' · ', reason.detail))) : h('p', { className: 'oom-help' }, t.noReasons)),
        plan ? h('div', { className: 'oom-plan', 'aria-labelledby': cid('plan-title') }, h('h4', { id: cid('plan-title') }, t.planTitle), h('dl', { className: 'oom-facts' }, info(t.planTarget, targetSummary(normalizeTarget(plan.target), runtimes, t)), info(t.expires, dateLabel(plan.expiresAt, locale)), info(t.readiness, planExpired ? t.expired : planReady ? t.ready : plan.executionReadiness === 'needs-acquisition' ? t.needsAcquisition : t.blocked), info(t.affected, Array.isArray(plan.effects.affectedProcessRoles) ? plan.effects.affectedProcessRoles.join(', ') : t.unknown), info(t.restart, typeof plan.effects.restartRequired === 'boolean' ? plan.effects.restartRequired ? t.yes : t.no : t.unknown)), h('details', { className: 'oom-details', open: true }, h('summary', null, t.configDiff), h('pre', null, printable(plan.effects.launchConfigDiff) || t.noDiff)), Array.isArray(plan.warnings) && plan.warnings.length ? h('div', null, h('h4', null, t.planWarnings), h('ul', { className: 'oom-notes' }, ...plan.warnings.slice(0, 20).map((warning, index) => h('li', { key: index }, typeof warning === 'string' ? warning : h(React.Fragment, null, h('code', null, warning.code), ' · ', warning.detail || warning.message))))) : null, h('p', { className: 'oom-help' }, configureNextLaunch ? t.nativeSaveNote : t.nativeNote), button(busy.apply ? t.busy : nativeActionLabel, applyPlan, !canApply, true), submitted ? h('p', { className: 'oom-help' }, t.applyOnce) : null) : null
      )),
      section('monitor', t.monitor, h('div', null,
        h('p', { className: 'oom-help' }, t.monitorNote), errorBox('monitorRead'), errorBox('monitor'),
        monitorEdit ? h('div', null, h('label', { className: 'oom-checkbox', htmlFor: cid('monitor-enabled') }, h('input', { id: cid('monitor-enabled'), type: 'checkbox', checked: monitorEdit.enabled === true, disabled: !!busy.monitor, onChange: event => setMonitorEdit({ ...monitorEdit, enabled: event.target.checked }) }), t.enabled), h('div', { className: 'oom-form-grid oom-monitor-grid' }, ...[['sampleIntervalMs', 'interval', 5, 60, 1, 1000], ['historyMaxSamples', 'retained', 60, 1440, 1, 1], ['warningPercent', 'warning', 50, 94, 1, 1], ['criticalPercent', 'critical', 51, 95, 1, 1]].map(([key, label, min, max, step, multiplier]) => field(t[label], key, h('input', { id: cid(key), type: 'number', min, max, step, value: monitorEdit[key] == null ? '' : monitorEdit[key] / multiplier, disabled: !!busy.monitor, 'aria-invalid': !!monitorError, 'aria-describedby': monitorError ? cid('monitor-error') : undefined, onChange: event => setMonitorEdit({ ...monitorEdit, [key]: event.target.value === '' ? null : Number(event.target.value) * multiplier }) })))), monitorError ? h('p', { className: 'oom-error', id: cid('monitor-error'), role: 'alert' }, t.monitorError) : null, h('div', { className: 'oom-actions' }, button(t.saveMonitor, saveMonitoring, !!busy.monitor || !monitorDirty || !!monitorError), button(t.discard, () => setMonitorEdit(monitorFields(monitorSaved)), !monitorDirty || !!busy.monitor)), h('p', { className: 'oom-help' }, t.persisted, ' · ', t.revision, ' ', text(monitorSaved?.revision), ' · ', text((monitorSaved?.sampleIntervalMs || 10000) / 1000), ' s · ', text(monitorSaved?.historyMaxSamples), ' ', t.historyBound)) : h('p', { className: 'oom-empty' }, t.unavailable),
        h('p', { className: 'oom-help' }, monitorSaved?.enabled === false ? t.monitoringOff : t.defaultPolling),
        button(t.reloadMonitor, reloadMonitoring, !!busy.monitorRead || !!busy.monitor)
      )),
      section('crashes', t.crashes, h('div', null,
        h('p', { className: 'oom-help' }, t.crashNote), errorBox('crashes'),
        crashes && crashes.reports.length === 0 ? h('p', { className: 'oom-empty' }, t.noCrashes) : null,
        ...((crashes?.reports || []).map((item, index) => h('article', { className: 'oom-crash', key: item.id || index }, h('div', { className: 'oom-crash-heading' }, h('strong', null, ({ 'heap-oom': t.heapOom, 'stack-overflow': t.stackOverflow, 'renderer-crash': t.rendererCrash, 'abnormal-exit': t.abnormalExit })[item.kind] || t.unknownCrash), h('time', { dateTime: epoch(item.time) !== null ? new Date(epoch(item.time)).toISOString() : undefined }, dateLabel(item.time, locale))), h('p', { className: 'oom-help' }, t.exitCode, ': ', text(item.exitCode ?? '—')), item.kind === 'stack-overflow' ? h('p', { className: 'oom-help' }, t.stackNote) : null, h('details', { className: 'oom-details' }, h('summary', null, t.evidence), h('pre', null, (Array.isArray(item.evidence) ? item.evidence : []).slice(0, 12).map(line => text(line.line) + ': ' + text(line.text).slice(0, 1500)).join('\n') || t.unavailable))))),
        crashes?.coverage ? h('details', { className: 'oom-details' }, h('summary', null, t.coverage), h('pre', null, printable(crashes.coverage))) : null
      ), button(busy.crashes ? t.busy : t.refreshCrashes, refreshCrashes, !!busy.crashes)),
      section('operation', t.operation, h('div', null,
        errorBox('apply'), errorBox('status'), errorBox('cancel'), errorBox('prepareRestart'),
        submitted && !operation ? h('div', { className: 'oom-signal oom-warning' }, h('p', null, t.requestUnknown), h('p', null, t.requestId, ': ', h('code', { className: 'oom-wrap' }, submitted.requestId))) : null,
        h('div', { className: 'oom-status-form' }, field(t.operationId, 'operation-id', h('input', { id: cid('operation-id'), type: 'text', value: operationInput, maxLength: 180, autoComplete: 'off', spellCheck: false, onChange: event => setOperationInput(event.target.value) })), button(t.lookup, () => readOperation(operationInput.trim()), !operationInput.trim() || !!busy.status || !!busy.prepareRestart)),
        operation ? h('div', null, h('dl', { className: 'oom-facts' }, info(t.operationId, h('code', { className: 'oom-wrap' }, operation.operationId)), info(t.state, currentOperationLabel), info(t.effects, typeof operation.effectState === 'string' ? operation.effectState : printable(operation.effectState) || t.unknown), info(t.verification, typeof operation.verification === 'string' ? verificationName(operation.verification, t) : printable(operation.verification) || t.unverified)), opSucceeded ? h('p', { className: 'oom-help' }, t.operationSucceeded) : terminalStates.has(operationState) ? h('p', { className: 'oom-help' }, t.operationFailed) : null, operation.error ? h('p', { className: 'oom-error' }, printable(operation.error, 3000)) : null, h('div', { className: 'oom-actions' }, button(t.cancel, cancelOperation, !canCancelOperation(operation) || !!busy.cancel || !!busy.status, false, { title: canCancelOperation(operation) ? undefined : t.cancelUnavailable }))) : h('p', { className: 'oom-empty' }, t.noOperation),
        awaitingNormalQuit ? h('div', { className: 'oom-signal oom-warning', role: 'status' }, h('p', null, t.awaitingNormalQuit), operation?.target ? h('dl', { className: 'oom-target-facts' }, info(t.persistedLaunchTarget, targetSummary(normalizeTarget(operation.target), runtimes, t))) : null, h('p', { className: 'oom-help' }, t.currentHostUnchanged)) : null,
        showPrepareRestart ? h('div', null, h('p', { className: 'oom-help' }, t.prepareRestartNote), button(busy.prepareRestart ? t.busy : t.prepareRestart, prepareNormalRestart, !!restartRequest || !!busy.prepareRestart || !!busy.status || !!busy.cancel || !Number.isSafeInteger(operation.stateRevision))) : null,
        restartPrepared ? h('p', { className: 'oom-signal oom-warning', role: 'status' }, t.restartPrepared) : null,
        restartRequest ? h('p', { className: 'oom-help' }, t.prepareRestartSubmitted, ' ', t.requestId, ': ', h('code', { className: 'oom-wrap' }, restartRequest.requestId)) : null,
        operation?.recoveryAction ? h('p', { className: 'oom-help' }, t.recovery, ': ', operation.recoveryAction) : null,
        Array.isArray(operation?.history) && operation.history.length ? h('details', { className: 'oom-details' }, h('summary', null, t.operationHistory), h('ol', { className: 'oom-notes' }, ...operation.history.slice(-20).map((step, index) => h('li', { key: step.stateRevision ?? index }, dateLabel(step.at, locale), ' · ', operationLabel(step.state, locale, t))))) : null,
        h('p', { className: 'oom-help' }, t.reconnectNote), h('p', { className: 'oom-help' }, t.cancelNote)
      )),
      diagnostic ? section('diagnostic', t.diagnosticTitle, h('div', null, h('p', { className: 'oom-help' }, t.diagnosticNote), h('pre', { className: 'oom-export-text', tabIndex: 0 }, diagnostic.text), errorBox('download'), h('div', { className: 'oom-actions' }, button(t.download, downloadExport, !!busy.download), button(t.close, () => setDiagnostic(null))))) : null,
      errorBox('export')
    );
  }
  Panel.displayName = 'RuntimeMemoryPanel';
  return Panel;
}

// Native settings tokens and density; every selector stays inside this panel.
const panelCss = String.raw`
/* Consume the DSH settings design system. Never choose a theme inside a plugin. */
.dsh-oom-panel {
  --oom-text: var(--dsw-alias-label-primary, CanvasText);
  --oom-secondary: var(--dsw-alias-label-secondary, GrayText);
  --oom-muted: var(--dsw-alias-label-tertiary, GrayText);
  --oom-line: var(--dsw-alias-border-l2, ButtonBorder);
  --oom-control: var(--dsw-alias-border-l4, ButtonBorder);
  --oom-group: var(--dsw-alias-bg-module-platform, Canvas);
  --oom-field: var(--dsw-alias-bg-layer-3, Field);
  --oom-hover: var(--dsw-alias-interactive-bg-hover, ButtonFace);
  --oom-accent: var(--dsw-alias-state-business-primary, Highlight);
  --oom-primary: var(--dsw-alias-button-primary-fill, ButtonText);
  --oom-primary-hover: var(--dsw-alias-button-primary-hover, ButtonText);
  --oom-on-primary: var(--dsw-alias-label-primary-foreground, Canvas);
  --oom-warning: var(--dsw-alias-state-warn-primary, CanvasText);
  --oom-danger: var(--dsw-alias-state-error-primary, CanvasText);
  --oom-radius: var(--dsw-radius-md, 12px);
  container: dsh-oom-panel / inline-size;
  color: var(--oom-text);
  background: transparent;
  font-family: var(--dsw-font-family, inherit);
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: 1.5;
  width: 100%;
  min-width: 0;
  max-width: 760px;
  margin: 0;
  padding: 0;
  box-sizing: border-box;
  overflow-wrap: anywhere;
}
.dsh-oom-panel *, .dsh-oom-panel *::before, .dsh-oom-panel *::after { box-sizing: border-box; }
.dsh-oom-panel :is(h2,h3,h4,p,figure,dl) { margin: 0; }
.dsh-oom-panel h2 { font: inherit; font-size: calc(var(--dsh-content-font-size, 14px) + 4px); font-weight: 600; line-height: 1.45; color: var(--oom-text); }
.dsh-oom-panel h3 { font: inherit; font-size: var(--dsh-content-font-size, 14px); font-weight: 500; line-height: 1.45; color: var(--oom-text); }
.dsh-oom-panel h4 { font: inherit; font-size: var(--dsh-content-font-size-secondary, 13px); font-weight: 500; line-height: 20px; margin-bottom: 8px; }
.dsh-oom-panel :is(button,input,select,summary) { font: inherit; }
.dsh-oom-panel :is(button,input,select,summary,pre[tabindex]):focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--oom-accent));
  outline-offset: 2px;
}
html[data-input-modality="pointer"] .dsh-oom-panel :is(button,summary):focus-visible { outline-color: transparent; }
.dsh-oom-panel .oom-header { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 12px 16px; margin-bottom: 24px; }
.dsh-oom-panel .oom-header > div:first-child { min-width: 0; flex: 1 1 190px; }
.dsh-oom-panel .oom-header .oom-muted { margin-top: 4px; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 20px; color: var(--oom-muted); }
.dsh-oom-panel .oom-header-actions, .dsh-oom-panel .oom-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; }
.dsh-oom-panel .oom-actions { margin-top: 12px; }
.dsh-oom-panel .oom-locale { display: inline-flex; padding: 2px; gap: 2px; border: 0; border-radius: var(--oom-radius); background: var(--oom-group); }
.dsh-oom-panel .oom-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 32px; max-width: 100%; border: .5px solid var(--oom-control); border-radius: var(--oom-radius); padding: 5px 12px; background: var(--oom-field); color: var(--oom-text); font-size: var(--dsh-content-font-size-secondary, 13px); font-weight: 400; line-height: 20px; text-align: center; cursor: pointer; white-space: normal; touch-action: manipulation; transition: background-color var(--ds-transition-duration-fast, .1s), border-color var(--ds-transition-duration-fast, .1s); }
.dsh-oom-panel .oom-locale .oom-button { min-height: 28px; min-width: 32px; padding: 3px 8px; border: 0; border-radius: var(--dsw-radius-sm, 8px); background: transparent; color: var(--oom-muted); }
.dsh-oom-panel .oom-locale .oom-button[aria-pressed="true"] { background: var(--dsw-alias-bg-layer-3, Canvas); color: var(--oom-text); }
.dsh-oom-panel .oom-button.oom-primary { background: var(--oom-primary); color: var(--oom-on-primary); border-color: transparent; font-weight: 500; }
.dsh-oom-panel .oom-button:disabled { color: var(--oom-muted); cursor: default; opacity: .55; }
@media (hover: hover) {
  .dsh-oom-panel .oom-button:hover:enabled { background: var(--oom-hover); }
  .dsh-oom-panel .oom-button.oom-primary:hover:enabled { background: var(--oom-primary-hover); }
}
.dsh-oom-panel .oom-button:active:enabled { background: var(--dsw-alias-button-ghost-active-fill, var(--oom-hover)); }
.dsh-oom-panel .oom-button.oom-primary:active:enabled { background: var(--oom-primary-hover); color: var(--oom-on-primary); }
.dsh-oom-panel .oom-muted { color: var(--oom-muted); }
.dsh-oom-panel .oom-help { color: var(--oom-muted); font-size: 12px; line-height: 18px; margin-top: 6px; }
.dsh-oom-panel .oom-announcement { color: var(--oom-secondary); font-size: 12px; line-height: 18px; }
.dsh-oom-panel .oom-announcement:not(:empty) { margin: 0 0 16px; }
.dsh-oom-panel .oom-section { min-width: 0; margin: 0; border: 0; padding: 0; background: transparent; border-radius: 0; }
.dsh-oom-panel .oom-section + .oom-section { margin-top: 32px; }
.dsh-oom-panel .oom-section-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; margin-bottom: 12px; }
.dsh-oom-panel .oom-host-banner { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; margin-bottom: 10px; }
.dsh-oom-panel .oom-host-banner > strong { font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 20px; font-weight: 500; color: var(--oom-text); }
.dsh-oom-panel .oom-host-banner > span { font-size: 12px; }
.dsh-oom-panel .oom-facts { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 0 20px; padding: 0 16px; border-radius: var(--oom-radius); background: var(--oom-group); }
.dsh-oom-panel .oom-fact { min-width: 0; padding: 10px 0; }
.dsh-oom-panel .oom-facts > .oom-fact:nth-child(n+3) { border-top: .5px solid var(--oom-line); }
.dsh-oom-panel dt { color: var(--oom-muted); font-size: 12px; line-height: 18px; margin-bottom: 3px; }
.dsh-oom-panel dd { margin: 0; color: var(--oom-text); font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 20px; font-weight: 400; font-variant-numeric: tabular-nums; }
.dsh-oom-panel .oom-details { margin-top: 8px; min-width: 0; }
.dsh-oom-panel .oom-details summary { cursor: pointer; color: var(--oom-secondary); font-size: 12px; padding: 6px 0; min-height: 30px; }
.dsh-oom-panel .oom-details[open] summary { margin-bottom: 6px; }
.dsh-oom-panel .oom-heap-top { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; margin-bottom: 12px; }
.dsh-oom-panel .oom-heap-reading { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; font-variant-numeric: tabular-nums; }
.dsh-oom-panel .oom-heap-reading > span { color: var(--oom-muted); font-size: 12px; }
.dsh-oom-panel .oom-heap-reading > strong { font-size: 22px; font-weight: 500; line-height: 28px; letter-spacing: normal; }
.dsh-oom-panel .oom-badge { color: var(--oom-muted); background: transparent; font-size: 12px; line-height: 18px; padding: 0; font-weight: 400; }
.dsh-oom-panel .oom-badge.oom-normal { color: var(--oom-secondary); }
.dsh-oom-panel .oom-badge.oom-warning, .dsh-oom-panel .oom-signal.oom-warning { color: var(--oom-warning); }
.dsh-oom-panel .oom-badge.oom-critical, .dsh-oom-panel .oom-signal.oom-critical { color: var(--oom-danger); }
.dsh-oom-panel .oom-rail { position: relative; isolation: isolate; height: 6px; background: var(--oom-group); border: 0; border-radius: var(--dsw-radius-xs, 4px); overflow: hidden; }
.dsh-oom-panel .oom-rail > div { position: absolute; inset: 0 auto 0 0; max-width: 100%; border-radius: inherit; }
.dsh-oom-panel .oom-rail-allocated { background: color-mix(in srgb, var(--oom-accent) 22%, transparent); }
.dsh-oom-panel .oom-rail-used { background: var(--oom-accent); }
.dsh-oom-panel .oom-rail-used.oom-warning { background: var(--oom-warning); }
.dsh-oom-panel .oom-rail-used.oom-critical { background: var(--oom-danger); }
.dsh-oom-panel .oom-heap-details { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 12px; margin-top: 12px; }
.dsh-oom-panel .oom-memory-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 20px; margin-top: 16px; padding-top: 16px; border-top: .5px solid var(--oom-line); }
.dsh-oom-panel .oom-memory-group { min-width: 0; }
.dsh-oom-panel .oom-metric { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; margin-bottom: 6px; font-size: 12px; line-height: 18px; }
.dsh-oom-panel .oom-metric > span { color: var(--oom-secondary); }
.dsh-oom-panel .oom-metric > strong { color: var(--oom-text); font-size: var(--dsh-content-font-size-secondary, 13px); font-weight: 400; font-variant-numeric: tabular-nums; }
.dsh-oom-panel .oom-sample-meta { display: flex; flex-wrap: wrap; gap: 4px 16px; color: var(--oom-muted); font-size: 11px; line-height: 18px; margin-top: 12px; }
.dsh-oom-panel .oom-signal { color: var(--oom-secondary); background: var(--oom-group); border: 0; border-radius: var(--oom-radius); padding: 10px 12px; font-size: 12px; line-height: 18px; }
.dsh-oom-panel .oom-signal.oom-warning { background: color-mix(in srgb, var(--oom-warning) 8%, var(--oom-group)); }
.dsh-oom-panel .oom-signal.oom-critical { background: color-mix(in srgb, var(--oom-danger) 8%, var(--oom-group)); }
.dsh-oom-panel .oom-notes { margin: 8px 0 0; padding-inline-start: 18px; font-size: 12px; line-height: 18px; color: var(--oom-muted); }
.dsh-oom-panel .oom-notes li + li { margin-top: 4px; }
.dsh-oom-panel .oom-chart { margin: 12px 0 8px; }
.dsh-oom-panel .oom-chart svg { display: block; width: 100%; height: 96px; overflow: hidden; }
.dsh-oom-panel .oom-chart-line { stroke: var(--oom-accent); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.dsh-oom-panel .oom-chart-grid { stroke: var(--oom-line); stroke-width: .5; vector-effect: non-scaling-stroke; }
.dsh-oom-panel figcaption { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; color: var(--oom-muted); font-size: 11px; line-height: 18px; margin-top: 6px; font-variant-numeric: tabular-nums; }
.dsh-oom-panel .oom-table-scroll { overflow-x: auto; max-width: 100%; margin-top: 8px; }
.dsh-oom-panel table { border-collapse: collapse; width: 100%; text-align: start; font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
.dsh-oom-panel :is(th,td) { border-bottom: .5px solid var(--oom-line); padding: 6px 8px; white-space: nowrap; }
.dsh-oom-panel th { color: var(--oom-secondary); font-weight: 500; background: var(--oom-group); }
.dsh-oom-panel .oom-form-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px 16px; margin-top: 12px; }
.dsh-oom-panel .oom-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dsh-oom-panel .oom-field > label { color: var(--oom-text); font-size: var(--dsh-content-font-size-secondary, 13px); font-weight: 400; line-height: 20px; }
.dsh-oom-panel .oom-field :is(input,select) { width: 100%; min-width: 0; height: 34px; border: .5px solid var(--oom-control); border-radius: var(--oom-radius); color: var(--oom-text); background: var(--oom-field); padding: 0 12px; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 1.5; font-variant-numeric: tabular-nums; }
.dsh-oom-panel .oom-field :is(input,select):focus-visible { outline: none; border-color: var(--oom-accent); }
.dsh-oom-panel .oom-field :is(input,select):disabled { color: var(--oom-muted); cursor: default; }
.dsh-oom-panel [aria-invalid="true"] { border-color: var(--oom-danger); }
.dsh-oom-panel .oom-comparison { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 16px; margin-top: 16px; padding: 0 16px; border: 0; border-radius: var(--oom-radius); background: var(--oom-group); }
.dsh-oom-panel .oom-target-facts { display: grid; align-content: start; min-width: 0; }
.dsh-oom-panel .oom-target-facts > .oom-fact + .oom-fact { border-top: .5px solid var(--oom-line); }
.dsh-oom-panel .oom-capabilities { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 0 20px; }
.dsh-oom-panel .oom-capabilities .oom-fact { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; justify-content: space-between; padding: 6px 0; }
.dsh-oom-panel .oom-capabilities dt { margin: 0; }
.dsh-oom-panel .oom-capabilities dd { font-size: 12px; }
.dsh-oom-panel .oom-plan { margin-top: 16px; border: .5px solid var(--oom-line); border-radius: var(--oom-radius); padding: 16px; }
.dsh-oom-panel .oom-checkbox { display: flex; align-items: center; justify-content: space-between; flex-direction: row-reverse; gap: 16px; width: 100%; min-height: 48px; margin-top: 8px; font-size: var(--dsh-content-font-size-secondary, 13px); font-weight: 400; cursor: pointer; }
.dsh-oom-panel .oom-checkbox input { appearance: none; flex: 0 0 36px; position: relative; width: 36px; height: 20px; margin: 0; padding: 0; border: .5px solid var(--oom-control); border-radius: 999px; background: var(--dsw-alias-button-primary-dimmed, ButtonFace); cursor: inherit; transition: background-color var(--ds-transition-duration-fast, .1s); }
.dsh-oom-panel .oom-checkbox input::before { content: ""; display: block; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--dsw-alias-switch-thumb, Canvas); transition: transform var(--ds-transition-duration-fast, .1s); }
.dsh-oom-panel .oom-checkbox input:checked { background: var(--oom-primary); border-color: transparent; }
.dsh-oom-panel .oom-checkbox input:checked::before { transform: translateX(16px); background: var(--oom-on-primary); }
.dsh-oom-panel .oom-checkbox input:disabled { opacity: .55; cursor: default; }
.dsh-oom-panel .oom-monitor-grid { grid-template-columns: repeat(2,minmax(0,1fr)); padding: 12px 16px 16px; border-radius: var(--oom-radius); background: var(--oom-group); }
.dsh-oom-panel .oom-crash { padding: 12px 0; border-bottom: .5px solid var(--oom-line); }
.dsh-oom-panel .oom-crash-heading { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; font-size: var(--dsh-content-font-size-secondary, 13px); }
.dsh-oom-panel .oom-crash-heading strong { font-weight: 500; }
.dsh-oom-panel .oom-crash-heading time { color: var(--oom-muted); font-size: 12px; }
.dsh-oom-panel pre { max-width: 100%; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--oom-group); color: var(--oom-secondary); border: 0; border-radius: var(--oom-radius); padding: 12px; margin: 8px 0 0; font-family: var(--ds-font-family-code, monospace); font-size: var(--dsh-code-font-size, 11px); line-height: 1.65; }
.dsh-oom-panel code { font-family: var(--ds-font-family-code, monospace); font-size: .95em; }
.dsh-oom-panel .oom-wrap { overflow-wrap: anywhere; word-break: break-word; }
.dsh-oom-panel .oom-export-text { max-height: 300px; }
.dsh-oom-panel .oom-status-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; margin-bottom: 12px; }
.dsh-oom-panel .oom-status-form .oom-field { flex: 1 1 220px; }
.dsh-oom-panel .oom-error { color: var(--oom-danger); background: color-mix(in srgb, var(--oom-danger) 6%, var(--oom-group)); border: 0; border-radius: var(--oom-radius); font-size: 12px; line-height: 18px; padding: 10px 12px; margin: 8px 0; }
.dsh-oom-panel .oom-empty { color: var(--oom-muted); font-size: 12px; line-height: 18px; padding: 8px 0; }
.dsh-oom-panel .oom-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@container dsh-oom-panel (max-width: 520px) {
  .dsh-oom-panel .oom-header { gap: 12px; }
  .dsh-oom-panel .oom-header > div:first-child, .dsh-oom-panel .oom-header-actions { flex-basis: 100%; }
  .dsh-oom-panel .oom-memory-grid { grid-template-columns: 1fr; gap: 16px; }
  .dsh-oom-panel .oom-memory-group + .oom-memory-group { border-top: .5px solid var(--oom-line); padding-top: 16px; }
  .dsh-oom-panel .oom-heap-details { grid-template-columns: 1fr; gap: 0; }
  .dsh-oom-panel .oom-heap-details .oom-fact { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; padding: 6px 0; }
  .dsh-oom-panel .oom-heap-details dt { margin: 0; }
  .dsh-oom-panel .oom-capabilities { grid-template-columns: 1fr; }
}
@container dsh-oom-panel (max-width: 400px) {
  .dsh-oom-panel .oom-facts, .dsh-oom-panel .oom-form-grid, .dsh-oom-panel .oom-comparison { grid-template-columns: 1fr; }
  .dsh-oom-panel .oom-facts > .oom-fact + .oom-fact { border-top: .5px solid var(--oom-line); }
  .dsh-oom-panel .oom-header-actions { gap: 6px; }
  .dsh-oom-panel .oom-button { padding-inline: 10px; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-oom-panel *, .dsh-oom-panel *::before, .dsh-oom-panel *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
}
`;

const Panel=createPanel(React);return {inject:["slots","locale","connection"],apply(ctx){
ctx.effect(()=>ctx.locale.register("dsh-oom-manager",TRANSLATIONS),"dsh-oom-manager: locale dictionaries");
const translate=ctx.locale.bind("dsh-oom-manager");
const service={async call(method,payload={}){const result=await ctx.connection.rpc.call("/dsh-oom-manager",method,payload);if(!result||!result.ok){const e=new Error(result?.error?.message||"Host request failed");e.code=result?.error?.code||"E_RPC";throw e;}return result.value;}};
ctx.slots.inject("settings.section",()=>ctx.slots.register({name:"settings.section",id:"dsh-oom-manager",order:35,label:()=>translate("title"),inject:()=>({service,hostLocale:ctx.locale,translate})},Panel));
}};}});