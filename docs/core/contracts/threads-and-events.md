# 对话、消息与事件回放

源码：

- `packages/contracts/src/threads.ts`
- `packages/contracts/src/events.ts`
- `packages/contracts/src/event-projections/dispositions.ts`
- `packages/contracts/src/thread-events.ts`
- `packages/contracts/src/thread-event-projection.ts`
- `packages/contracts/src/message-metadata.ts`

线程状态使用 append-only event 作为持久化真源。Runtime、store 和 renderer 共享同一套投影语义。

## 核心模型

假设你重开一条已完成的对话。侧栏只需要标题和最近状态，聊天区要还原消息、工具和审批，后续模型请求还要遵循原协议的调用与结果配对。三者读取同一组已保存事件，各自组装所需的视图。[事件怎样保存和补发](../../architecture/runtime-flows.md#顺序和恢复)

### `RuntimeThreadSummary`

用于 sidebar/list：

- ID、title、project、created/updated。
- Archived。
- Active turn / task 摘要。
- Last sequence。
- Memory mode 等列表需要的信息；Feature 私有状态不进入 summary。

Summary 不包含完整 messages，避免列表接口加载所有 transcript。

列表查询实时附加 `activeTurnId` 和 `activeTurnState`（运行、等待审批、等待输入），不写入持久事件。等待状态只取当前 turn 的待处理人工审批或输入请求，自动审批不算等待用户；无活动 turn 时不查询审批。Renderer 复用既有摘要轮询。

项目归档会归档其对话并隐藏项目。恢复一条归档对话时，同时恢复仍存在的所属项目，保留项目身份和其他对话的归档状态；旧版遗留的已移除项目则清除对话归属。移除项目先通过各线程的 mutation 边界清除 `projectId` 并发布 `thread.updated`，保留历史、归档状态和独立 `workspaceId`，最后删除项目记录；活动 turn 会阻止移除，中途失败仍保留项目供重试。Renderer 恢复对话后刷新项目列表。

### `RuntimeThread`

Full snapshot 通常包含：

- Summary 字段。
- `messages`。
- `lastSeq`。
- Context compaction 状态。
- 尚未进入 transcript 的 `queuedTurnInputs`。
- Review、active task 等 Core 投影状态；Goal 等 Feature 私有状态通过独立 query 获取。

它是 reducer checkpoint，不是可以绕过 event 任意写回的对象。

### `RuntimeMessage`

关键维度：

- `role` 标明来源，可取 `system`、`developer`、`user`、`assistant` 或 `tool`。
- `visibility` 可省略。显式设置为 `transcript` 时只保留在记录中，设为 `model` 时只供模型使用。
- `status` 可取 `streaming`、`complete` 或 `error`。
- `turnId`：关联同一轮输入、assistant 和工具。
- `inputKind` 区分普通输入、Goal、审查和子代理任务。普通消息可省略该字段。
- Attachments。
- Tool calls / tool results。
- Provider metadata。
- Context compaction / review 等特殊语义。

一轮可以有多条 assistant message；message 不等于 UI display item。

`MessageDeleteInput.scope` 缺省为精确消息删除；聊天入口使用 `turns`，store 根据完整持久化历史解析所选问答，再把消息 ID 写入 `messages.deleted`。可见提问是问答边界，执行 `turnId` 用来归属插入指引和无提问的运行；重新生成、自动续写即使换了执行 ID，也仍归属原始提问。旧格式沿用可见提问边界，不能从当前分页猜测完整删除范围。
`messages.truncated.removedMessageIds` 是截断投影的删除真源，锚点仅供缺少清单的旧事件兼容。前端分页缓存收到历史变更后失效；序号连续也不能替代一次用于恢复分页窗口的快照读取。

旧版本写入的 `planMode` 消息与 `message.plan_mode_updated` 事件仍保留读取投影兼容，但不再作为可创建、确认或执行的运行模式。

### `RuntimeToolRun`

Tool run 是 UI/审计投影，包含：

- Tool call identity。
- `status` 区分等待审批（`pending_approval`）、运行（`running`）以及四种终态（`success`、`error`、`rejected`、`cancelled`）。
- Output delta 与结构化 result。
- Approval / elicitation / user input。
- File changes/preview。

模型上下文中的 tool result 与 UI tool run 有联系，但不是同一数据结构。

## Core RuntimeEvent 与 StoredThreadEvent

每条事件包含：

- `id`
- `seq`
- `threadId`
- 可选 `turnId`
- `createdAt`
- `type`
- 对应 `payload`

`RuntimeEvent` 是封闭且穷尽的 Core union。`StoredThreadEvent` 还允许 opaque `feature.event` envelope，以及只读历史兼容事件；Feature payload 不进入 Core reducer。Core 常见类别：

- Thread create/update/delete/archive/metadata。
- Memory mode、context clear/compact。
- Turn start/complete/cancel。
- Queued input create/update/reorder/delete。
- Message create/delta/update/complete/delete/truncate。
- Tool start/output delta/complete。
- Approval request/resolve。
- Runtime error。

准确 Core variant 以 `events.ts` 的 `CoreRuntimeEvent` union 为准。Goal 当前状态使用 `goal/goal.state-replaced@1`，由 Goal package 的 codec、migration 和 reducer 拥有；旧 Goal 事件只能由兼容 decoder 读取。

### 投影 disposition

每个 `RuntimeEventType` 对 thread snapshot、SWE notification 和 activity list 都有编译期穷尽去向。完整清单由
`packages/contracts/src/event-projections/dispositions.ts` 持有，文档不复制会随事件增长而漂移的数量。

`project` 表示对应 reducer/mapper 明确拥有该类型，不保证每个 payload 都产生可见输出。Thread reducer 和 SWE mapper 的默认路径使用 `never` 检查；新增事件不能再静默落空。投影选择规则与边界见 [Runtime 边界与事件去向](../../architecture/runtime-boundary-matrix.md)。

## Sequence 不变量

- `seq` 由 `ThreadStore.appendEvent()` 在线程内分配。
- `(threadId, seq)` 唯一。
- Event ID 全局唯一。
- Writer 先持久化，再发布 event bus。
- Renderer 只应用 `seq > lastSeq`。
- SSE reconnect 使用 `sinceSeq`。
- `RuntimeEventBatch.resync` 先原子替换 canonical thread snapshot，再应用同 batch 后续事件。
- 旧 streaming delta 可以在 checkpoint 后移入压缩 archive；完整事件仍可重放，
  `retainedFromSeq` 前的热路径续订必须走 snapshot resync。
- Snapshot checkpoint 的 `snapshotSeq` 不能超过已持久化 event tail。

Sequence 是恢复顺序，不是跨线程全局时间。

## Reducer

`applyRuntimeEventToThread()` 必须满足：

- 同一个 snapshot + event 得到确定结果。
- 不读取 wall clock、文件系统或网络。
- 对 event payload 做必要 normalize。
- 删除/截断后不留下悬挂 projection。
- Queue 消费等多字段变化在一个 event 投影中原子完成。
- 旧 snapshot 缺少 additive 字段时给稳定 default。
- 使用 copy-on-write：只复制事件实际修改的数组和记录，未变化 message/turn/domain 保留引用身份。

`thread-event-projection.ts` 放细分 helper，`event-projections/thread-event-draft.ts` 管理 copy-on-write 所有权，避免主 switch 继续膨胀或把可变引用写回输入 snapshot。

## Queued turn input

队列项由事件持久化：

```text
turn.input_queued
turn.input_updated
turn.inputs_reordered
turn.input_deleted
```

普通项在真实用户 `message.created` 带 `queuedInputId` 时被原子消费。

Goal 项在同一存储批次中写入两条职责明确的记录：

- Core `message.created` 携带 `queuedInputId` 和可见 Goal 用户消息，负责消费队列；
- Feature `goal.state-replaced@1` 携带 Goal 状态，并与前者共享真实 `turnId`。

批次提交保证队列消费、可见消息和 Goal 建立不出现部分写；Core 与 Feature 各自只投影自己拥有的语义。

Goal 的附件、Skill、thinking 等放在 Feature-owned `Goal.execution`，后续 continuation 复用既有 execution，不重复持久化大附件。

完整状态机见 [Active turn 发送队列](../../designs/current/queued-turn-inputs.md)。

## Context compaction

压缩后：

- 被压缩旧消息仍保留给用户查看。
- 其 `visibility` 降为 transcript-only，不进入新模型请求。
- 新增 portable summary message。
- Native provider replacement items 放在受校验 metadata 中。
- Compaction lifecycle 和 notice 通过事件投影。

新 `thread.context_compacted` 事件的 `sourceMessageIds` 指定捕获的活跃历史覆盖范围。
投影只替换该范围，完整保留生成期间追加的后缀；旧事件缺少该字段时沿用整窗口替换语义。
存储层先校验源历史指纹、检查点身份和改写序号，拒绝过期候选后不写入该事件。

`thread.context_usage_calibrated` 保存匹配模型/连接与历史前缀的 input usage 校准基线，
用于跨 turn 和重启后的窗口估算；它不增加聊天活动项或 SWE 通知。压缩替换窗口时清除旧基线。
基线中的哈希和 ID 是恢复投影数据，不能代替计费账本，也不保存凭据或请求正文。

Reducer 不能删除用户历史来模拟压缩。

## Delete、truncate 与 regenerate

- Message update/delete 使用持久化 message ID。
- Truncate 表达从某个历史边界移除后续模型状态。
- Regenerate 先截断，再创建新 turn。
- Renderer 的 display folding 不能改变 runtime 操作的 ID。
- Debug event replay 还要以当前 snapshot 为边界，不能把已删消息重新显示。

## 从消息创建对话分支

- 新对话的工作位置可选“本地”“新建本地工作树”或所属项目的现有工作树，选择保留在草稿中。首次发送时，`POST /v1/threads` 通过 `workspaceMode` 使用本地目录或创建工作树，通过 `existingWorktreeId` 复用 Git 已登记的检出。Runtime 在保存对话前重新核对项目归属和目录。创建或保存失败时清理本次新建的工作树。
- `POST /v1/threads/:id/fork` 接收 `ForkThreadInput`：持久化的 `messageId`（含该条）和 `target: workspace | worktree`。
- Renderer 的合并回复使用最后一条所属消息的 ID；runtime 从完整历史取边界，不受前端分页影响。压缩过的历史通过事件投影恢复当时模型窗口，避免丢失旧上下文或带入后续摘要。
- 正式分叉显式启用历史复制，保留创建与压缩事件的先后顺序及历史模型摘要；遇到清空上下文事件时丢弃此前的复制历史。分支再次从压缩前的消息创建分支时仍能恢复可见性，不依赖源对话继续存在。侧聊仅按传入快照及其可见性复制，不重放源对话压缩事件。
- 新对话记录 `forkedFromId`，继承模型绑定和 memory mode；不带入待发送队列或正在运行的任务。源对话保持不变，正在执行或压缩时拒绝创建。
- 当前工作区分支继承项目；无本地目录的对话沿用各对话独立临时工作区的规则。附件和工具结果独立保留，生成图片复制为新资产。
- 新工作树从当前 HEAD 创建并保持 detached HEAD，复制当前已落盘的暂存、未暂存及未忽略的新文件，不改变源分支或暂存区。对话概览显示工作树的检出目录名，悬停可查看完整路径。界面和本机 Git 操作均禁止在链接工作树中切换或创建并检出分支。文件状态不回退到历史消息时间点；含 submodule 的仓库暂不支持。
- Git 补丁显式禁用颜色，并按原始字节传递，避免用户颜色设置或非 UTF-8 文本破坏复制结果。
- 应用创建的工作树默认保存在 runtime 的 `worktrees/` 中，也可使用项目设置中的工作树根目录。对话通过 `thread.created.workspaceId` 绑定工作树，继续归属原项目。文件操作、终端、review 与后续执行使用该工作树。再次在当前工作区 fork、侧聊和协作子对话继承绑定。
- 工作树目录映射独立持久化，项目位于仓库子目录时保留相对目录。失败时回滚本次创建的对话、目录映射和工作树；成功后不会随对话删除而清理文件。
- 列表摘要返回 `workspaceId`，侧栏标题和 hover 卡片据此显示工作树角标；SQLite 使用独立摘要列，避免列表刷新读取完整历史。
- 工作树目录或映射丢失时，前端不再向文件、审查和终端提供失效路径；进入对话不弹提示，发送前重新检查，缺失时拦截发送并提示切换到所属项目，保留草稿和附件。用户点击后以 `PATCH /v1/threads/:id` 的 `workspaceId: null` 解除绑定；运行中的任务或不可用的项目目录会阻止切换。`thread.updated` 持久记录清除操作，重放和列表摘要保持一致，消息历史保留。

## Protocol-aware history

Portable semantic history仍是 `RuntimeMessage[]`。`providerMetadata` 只是可选增强：

- 新写入使用 v3 metadata，带 provider ID/kind/model、endpoint fingerprint 与 replay blocks；v2 仅保留只读兼容。
- Semantic fingerprint 绑定最终 portable message。
- Provider/context 任一不匹配即回退 semantic conversion。
- 三种受支持协议都经 Model Provider Feature 转换，允许保留各自支持的 text/thinking/tool-call 签名与 ID。
- Anthropic 的 signed/redacted thinking 和 Responses 的 native replay/compaction 仍受同一 source 与 semantic fingerprint 边界约束。
- 不认识、超限或部分无法安全保存时整包省略。

`item.started/delta/completed` 等流 UI 事件不构成第二套模型历史。

## RuntimeDebugTrace 不是 RuntimeEvent

Debug trace 由 `packages/features/conversation-debug/src/contracts/` 定义，不属于 Core contracts。它：

- 不进入 reducer。
- 不写 SQLite。
- 不走 thread SSE。
- 使用独立 D# sequence。
- 通过 `afterEventSeq` 锚定最近 E#。

需要观察内部 replay/compaction 选择或 stream pipeline 合并率但不改变用户线程协议时，使用 debug trace，不新增 event variant。`stream.pipeline.summary` 在 turn 终态记录收到/持久化的事件与字符数、合并数、flush 次数和缓冲峰值，作为后续流式性能改动的同口径基线。

## 新增 event 的检查表

1. `events.ts` 的 `RUNTIME_EVENT_TYPES` 和 union 新增严格 payload。
2. 三个 disposition 逐项选择 project/include 或带原因的 ignore。
3. `thread-events.ts` / projection helper 更新，或确认由 thread ignore guard 接收。
4. 对应的 `thread-events.*.test.ts` 覆盖初始、重复/边界、tool run、queued input 和旧 snapshot。
5. Runtime 通过 `RuntimeEventWriter` 发出。
6. Store recovery/checkpoint 行为不变或明确迁移。
7. Renderer display 与 SWE mapper 按 disposition 更新。
8. SSE reconnect 与 delete/truncate 场景验证。

## 测试真源

首先运行 `packages/contracts/test/thread-events.*.test.ts` 中与事件域最相关的文件。然后按改动补：

- `packages/desktop-runtime/test/loop/lifecycle/runtime-event-writer.test.ts`
- Runtime AgentLoop integration。
- `packages/desktop-runtime/test/adapters/store/sqlite-thread-store.test.ts`
- `apps/desktop/renderer/test/unit/services/runtime-client/runtimeThreadState.test.ts`
- Chat display/timeline tests。
