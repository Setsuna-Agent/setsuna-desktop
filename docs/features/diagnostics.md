# 本机诊断日志

页面报错、窗口无响应、消息发送失败、生成中断或运行时意外退出时，在「设置 → 系统 → 日志」点「打开日志目录」。开发版和正式版各有独立日志，排查时打开出现问题的那个版本。

无法进入设置时，按[安装版和开发版的日志路径](../guide/troubleshooting.md#收集诊断信息)查找。先确认要排查的进程与时间范围。

| 现象 | 怎样阅读日志 |
| --- | --- |
| 启动后只见占位画面 | 在同一个 `sessionId` 下，按 `timestamp` 排列资源加载、本机服务就绪、失败和恢复记录。时间戳为 UTC。 |
| 页面渲染异常 | 查找 `renderer-error`，先看 `details.source` 和 `reactCode`。用 `componentStack` 确定组件范围，再对照相同版本和文件名的构建产物查看 `errorStack` 中的行列号。 |
| 窗口短暂消失又恢复 | 结合 `event` 和 `details` 核对退出的是 renderer、原生子进程还是 runtime，再检查相应恢复次数与结果。 |
| 点击发送后报错 | 用同一窗口的 `senderId` 找到 `runtime-turn-requested`，按 `threadId` 查 `runtime-turn-started`。后者给出 `turnId` 和当前并发数 `activeTurns`。如果随后出现 `renderer-error`，继续查这一轮有没有完成。 |
| 生成中断，或工具没有结果 | 按 `turnId` 查模型、工具、事件流和轮次结果。用 `seq` 对照[对话调试](../desktop/renderer/workspace-and-debug.md#conversation-debug)事件。模型一次 HTTP 失败后可能自动重试，以轮次最终结果为准。 |
| 助手说要操作就结束了 | 按同一 `turnId` 查看每次 `runtime-model-completed` 的结束原因和调用数，再对照轮次结束时的 `toolsStarted`、`toolsCompleted`。单独的 `runtime-turn-completed` 只代表本轮已结束，无法证明用户要求的操作已执行。 |

[诊断 Feature](../../packages/features/diagnostics/) 参与 main、preload 和 renderer。[RuntimeProcess](../../apps/desktop/main/src/runtime/runtime-process.ts) 观察子进程的生命周期，并从它的标准输出读取结构化诊断记录。

## 所有权与接入

- `packages/contracts/src/desktop/diagnostics.ts` 定义通用上报接口和错误栈过滤规则。[子进程协议](../../packages/contracts/src/runtime-process.ts)限制事件名、字段、系统生成的 ID 和允许保存的值。
- [Runtime 诊断](../../packages/desktop-runtime/src/server/runtime-diagnostics.ts)复用全局活动订阅和模型耗时记录，覆盖没有窗口订阅的后台对话。只观察新发布的事件，历史回放不会重复写入。任务抛错和已持久化的失败事件分开记录，便于排查事件写入本身的失败。
- Feature main 拥有 `DesktopDiagnosticLog`、轮转、日志目录和渲染异常 IPC。宿主在创建窗口前建立进程级 writer，注入应用版本和平台信息，保证 Feature 激活前的进程故障也能记录。writer 构造不访问磁盘。
- 宿主 `main/src/composition/diagnostics-main-binding.ts` 监听 Electron renderer、原生子进程退出和窗口无响应；runtime 进程、renderer 加载及恢复分别由原生命周期 owner 通过注入的 reporter 上报。
- Main Feature setup 注册目录和渲染异常 handler，由 scope 管理在途打开请求和 handler 清理。Main 与 renderer 都以 optional Feature 登记，磁盘写入不参与任何就绪等待。
- Preload 静态贡献 `diagnostics.getLogDirectory()`、`diagnostics.openLogDirectory()` 和 `diagnostics.reportRendererError()`。IPC 只接受登记桌面窗口的主 frame，目录、事件名和窗口标识由 main 决定。
- Renderer 通过 Settings page Slot 注册“系统 → 日志”，页面与 hook 只消费注入的 bridge、翻译和设置控件；进入页面时才读取路径，打开失败使用 Toast。缺少诊断 bridge 时仅降级该 Feature，不注册日志入口，也不阻塞其他页面。

文件位于本机 bootstrap 的 `logs/desktop-diagnostics.jsonl`，不跟随数据根迁移，开发实例与正式版隔离。每条记录携带 UTC 时间、应用/Electron/Chromium/V8/系统版本、架构、启动会话 ID、main PID 与运行时长。

如果只关心某轮模型请求慢在哪一步，另查[模型耗时日志](../core/runtime/storage.md#模型耗时日志)。记录用量和耗时的[用量分析](operations-and-environment.md#usage)按调用聚合，两份日志均不参与结算。

## 当前采集边界

| 链路 | 记录 |
| --- | --- |
| 应用启动 | 启动、完成耗时和失败调用位置 |
| 桌面文档加载 | 开始、资源加载完成、本机服务就绪及两者各自的失败 |
| Renderer JavaScript 异常 | 初始化、运行时数据加载或刷新、发送准备或提交失败，应用与局部 React 错误边界、窗口未捕获异常和未处理的 Promise 拒绝。记录来源、WebContents ID、异常类型和可识别的生产版 React 错误码。调用栈最多保留 12 帧，React 组件栈最多保留 48 帧，便于从嵌套控件追到所属页面。仅保留可识别的名称、脚本文件名和行列号，去除目录与 URL 参数。 |
| Renderer | 退出原因/退出码/WebContents ID、无响应、自动恢复开始/加载成功/失败/次数耗尽。退出及无响应时尝试记录系统减少动态效果偏好，无响应时另取对应渲染进程的当前和峰值工作集、Windows 私有内存（KiB） |
| 桌面宿主 | Preload 加载异常、主进程未捕获异常、原生更新器错误 |
| Electron 原生子进程 | GPU 等进程的类型、退出原因和退出码 |
| Runtime 子进程 | 启动/ready 耗时、PID、退出码/信号、是否主动退出、ready 后运行时长、堆内存耗尽标志，以及启动、退出、未捕获异常和部分后台初始化失败的调用位置 |
| 本地请求 | `runtime-request-failed` 记录方法、过滤后的路由、状态码、耗时和可识别的错误码。服务端异常可另见 `runtime-handler-failed`。 |
| 事件订阅 | `runtime-sse-disconnected` 记录断开时的线程、最后序号、重连间隔和可用的状态码。`runtime-event-delivery-failed` 表示向窗口转发失败。 |
| 对话执行 | `runtime-turn-started`、`runtime-turn-completed`、`runtime-turn-cancelled`、`runtime-turn-failed`、`runtime-warning` 记录轮次和序号。观察到开始的轮次在结束时汇总工具开始和完成的事件数，完成数包含失败。`runtime-turn-exception` 记录任务抛错的位置。 |
| 对话模型响应 | `runtime-model-completed` 按 `stepSeq` 记录一次响应的耗时和归一化结束原因 `finishReason`。`toolCount` 和 `providerToolCount` 分别是 runtime 请求和协议转换后请求顶层的工具定义数。`providerToolCall` 表示转换前的响应事件里是否出现工具调用标记，缺少该指标代表未知。`toolCallCount` 是解析出的调用数。 |
| 模型与工具 | `runtime-model-failed` 记录失败阶段和可用的请求 ID、尝试次数、HTTP 状态和耗时。用 `requestId` 关联模型耗时日志。`runtime-tool-failed` 和 `runtime-hook-failed` 记录失败所在轮次和耗时，工具只保留已知类别和可识别的失败类型。 |
| Runtime 恢复与关闭 | 重试次数/退避、次数耗尽、原生资源清理失败、关闭失败，以及启动失败的阶段/超时/health 状态码 |

本地 API 正常请求、SSE 消息和成功的工具调用不逐条写入此日志。线程持久化事件、数据迁移事务和电脑控制诊断仍由原领域 owner 持有。错误快照不复制异常原文、任意拒绝对象、stderr、请求正文、查询参数、模型响应正文、工具输入输出或凭据。部分 `reason` 字段由已知错误模式推断。主动取消不会记为请求失败。

[日志写入器](../../packages/features/diagnostics/src/main/diagnostic-log.ts)按事件异步串行写入，按 2 MiB 轮转，保留 `desktop-diagnostics.1.jsonl` 到 `desktop-diagnostics.3.jsonl` 三个备份。队列达到 256 条时会丢弃新记录，写入失败后仍可处理后续事件。正常退出在服务关闭后排空记录，以包含最后的退出事件，最多等待一秒。诊断 reporter 抛错不会改变启动、重试或恢复结果。这里记录的是 JavaScript 异常栈中的位置。原生崩溃仍需结合系统崩溃报告。

验证以真实临时文件的有序写入/跨启动追加/轮转/失败恢复、Feature scope 清理、IPC 权限、恢复状态与隐私边界为主；慢磁盘和失败写入下对比 renderer readiness，确保日志不阻塞启动。
