# DSH OOM Manager

[English](<README.md>) · [唯一需求与设计文档](<docs/需求文档.md>) · [架构图与路线图](<assets/diagrams/index.html>)

**识别 DSH 宿主运行时、读取真实 V8 堆边界，并在受支持启动器配合下配置下一次启动。**

项目包含 Host／Client 插件、精确版本的 Windows Desktop 适配器，以及独立的受控启动事务库。这是独立项目，不是 DeepSeek 官方插件。扩大堆是容量调整，不能保证修复所有 crash、泄漏或递归栈溢出。

![真实 DSH 设置页操作](<assets/media/settings-demo.gif>)

*演示来自真实隔离 DSH rc.5 Host，使用官方前端／设置模块及带标记的合成根界面。录制展示语言切换、修改采样间隔、保存16 GiB草稿和刷新真实读数；没有执行运行时切换。[视频](<assets/media/settings-demo.mp4>) · [录制证据](<assets/media/recording-manifest.json>)*

**最近记录的桌面安装验收（alpha.4，不代表v0.1.0已安装）：**[alpha.4实际设置截图](<assets/screenshots/native-installed-alpha4.png>) · [安装验收](<assets/evidence/installed-native-alpha4.json>)。通过现成插件管理器更新；宿主未重启，其余22个插件的版本、依赖声明与profile配置保持一致。

## 原生设置风格（alpha.4）

界面与**设置 → 内置插件**共用DSH的 `--dsw-*` 语义色、用户字体、原生圆角、紧凑标题、34px表单和参数组底色，不再使用独立紫色配色、单独判断深浅色或覆盖DSH的主题选择。宿主主题与自定义颜色变化即时生效，无需重新挂载页面。响应式布局依据**设置栏实际宽度**而非整个屏幕。

[浅色](<assets/screenshots/native-theme/light-settings-header.png>) · [深色](<assets/screenshots/native-theme/dark-settings-header.png>) · [窄面板](<assets/screenshots/native-theme/dark-narrow-header.png>) · [主题验收](<assets/evidence/native-theme.json>)。截图来自真实隔离DSH Host和官方设置模块，根界面与原生参考控件带明确测试标记；不冒充生产profile截图。下方旧录屏保留alpha.1的行为与外观记录。

## 下载发行版

**正式版：[v0.1.0](https://github.com/copypasteltd/dsh-oom-manager/releases/tag/v0.1.0)。** 安装包与 SHA-256 校验文件在 [GitHub Releases](https://github.com/copypasteltd/dsh-oom-manager/releases) 提供。选择 `.tgz` 安装包，不要将 GitHub 自动生成的源码归档当作插件安装包。无后缀SemVer标签发布为普通/latest Release，alpha/beta/rc版本继续标为预发布。正式版不会扩大下面列出的兼容性与安全边界。

## 功能与支持边界

| 功能 | 单独安装插件 | 受支持 Desktop 适配器 |
|---|---|---|
| 识别普通 Node／Electron Node模式 | 读取实际Host进程与isolate | 相同 |
| 查看真实堆上限、已用/已分配、RSS、external等 | 在宿主内部读取 | 相同 |
| 历史与持续压力提示 | 默认10秒、720条、1MiB上限 | 相同 |
| 崩溃证据与脱敏导出 | 有界本地扫描，exit134不直接认定OOM | 相同 |
| 监测设置和版本化启动草稿 | 可用；草稿不改变当前堆 | 相同 |
| 保存下次启动运行时／堆参数 | 无可信桥时禁用 | 桌面原生确认＋安装代际/修订/摘要CAS |
| 准备正常退出后重新启动 | 不可用 | 第二次原生确认准备外部helper；用户仍需正常退出 |
| 自动排空、切换、重启和回退事务 | 禁用 | 本地Desktop桥不声称具有完整事务能力；需完整supervisor适配 |

入口：**设置 → 插件 → 运行时与内存**。提供中英文切换；[中文截图](<assets/screenshots/real-dsh-settings-zh.png>)、[英文截图](<assets/screenshots/real-dsh-settings-en.png>)。

## 方案为什么分层

启动器在插件加载前就已经决定可执行文件和 V8 参数。保存设置、热重载或运行中改NODE_OPTIONS不会重建已经初始化的堆。

~~~text
设置页Client → 已认证且按owner授权的请求
           → Host诊断/有界存储/不可变计划
           → 仅受支持的父Desktop桥
           → 原生人工确认 → 下次启动配置
           → 可选的第二次确认 → helper等待正常退出后重开

独立Supervisor完整契约：
可信native adapter → 耐久交接 → 正常停机 → 激活 → 启动
                  → 真实Host/堆/认证健康回读 → 提交或一次受控恢复
~~~

第一条是精确Windows版本的可用设置流程；第二条包含已用真实DSH无任务headless profile验证的managed Host执行器，必须有可信生命周期guard；不能接管现有Desktop或替生产任务profile背书，也不能用本地“保存后手动退出”冒充完整自动事务。详见[启动器适配说明](<integration/desktop/README.md>)、[Supervisor API](<src/supervisor/CONTRACT.md>)和[managed Host接口及限制](<src/adapters/README.md>)。

![架构总览](<assets/diagrams/runtime-memory.png>)

[可编辑draw.io](<assets/diagrams/runtime-memory.drawio>) · [SVG](<assets/diagrams/runtime-memory.svg>) · [交互图表入口](<assets/diagrams/index.html>) · [带日期的估算路线图](<docs/roadmap.mmd>)。路线图是规划估计，不是发布承诺。

## 安装插件

开发/CLI要求 **Node24+**。真实集成验证基线为 **DSH0.2.2-rc.5、Windows x64、Node24.21.0**。未知版本保留诊断，执行能力明确禁用。

~~~sh
git clone git@github.com:copypasteltd/dsh-oom-manager.git
cd dsh-oom-manager
pnpm install --frozen-lockfile
pnpm build
npm pack --ignore-scripts
~~~

使用 **Desktop安装包随附的DSH CLI** 或插件管理页安装本地压缩包。Desktop profile须先启动过一次完成初始化，并在CLI修改前完全正常退出：

~~~sh
dsh plugin --profile desktop add /absolute/path/to/dsh-oom-manager-0.1.0.tgz
~~~

通用独立DSH CLI可能禁止保留的desktop profile；不要绕过这个检查，应使用Desktop安装的carrier。按DSH支持流程重载/重启后打开设置页。这里不代表已经发布npm注册表包。插件附带[注册补丁](<cordis.patch.yml>)及构建好的Client，不执行安装时脚本。

**安装插件本身不会修改app.asar、选择新Node、扩大堆或自动重启。** 执行能力是独立、显式的安装与确认步骤。

## 开启支持的下次启动配置

适配器严格匹配版本/摘要，不对未知DSH尝试通用ASAR替换。先读[精确支持与操作说明](<integration/desktop/README.md>)和[兼容清单](<compatibility/supported.json>)。

对于明确支持的官方Windows rc.5包，从用户本机安装资源离线准备：

~~~sh
node integration/desktop/prepare-stock-rc5.mjs /path/to/resources/app.asar /path/to/resources /new/review-directory
node integration/desktop/install-rc5.mjs /new/review-directory /path/to/resources
~~~

第二条只预览。准备器核验官方ASAR、随包普通Node/pnpm和全部真实Host资源；生成的官方归档/源码/资源只留本机，不提交Git。之前本地普通Node改造版另有精确基线的[准备入口](<integration/desktop/patch-rc5.mjs>)。

确认预览且正常退出Desktop后，安装必须明确执行：

~~~sh
node integration/desktop/install-rc5.mjs /new/review-directory /path/to/resources --install
~~~

安装要求Desktop离线、独占锁、完整备份和候选重校验；不启动应用，不写业务profile。官方stock保留Electron/运行时默认堆；旧本地基线保留普通Node/16GiB。安装代际变化或官方更新后必须重新核对，不自动重打旧补丁。

实际使用顺序：

1. 读取当前Host类型、实测总堆上限及启动请求。
2. 选择随包运行时和老生代预设/自定义，先保存**草稿**。
3. 预览变更及限制，点击**经桌面确认后保存**。
4. 在父Desktop原生窗口人工确认；结果为“下次启动配置已保存”，当前堆不变。
5. 保存工作并从应用菜单**正常退出**。可单独确认准备“退出后重开”的helper。
6. 重新进入设置页读取新Host实际指标；Electron接受16GiB参数不意味着实际堆已经达到目标。

helper不请求退出、不发kill、不绕过任务检查。缺shutdown ack、非零/强制退出、更新器交接、配置变化或PID复用时拒绝重开。本地计划/请求幂等只在Host当前会话有效；原生回复丢失标记unknown，不盲重试。原生请求最长120秒到期，父进程在确认后、配置提交和助手准备前重查期限，过期确认不能授权后续变更。

## 恢复和卸载

通过已安装DSH插件管理器禁用/移除插件会停止本插件采样，不会悄悄更改已选运行时或删除用户数据。恢复适配器使用安装时记录的备份目录：

~~~sh
node integration/desktop/restore-rc5.mjs /path/to/recorded-backup /path/to/resources
node integration/desktop/restore-rc5.mjs /path/to/recorded-backup /path/to/resources --restore
~~~

默认只预览；明确恢复要求离线，并校验当前patch/摘要，避免覆盖用户或更新器后改。附加runtime资源保留，业务数据始终不还原/删除。中断恢复时先核对真实文件和备份，不要删锁或反复盲重跑。

## 如何理解内存数字

- old-space MiB是下一进程的老生代请求，不是预分配或进程总内存限制。
- heap_size_limit来自当前Host isolate，不聚合所有Worker、renderer及工具进程。
- RSS不等于JS堆；ArrayBuffer已包含在external中，不能重复相加。
- 构建标记可解释边界，但不能单凭它确定某次事故根因。
- 递归调用栈溢出与heap OOM不同，增大堆不能解决无限递归。

CLI也清楚标记测量范围：

~~~sh
node src/cli.mjs inspect
node src/cli.mjs crashes --log-directory /absolute/owner-controlled/logs
~~~

CLI inspect只说明**CLI自身进程**，不是当前DSH Host；宿主指标请看插件设置页。

## 开发、测试和证据

~~~sh
pnpm build
pnpm test
pnpm check
node scripts/integration-host.mjs
node scripts/integration-host.mjs --settings-browser
~~~

集成脚本发现真实解包DSH runtime，或使用DSH_RUNTIME_ROOT/DSH_NODE_EXECUTABLE。它构造明确的独立最小profile，不加载生产会话/凭据、默认profile、模型、MCP或调度器；验证真实PID/堆、认证、owner设置、大小限制和正常退出。浏览器用官方模块＋带标记的合成根界面。

独立开发预览可用pnpm preview，访问输出的本机地址。横幅明确指标来自**预览进程**，不是安装版DSH，也不替换你的DSH GUI服务。

证据：[测试汇总](<assets/evidence/test-results.json>) · [隔离原生确认与重开](<assets/evidence/native-desktop.json>) · [压缩包离线安装](<assets/evidence/packaged-install.json>) · [真实Host](<assets/evidence/real-host.json>) · [真实设置运行](<assets/evidence/settings-browser.json>) · [图表检查](<assets/diagrams/quality.json>)。单元/mock、隔离真实Host、浏览器、真实安装版Desktop执行分别记录；发布说明必须列出未跑的native/长稳/平台项，不能用30秒测试冒充24小时保证。

## 安全与限制

不自动强制GC/堆快照，不重放业务任务，不改全局环境，不接受Web任意EXE/URL/argv，不隐藏遥测或迁移生产profile。日志/导出有界且白名单，脱敏不保证识别任意无标签secret。存储根必须用户自有，恶意同账号代码和断电目录耐久不在Node插件隔离保证内。

本地适配器遇非空继承NODE_OPTIONS会明确拒绝，不静默删除或假装完整解析TLS/CA参数；用户应先处理冲突。不会关闭官方安全更新、签名检查或renderer隔离。完整目标及实施状态见[唯一需求文档](<docs/需求文档.md>)。

## 工程结构与后续同步

~~~text
src/host             真实Host采样、认证API、有界配置
src/client           中英文设置组件
src/shared           校验、脱敏、错误
src/supervisor       受控启动事务库
src/adapters         可信managed Host适配
integration/desktop  精确版本准备/安装/恢复、原生确认桥
scripts, tests       构建检查、真实隔离Host/浏览器测试
assets               截图、实际录制、可编辑与交互图表
~~~

后续每次行为更新须同步测试、中英README、[更新说明](<CHANGELOG.md>)及相关兼容/证据；检查后提交并推送授权origin，不force-push。凭据、官方DSH源码归档/二进制、node_modules、原始临时录制和私人profile不入库；需求始终单文件。[MIT许可证](<LICENSE>)。
