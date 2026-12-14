# 本机诊断日志

窗口无响应、界面加载失败或运行时意外退出时，在「设置 → 系统 → 日志」点「打开日志目录」。开发版和正式版各有独立日志，排查时打开出现问题的那个版本。

无法进入设置时，按[安装版和开发版的日志路径](../guide/troubleshooting.md#收集诊断信息)查找。先确认要排查的进程与时间范围。

| 现象 | 怎样阅读日志 |
| --- | --- |
| 启动后只见占位画面 | 在同一个 `sessionId` 下，按 `timestamp` 排列资源加载、本机服务就绪、失败和恢复记录。时间戳为 UTC。 |
| 窗口短暂消失又恢复 | 结合 `event` 和 `details` 核对退出的是 renderer、原生子进程还是 runtime，再检查相应恢复次数与结果。 |
| 只丢了一条消息，或者某次工具没有结果 | 先看[对话调试](../desktop/renderer/workspace-and-debug.md#conversation-debug)的持久事件与进程内追踪。进程日志只用于确认对应时段有没有退出或重启。 |

[诊断 Feature](../../packages/features/diagnostics/) 参与 main、preload 和 renderer。runtime 子进程的生命周期由宿主 [RuntimeProcess](../../apps/desktop/main/src/runtime/runtime-process.ts) 观察，目前没有独立 runtime 入口。

## 所有权与接入

- `packages/contracts/src/desktop/diagnostics.ts` 仅定义通用 `DiagnosticReporter` 与标量字段类型，不依赖文件系统或具体 Feature。
- Feature main 拥有 `DesktopDiagnosticLog`、轮转和固定目录 IPC。宿主在创建窗口前建立进程级 writer，注入应用版本和平台信息，保证 Feature 激活前的故障也能记录；writer 构造不访问磁盘。
- 宿主 `main/src/composition/diagnostics-main-binding.ts` 监听 Electron renderer、原生子进程退出和窗口无响应；runtime 进程、renderer 加载及恢复分别由原生命周期 owner 通过注入的 reporter 上报。
- Main Feature setup 只注册目录 handler，并由 scope 管理在途打开请求和 handler 清理。Main 与 renderer 都以 optional Feature 登记，磁盘写入不参与任何就绪等待。
- Preload 静态贡献 `diagnostics.getLogDirectory()` 和 `diagnostics.openLogDirectory()`。IPC 只接受登记桌面窗口的主 frame，目录由 main 决定。
- Renderer 通过 Settings page Slot 注册“系统 → 日志”，页面与 hook 只消费注入的 bridge、翻译和设置控件；进入页面时才读取路径，打开失败使用 Toast。缺少诊断 bridge 时仅降级该 Feature，不注册日志入口，也不阻塞其他页面。

文件位于本机 bootstrap 的 `logs/desktop-diagnostics.jsonl`，不跟随数据根迁移，开发实例与正式版隔离。每条记录携带 UTC 时间、应用/Electron/Chromium/V8/系统版本、架构、启动会话 ID、main PID 与运行时长。

如果只关心某轮模型请求慢在哪一步，另查[模型耗时日志](../core/runtime/storage.md#模型耗时日志)。记录用量和耗时的[用量分析](operations-and-environment.md#usage)按调用聚合，两份日志均不参与结算。

## 当前采集边界

| 链路 | 记录 |
| --- | --- |
| 应用启动 | 启动、完成耗时和失败调用位置 |
| 桌面文档加载 | 开始、资源加载完成、本机服务就绪及两者各自的失败 |
| Renderer | 退出原因/退出码/WebContents ID、无响应、自动恢复开始/加载成功/失败/次数耗尽。退出及无响应时尝试记录系统减少动态效果偏好，无响应时另取对应渲染进程的当前和峰值工作集、Windows 私有内存（KiB） |
| Electron 原生子进程 | GPU 等进程的类型、退出原因和退出码 |
| Runtime 子进程 | 启动/ready 耗时、PID、退出码/信号、是否主动退出、ready 后运行时长 |
| Runtime 恢复与关闭 | 重试次数/退避、次数耗尽、原生资源清理失败、关闭失败，以及启动失败的阶段/超时/health 状态码 |

普通请求、SSE 消息和 Agent 工具执行不逐条写入此日志；线程持久化事件、数据迁移事务和电脑控制诊断仍由原领域 owner 持有。错误快照仅保留异常类型、错误码和有限调用位置，不复制异常 message、任意 rejection 对象、stderr、模型响应、工具参数或凭据。主动取消使用独立事件，不作为 runtime 启动失败。

[日志写入器](../../packages/features/diagnostics/src/main/diagnostic-log.ts)按事件异步串行写入，按 2 MiB 轮转，保留 `desktop-diagnostics.1.jsonl` 到 `desktop-diagnostics.3.jsonl` 三个备份。队列达到 256 条时会丢弃新记录，写入失败后仍可处理后续事件。正常退出在服务关闭后排空记录，以包含最后的退出事件，最多等待一秒。诊断 reporter 抛错不会改变启动、重试或恢复结果。这里记录的是 JavaScript 异常栈中的位置。原生崩溃仍需结合系统崩溃报告。

验证以真实临时文件的有序写入/跨启动追加/轮转/失败恢复、Feature scope 清理、IPC 权限、恢复状态与隐私边界为主；慢磁盘和失败写入下对比 renderer readiness，确保日志不阻塞启动。
