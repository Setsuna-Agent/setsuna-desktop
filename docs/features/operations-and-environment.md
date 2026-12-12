# 运行状态与环境 Features

运行活动、历史用量和本地工具链各有自己的接口与状态。先确定要查看的是当前任务、累计记录，还是执行环境。

| 问题 | 从哪里查 |
| --- | --- |
| 正在运行哪些任务，取消会影响什么？ | [活动和后台服务](#runtime-activity) · [打开运行活动中心的快捷键](../guide/shortcuts.md#导航和搜索) |
| 哪个进程占用资源，为什么不能直接结束它？ | [进程采样与终止](#进程采样与终止) |
| 为什么会话用量和当前页明细加起来不同？ | [用量筛选与汇总](#usage) · [会话对账](#会话与实时用量对账) |
| Node.js、Python、uv 从哪来，怎样诊断？ | [托管工具链](#workspace-dependencies) · [启动环境](../development/environment.md) |
| 应用启动失败或进程已经退出 | [本机诊断日志](diagnostics.md) |

## Runtime Activity

[运行活动源码](../../packages/features/runtime-activity/src/) · [操作声明](../../packages/features/runtime-activity/src/contracts/operations.ts) · [采样协议](../../packages/features/runtime-activity/src/contracts/resources.ts)

Runtime Activity 汇总当前活跃 turn、approval、后台 shell process 和会话级服务，提供取消/终止动作与统一活动中心。

宿主把以下能力注入运行活动模块。

- thread/active turn 查询与 `cancelTurn`。
- approval 列表。
- background shell process 列表与终止。
- turn activity 和线程 catalog。
- 当前时间。

| 操作 | 方法与路径 | 返回或影响 |
| --- | --- | --- |
| `listRuntimeActivities` | `GET /v1/features/runtime-activity` | 当前的 `tasks`、`backgroundServices` 和采集时间 `capturedAt` |
| `stopRuntimeActivityTask` | `DELETE /v1/features/runtime-activity/tasks/:threadId/:turnId` | 根据线程与轮次取消任务，检查 `cancelled` |
| `listRuntimeActivityServices` | `GET /v1/features/runtime-activity/services/:threadId` | 指定线程的后台服务 |
| `stopRuntimeActivityService` | `DELETE /v1/features/runtime-activity/services/:threadId/:processId` | 根据线程与服务进程标识停止后台服务，检查 `terminated` |
| `sampleRuntimeResources` | `GET /v1/features/runtime-activity/resources` | runtime 进程的资源样本。桌面其他进程由主进程 IPC 单独采集。 |

[Renderer 模块](../../packages/features/runtime-activity/src/renderer/)负责活动中心、菜单项、行组件和操作后的刷新。任务取消、停止后台服务和结束网页进程有不同的目标身份，操作前需要分别核对。

### 进程采样与终止

[主进程采样](../../packages/features/runtime-activity/src/main/resources.ts) · [Runtime 采样](../../packages/features/runtime-activity/src/runtime/resources.ts)

运行中心的「资源」页按进程展示名称、类型、PID、CPU 与驻留内存。进程类型通过独立 `type` 字段传输，名称优先使用关联页面标题或地址，其次使用原生服务名；共享进程的页面名称合并在同一行，完整标题和地址放在 tooltip。未关联到 WebContents 的页面渲染进程标为「未关联页面」，不把 `Tab` 类型当作页面名称，也不推断其为预留进程。Main 的采样 IPC 使用 `app.getAppMetrics()`，按 PID 关联 WebContents 及跨进程 frame；每个进程只展示一次内存，不把共享值重复归到每个页面。独立 runtime 通过 `sampleRuntimeResources` typed operation 读取自身 CPU 累计时间与 RSS；renderer 合并时按 PID 去重，以进程创建时间区分 PID 复用。CPU 用同一来源相邻采样的累计时间差计算，单核占满为 100%，首次采样显示空值。

资源行可终止受管网页的独立 renderer 进程。确认框打开时固定 PID、进程创建时间及全部关联页面 ID，轮询更新不能替换这份目标；成员变化时要求取消并重新选择。确认后通过独立窄 IPC 再次校验固定目标，成员变化或进程已替换时拒绝执行。只有关联内容全部来自桌面窗口的 webview，且存在以该进程为主 frame 的 guest 时才开放操作；主界面、runtime、GPU、扩展后台页及仅关联子 frame 的进程不开放终止，枚举不完整也保守拒绝。实际操作通过 WebContents 原生接口结束 renderer，不按调用方提供的 PID 向系统任意进程发信号。共享 guest 进程会同时影响确认的全部页面，页面保留入口并可手动刷新恢复。运行任务与后台服务仍由所属业务 owner 的取消/终止动作处理。

Electron 的 `framesInSubtree` 会跨入嵌入的 webview。归属判断只计入 `frame.top === contents.mainFrame` 的存活 frame，避免将 guest 误归为受保护的主窗口内容；已崩溃的 WebContents 和已销毁 frame 不再参与枚举。原生 Electron 集成测试覆盖连续终止独立 guest、主窗口与其他页面保持可用，以及终止后的手动刷新恢复。

Main Feature 为 optional，启动时只注册 IPC，不采样、不扫描页面、不启动定时器。采样只在资源页挂载且文档可见时触发，完成一次后再等待两秒。隐藏、切换页签或关闭时取消当前等待并停止刷新。主进程与 runtime 独立取数，一个来源失败或超时不隐藏另一个来源的数据。IPC 只接受桌面顶层 renderer，网页无权查询应用进程。[主进程资源测试](../../packages/features/runtime-activity/test/main/resources.test.ts) 验证零启动采样、IPC 边界和共享进程。Renderer 测试覆盖取消、超时恢复、CPU 差值及 PID 去重。

维护活动模块时需保留以下约束。

- Runtime Activity 是“当前可操作投影”，不是另一套持久线程真源。
- 取消 turn 和终止进程必须再次校验 thread/process identity，不能信任 UI 列表缓存。
- 后台服务 owner 仍负责真实关闭；Activity Feature 只通过明确 Capability 调用。
- Runtime/renderer 都是 required，因为它承担基础运行控制入口。

## Usage

[用量类型](../../packages/features/usage/src/contracts/types.ts) · [查询操作](../../packages/features/usage/src/contracts/operations.ts) · [持久记录与汇总](../../packages/features/usage/src/runtime/file-usage-store.ts)

Usage 拥有模型调用记录的持久化、按时间/provider/model/thread 聚合、统计设置视图和会话摘要。Runtime Core 在模型调用边界使用 [UsageTrackingModelClient](../../packages/desktop-runtime/src/adapters/model/usage-tracking-model-client.ts)，通过 `BindableUsageRecorder` 将每次调用交给 Feature。各业务调用方只提供 `ModelRequest.usageContext`，不再单独结算。

`usage.query` 使用 `POST /v1/features/usage/query`。请求字段均可选。先筛选再分页，因此页长只影响 `usage.records`，`usage.summary` 覆盖完整的筛选结果。

| 参数 | 如何影响结果 |
| --- | --- |
| `threadId` | 限定单一对话，同时提供完整的 `byTurnModel` 汇总。 |
| `from`、`to` | 按记录创建时间筛选，ISO 8601 时间包含起点、不含终点。查相邻时间段时可复用同一分界点。 |
| `provider`、`model` | 分别使用 `summary.byProvider` 和 `summary.byModel` 中的分组 `key`，同时影响明细和汇总。 |
| `limit`、`offset` | 默认 100 条、从第 0 条开始。存储层将页长限制为 1 到 1,000，偏移至少为 0。 |

返回的 `providers` 提供不含凭据的供应商和模型描述。汇总包含输入、缓存输入、输出、总 Token 和记录数，以及按日、供应商、模型的分组。单次请求保留来源、结果和耗时。没有用量数据的失败请求也会留下记录，Token 数保持未知。

来源覆盖对话、标题生成、记忆、压缩、审批评审和图片识别。调用上下文在进入供应商前移除，不记录请求内容、错误响应正文或密钥。输出速度采用输出 Token 除以完整请求耗时的平均值，避免一次性返回输出时产生虚高速度；历史汇总或缺失数据展示 `—`。

调用明细的显示设置通过表格底部分页栏内的齿轮按钮打开。列选择保存在 renderer 本地偏好中，应用时提交，取消保留原选择，至少显示一列。

### 会话与实时用量对账

[用量控制器](../../packages/features/usage/src/renderer/controller.ts)以持久记录为基线。活跃 turn 或结算交接期间，可用 thread event 中的实时 token 补齐当前会话显示。线程查询额外返回完整的 `summary.byTurnModel` 对账汇总，仅包含对话、压缩和历史未分类记录，按轮次、供应商和模型分组。实时增量不依赖分页明细，避免长轮次或旧失败轮次重复累计。补齐只用于 UI 瞬时投影，不能写成第二份 usage record。

Usage 是 optional Feature：记录或查询失败不应阻止 Agent turn，但必须通过状态/diagnostic 可见，并避免重复结算。

## Workspace Dependencies

[操作声明](../../packages/features/workspace-dependencies/src/contracts/operations.ts) · [状态结构](../../packages/features/workspace-dependencies/src/contracts/types.ts) · [设置控制器](../../packages/features/workspace-dependencies/src/renderer/controller.ts)

Workspace Dependencies 管理 Setsuna 托管的 Node.js、Python、uv 和包源配置，提供状态读取、诊断与修复。它不控制用户系统里的任意 package manager，而是在 runtime data root 下维护受管工具链。

| 操作 | 方法与路径 | 输入和结果 |
| --- | --- | --- |
| `readWorkspaceDependencies` | `GET /v1/features/workspace-dependencies` | 返回 `settings` 和 `status` 快照。 |
| `updateWorkspaceDependencySettings` | `PATCH /v1/features/workspace-dependencies/settings` | 传 `expectedRevision` 和设置 `patch`，返回设置状态。 |
| `diagnoseWorkspaceDependencies` | `POST /v1/features/workspace-dependencies/diagnose` | 无业务参数，返回诊断后的工具链状态。 |
| `repairWorkspaceDependencies` | `POST /v1/features/workspace-dependencies/repair` | 无业务参数，执行修复并返回工具链状态。 |

先看 `state` 是 `not-installed`、`installing`、`ready` 还是 `error`，再看 `checks` 中 Node.js、Python、uv 和沙箱的具体结果。工具来源可以是系统、托管目录或随应用发布的版本。读写时设置不可用返回 `SETTINGS_UNAVAILABLE`。诊断和修复时工具链不可用返回 `TOOLCHAIN_UNAVAILABLE`。这两类错误均对应 HTTP 503。

维护工具链时需保留以下约束。

- Settings 使用 revisioned Feature document；旧 `desktopSettings` 包源字段只作为一次性迁移输入。
- 下载和修复由 runtime 执行，renderer 只调用 typed client。
- 网络请求使用宿主注入的 proxy-aware fetch 和 sandbox network environment。
- Repair 优先复用健康工具，只补齐缺失、损坏或版本过低的部分。
- Windows 的应用内置 Corepack/npm/npx shim 复用按项目版本选定的 Node，不再无条件改用 Electron。
  这使普通包管理器子进程能够继承 launcher 的无窗口控制台；仅选中内置回退时设置 `ELECTRON_RUN_AS_NODE`，
  且 Windows shim 用 `setlocal` 限定变量作用域。macOS 保留原有运行时选择。准备工作仍只发生在命令执行时。
- Renderer 以 runtime settings section extension 注入，controller/messages/scoped CSS 留在 Feature。
- Feature optional 失败时，普通 Agent 能力可继续运行；依赖托管工具链的具体操作应返回明确不可用错误。

[Windows 托管网页用例](../../packages/desktop-runtime/test/integration/adapters/tool/managed-web.windows.test.ts) 在真实 Electron Node runtime 中准备工具链，通过内置 Corepack 执行 `pnpm dev`，
验证 Vite HTTP 响应、无窗口控制台、跨回合存活和停止清理。测试使用独立数据目录及当前 pnpm 的本地缓存映射，
不下载工具链，也不修改用户项目或生产数据。桌面应用显示由 [Windows 托管桌面用例](../../packages/desktop-runtime/test/integration/adapters/tool/managed-shell.windows.test.ts) 的 Electron 窗口句柄测试覆盖。

## 为什么不放在 RuntimeConfig

[根配置](../../packages/contracts/src/config.ts)区分读取状态 `RuntimeConfigState` 与写入输入 `RuntimeConfigInput`，只保留多个 Core 消费者共同依赖的全局行为。把业务包的查询和设置移入根配置会造成以下问题。

- renderer facade 不断扩大。
- Feature 无法独立迁移或删除。
- public/secret/revision 语义混在同一个保存事务。
- 一个 Feature 的 mutation 迫使无关页面刷新。

因此这三组状态都通过 Feature operation、settings document 和独立 renderer controller 管理。

## 修改检查表

1. 数据是 durable record、瞬时活动投影，还是 UI optimistic state？
2. Query 是否有稳定分页/时间边界，是否会重复计数？
3. Cancel/terminate/repair 是否在执行端重新校验 identity 和权限？
4. 网络、代理、sandbox 与下载校验是否通过宿主 Capability，而非绕过安全链？
5. Optional Feature 失败是否只影响其业务面？
