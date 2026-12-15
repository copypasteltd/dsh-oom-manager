# DSH OOM Manager

[English](<README.md>) · [唯一需求与设计文档](<docs/需求文档.md>) · [0.2.0 发行说明](<releases/0.2.0.md>)

**读取实际 DSH Host 运行时与 V8 堆上限，保留有界监测历史，保存带修订号的监测设置与启动草稿。**

这是独立项目，不是 DeepSeek 官方插件。增大 old-space 是容量调整，不能保证修复所有 crash、泄漏或递归栈溢出。

## 0.2.0 兼容与实施状态 — 2026-12-15

包声明精确 DSH 版本 `0.3.0-rc.1 || 0.3.0-rc.2`，Node 范围 `^24.22.3 || >=26.13.1`。清单匹配只允许加载插件，不代表 Desktop 启动器已获兼容验收。详见[机器可读支持矩阵](<compatibility/supported.json>)。

| 范围 | 当前状态 |
|---|---|
| rc.2 Cordis/WebServer/Connection 服务集成 | 使用真实官方服务、合成凭据提供器与临时存储，10/10 通过 |
| 当前生产 rc.1 Host／设置页 | 0.2.0 候选热更新成功；真实Host读数、监测保存／恢复通过，其他50个bundle身份不变 |
| 当前设置页／浏览器验收 | 真实rc.1 Desktop读数、监测保存／恢复、中英面板通过；未切换主题 |
| rc.1/rc.2 Desktop 启动、运行时更替、重启 | 禁用；Desktop 原生启动／protocol 5 尚未通过资格验证 |
| rc.5 Desktop 与 managed Host 适配器 | 仅保留历史隔离实验；要求显式 `legacyOptIn:true` 及精确版本／哈希／manifest 证明 |

## 设置入口与权限

入口为独立的 **设置 → 运行时与内存**，使用 `settings.section`。Client 通过 Host 原生 locale 服务注册资源并订阅变化；中文／EN 按钮只临时覆盖当前挂载面板，Host 语言变化会清除覆盖。字体及主题 token 继承 DSH。当前rc.1真实界面已验证指标、监测保存／恢复和中英渲染；主题切换和rc.2 Desktop原生启动不在该验收范围。

| 功能 | 0.2.0 行为 |
|---|---|
| 宿主身份与指标 | 实际 Host PID/isolate、Node/V8/Electron、实测堆边界、已用/已分配、RSS 与 external |
| 监测／历史 | 默认 10 秒、720 条、历史最多 1 MiB；有界压力提示 |
| 崩溃证据／导出 | 有界扫描及脱敏输出；仅 exit134 不认定堆 OOM |
| 监测设置／启动草稿 | 满足下述条件的已认证本地 owner 可用 revision/CAS 保存；草稿不改变当前堆 |
| 已认证远程 owner | 只读诊断，禁止修改监测设置或草稿 |
| 启动 plan/apply/configure/restart | 默认完全禁用，不构造 Desktop facade；即使 `DSH_OOM_BRIDGE_PROTOCOL=1` 也不发旧 IPC |

HTTP 处理器使用 WebServer 在 `auth:'required'` 下已准入的第三个 `Peer` 参数，不重复对同一请求 admit。已确认的 HTTP 400 回归涉及重复 admit 和缺少嵌套认证注入；修复路径保留 Host 认证并声明所需注入。

保存监测／草稿还必须同时满足：owner principal、服务绑定 loopback、请求 socket 来自 loopback、本地 Host 与端口匹配、`allowsRemoteAuthorities === false`，且没有 `Forwarded`、`X-Forwarded-*`、`X-Real-IP` 头。允许远程 authority 的部署即便持有真实 owner 凭据也只读。loopback 和前端按钮本身均不授予权限。

## 构建与安装插件

使用上述 Node 范围及固定 pnpm lockfile：

~~~sh
git clone git@github.com:copypasteltd/dsh-oom-manager.git
cd dsh-oom-manager
pnpm install --frozen-lockfile
pnpm build
npm pack --ignore-scripts
~~~

通过已安装 DSH carrier 的插件管理器或本地包界面安装生成的 0.2.0 `.tgz`，遵循该 carrier 的 profile／更新流程。通用独立 CLI 可能禁止保留的 Desktop profile。[注册补丁](<cordis.patch.yml>)包含 Host 与已构建 Client。发布、安装、界面验收分别记录，本文不宣称发行包已经发布或安装。

安装本插件不会切换运行时、修改堆参数或启动器。通过 DSH 插件管理器禁用／移除时清理采样、路由和订阅。监测设置和草稿是插件私有状态；禁用不删除用户业务数据。

## 如何理解数字

- old-space MiB 是下一进程的请求，不是预分配或进程总内存上限。
- heap_size_limit 来自被采样 Host isolate，不聚合 Worker、renderer 或工具进程。
- RSS 包含 JS 堆之外的内存；ArrayBuffer 已计入 external，不重复相加。
- 递归调用栈溢出与堆 OOM 不同。
- 保存草稿或热重载插件不会重建运行中的 V8 isolate。

~~~sh
node src/cli.mjs inspect
node src/cli.mjs crashes --log-directory /absolute/owner-controlled/logs
~~~

CLI 数值描述 CLI 自身进程；实际 Host 指标须在插件内读取。

## 测试与开发

~~~sh
pnpm build
pnpm test
pnpm check
pnpm --dir tests/fixtures/rc030-runtime install --frozen-lockfile --ignore-scripts --ignore-workspace --config.auto-install-peers=false
DSH_COMPAT_RUNTIME="$(node -p 'require("node:path").resolve("tests/fixtures/rc030-runtime")')" pnpm test:compat030
~~~

[rc.2 集成测试](<tests/integration/rc030.test.mjs>)加载固定版本的官方 Cordis、WebServer、Connection。合成凭据提供器创建真实 Peer，覆盖实际 PID、监测／草稿修订与文件、owner 边界、无认证、跨 Origin、Peer 撤销、允许远程 authority 时只读及卸载／重载清理。10/10 是服务集成结果，不是 Desktop 启动、浏览器或生产 profile 验收。必须显式提供 runtime 夹具；未提供则 skip，显式提供错误夹具则失败。

`pnpm preview` 是独立开发预览，指标属于预览进程，不更新或替换已安装 DSH GUI。单元／模型、真实官方服务集成、浏览器和实际 Desktop 验收需分别记录。

## 历史 rc.5 归档

保留的 [Desktop 指南](<integration/desktop/README.md>)和 [managed Host 指南](<src/adapters/README.md>)描述精确 **DSH 0.2.2-rc.5 / Node 24.21.0** 实验，包括旧插件 alpha.4 安装，不能用于指导 0.3 安装。旧构造器要求 `legacyOptIn:true` 及版本／哈希／manifest 证明，单独设置开关不足。0.2.0 Host 插件不自动启用旧桥。

[旧设置录屏](<assets/media/settings-demo.gif>) · [录制清单](<assets/media/recording-manifest.json>) · [旧 alpha.4 安装截图](<assets/screenshots/native-installed-alpha4.png>) · [旧安装验收](<assets/evidence/installed-native-alpha4.json>) · [旧主题验收](<assets/evidence/native-theme.json>) · [旧 Host 证据](<assets/evidence/real-host.json>) · [旧原生 helper 实验](<assets/evidence/native-desktop.json>)均为历史 rc.5 证据，保留其原始范围；不证明 rc.1/rc.2 界面、Desktop protocol 5 或启动能力通过。[架构／路线图](<assets/diagrams/index.html>)同样包含历史实验与未来目标。

## 安全与维护

不自动强制 GC／堆快照／强退／重放任务，不接受任意 EXE/argv/env/URL，不改全局环境、不隐藏遥测或迁移生产 profile。日志／导出有界且白名单，不能保证识别任意无标签秘密。存储根必须 owner 自有；Windows ACL 与断电耐久须平台验证，同账号恶意代码不在插件隔离保证内。

行为更新同步中英 README、[更新说明](<CHANGELOG.md>)、[单份需求状态](<docs/需求文档.md#implementation-status-020>)、兼容矩阵及相关测试／证据。凭据、官方 DSH 源码／二进制、私人 profile、node_modules 和临时录制不得提交。[MIT 许可证](<LICENSE>)。
