# Runtime 边界与事件去向

改同一项业务时，桌面界面和 SWE 客户端可能使用不同协议。本页用两张表说明该调哪个入口、旧客户端如何继续工作。后半篇说明事件由谁投影，以及新的事件需要更新哪些消费者。[历史决策](../designs/history/architecture-complexity-review.md)

## DesktopRuntimeClient 传输边界

对照 [DesktopRuntimeClient 定义](../../packages/contracts/src/http.ts)和 [renderer 适配器](../../apps/desktop/renderer/src/services/runtime-client/client.ts)，可以区分三种传输方式。

- 普通 runtime query/command 经 preload/main 的受控 `/v1/*` REST request。
- `subscribeEvents` 经 preload/main 维护 Thread SSE。
- `uploadAttachment` 使用明确的二进制 preload bridge。
- Renderer 不使用 SWE app-server transport；架构检查禁止重新引入该路径。

### 已迁移的双协议能力

| 能力 | Renderer / 第一方 REST | SWE adapter | 共享业务所有者 |
| --- | --- | --- | --- |
| `deleteThread` | `DELETE /v1/threads/:id` | `thread/delete` | `thread-operations.ts` |
| Agent Review | [`POST /v1/features/desktop-review/threads/:threadId/reviews`](../../packages/features/review/src/contracts/operations.ts) | `review/start` | `@setsuna-desktop/feature-review` 的 `ReviewControl` |

Review 的目标、只读策略和模型设置由 Review Feature 负责；Core 执行通用轮次并持久化事件。旧 `POST /v1/threads/:id/reviews`、SWE `review/start`、app-server 的 `review_model` 和 Core 配置中的 `taskModels.review` 都由同一份 Review 实现解释。Review 设置损坏时，兼容读取省略该投影。写入 Review 和 Core 配置需分成两个请求，避免跨文件部分提交。

| 业务 | 桌面界面调用 | 其他客户端与兼容入口 |
| --- | --- | --- |
| Hook 管理 | Plugin Management 的 `/v1/features/plugin-management/hooks/*` | `GET /v1/hooks` 和 SWE `hooks/list` 共用 discovery，返回各自协议要求的元数据。 |
| MCP | MCP Feature 的 `/v1/features/mcp/*` | 见下表。 |
| Skill 管理 | Skills Feature 的 `/v1/features/skills/*` | SWE 的 `skills/list`、`skills/config/write` 和 `skills/extraRoots/set` 复用 `SkillsControl`，并保留 `skills/changed` 通知。 |
| Goal | `GET/PATCH/DELETE /v1/features/goal/threads/:threadId/state` | SWE 的 `thread/goal/set` 和 `thread/goal/clear` 委托给 `GoalControl`。 |
| 创建侧聊 | `POST /v1/features/side-conversation/threads/:parentThreadId` | 侧聊使用独立快照，后续读写、SSE 和删除使用普通线程接口。被取消后迟到的创建结果由侧聊服务清理。 |
| 后台 shell 进程 | Runtime Activity 的 `GET /v1/features/runtime-activity/services/:threadId` 和 `DELETE /v1/features/runtime-activity/services/:threadId/:processId` | 当前会话和全局运行中心共享该操作。实际进程由 pc-local 管理。 |

MCP 仍提供以下兼容操作。两种协议的请求最终都进入 `capability-operations.ts`。

| 操作 | 兼容 REST | SWE 方法 |
| --- | --- | --- |
| 读服务器状态 | `GET /v1/mcp/statuses` | `mcpServerStatus/list` |
| 读资源 | `POST /v1/mcp/resources/read` | `mcpServer/resource/read` |
| 调用工具 | `POST /v1/mcp/tools/call` | `mcpServer/tool/call` |

### 双协议能力的准入规则

| 消费者 | 应使用的 adapter | 是否需要共享 use case |
| --- | --- | --- |
| 仅 renderer | Runtime REST/SSE | 否；直接调用现有 domain port/AgentLoop facade 即可 |
| 仅 SWE client | App-server RPC/SSE | 否；只要不把业务真源放进协议 mapper |
| renderer 与 SWE 都需要 | 两个 adapter 各自映射 | 是；业务行为只能实现一次 |
| Electron 系统能力 | preload/main narrow bridge | 视是否同时属于 runtime 业务而定 |

判断顺序：

1. 谁是真实消费者。
2. 行为是 query、command、stream 还是桌面系统能力。
3. 业务状态真源属于 event log、store、AgentLoop 还是 Electron main。
4. 是否有取消、审批、恢复、连接级 capability 或事务语义。
5. 最后才选择 transport 和 DTO。

## Core RuntimeEvent 与 Feature Event 投影边界

封闭的 Core `RuntimeEvent` 的完整去向由 [事件投影清单](../../packages/contracts/src/event-projections/dispositions.ts)的穷尽记录定义。

| 消费者 | 显式动作 | 作用 |
| --- | --- | --- |
| Thread snapshot | `project` / `ignore(reason)` | 维护可重放的线程状态 |
| SWE notification | `project` / `ignore(reason)` | 映射兼容协议通知 |
| Activity list | `include` / `ignore(reason)` | 选择高层运行活动 |

`project` 表示消费者明确拥有该事件类型，但具体 payload 仍可能合法地产生空通知。`RUNTIME_EVENT_TYPES` 与三个 disposition record 由 TypeScript 校验完整键集合；thread reducer 和 SWE mapper 还使用 ignore type guard 与 `never` fallback，防止新增事件静默落空。

Feature 持久状态使用 opaque `feature.event` envelope。Core 只持久化、排序、转发并推进全局 `seq`，不解析 Feature payload；所属 Feature 的 runtime projection 用 codec/migration/reducer 从固定 durable high-water 重放。Renderer 只在 Core 接受事件或 resync 后重读 typed snapshot，不维护 live payload reducer。历史 Goal 事件仍可读取，但不属于可写 `CoreRuntimeEvent`。

### 显式边界

Thread snapshot：

- `thread.deleted`：持久化 snapshot 在 lifecycle event 发布前已经删除。
- `reasoning.summary_part_added`：只表达 segment 边界，不携带新的 snapshot 数据。
- `runtime.warning`：保留在 append-only event 和 activity 历史，不重写线程状态。

SWE notification：

- Thread metadata、memory mode 和 context clear 通过 `thread/read` 获取当前状态，不新增 live notification。
- Queued input 是第一方 runtime API 状态，不进入 SWE notification。
- Message update/delete/truncate 没有对应 SWE live notification；历史读取仍返回当前投影。
- Hook lifecycle 的结果通过 item/turn 事件体现；协作任务账本由第一方 runtime 持有；runtime warning 保留在事件日志。

Activity list：

- 只包含 context、turn、tool/Hook、approval、collaboration 和 runtime 终态等高层事件。
- Conversation、stream delta、tool preview/output 和 model telemetry 由各自 UI 投影展示，不重复进入 activity。

## 变更扩散检查模板

每个新能力在评审描述中填写：

| 问题 | 说明 |
| --- | --- |
| 消费者 | renderer、SWE、Electron main、Agent 内部或多个 |
| 业务所有者 | use case、AgentLoop coordinator、port/store、main service |
| Transport | REST、Thread SSE、app-server RPC/SSE、IPC |
| 真源 | RuntimeEvent、独立 store、连接 session、UI transient state |
| Projection | thread、activity、SWE、checkpoint/legacy |
| 风险语义 | 取消、审批、重试、并发、恢复、路径/凭据 |
| 验证 | pure reducer、adapter、integration、renderer helper/component |

以下情况必须说明原因：

- 同时新增 REST 和 app-server method。
- 新增持久化事件但不修改某个 projection。
- 修改 renderer feature 时需要理解 app-server capability。
- transport adapter 直接访问三个以上 store/manager 来完成一个事务。
- UI 临时状态进入 contracts 或 runtime store。

## 更新规则

- Core 新增 `DesktopRuntimeClient` 方法时更新 contract、adapter 和真实消费者；Feature operation 必须进入 Feature typed client，不扩充统一 client。
- 新增 `RuntimeEventType` 时更新编译期 disposition；本文只在投影边界或不变量变化时更新。
- 协议迁移完成后保留历史决策，但删除已经失效的“当前实现”描述和数字。
- 详细成员、事件和请求类型始终以 contracts 与对应 adapter 源码为准。
