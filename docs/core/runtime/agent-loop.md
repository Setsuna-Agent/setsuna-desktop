# 一轮 Agent 对话怎样执行

用户点一次发送，runtime 可能要调用模型好几次。第一次模型要求读文件，下一次根据工具结果继续作答，这些步骤都属于同一个 `turn`。本页从普通问答讲起，再查取消、排队和后台任务。

- 发送之后没有开始执行，查[准入与创建](#1-准入与创建)和[已有活动轮次时如何排队](#queued-input-与-steer)。
- 已经出现工具请求，却一直没有结果，查[工具调用与审批](#5-tool-loop)。
- 切走会话或点击停止后状态异常，查[取消与终态](#cancel-与终态)。界面漏收已保存的结果，查[事件顺序与恢复](../../architecture/runtime-flows.md#顺序和恢复)。

执行入口在 [AgentLoop](../../../packages/desktop-runtime/src/loop/core/agent-loop.ts)。模型接入、工具路由和存储分别由对应模块负责。

## 一次普通 turn

### 1. 准入与创建

`startTurn()`：

- 检查 shutdown/data migration。
- 验证 thread 和 input。
- 认领附件。
- 如果已有 active task，转持久化 queue 并返回 `queued` 成功。
- 否则用 `RuntimeTurnRunFactory` 创建 run，登记到 task registry。
- 异步执行并立即返回 turn ID。

`sendTurn()` 用于测试或需要等待完整结果的命令式调用。

### 2. 写初始事件

Run 写入：

- `turn.started`
- 可见用户 `message.created`
- 必要的 goal/review/collaboration 状态

所有事件通过 `RuntimeEventWriter`，保证 store append 成功后再 event bus publish。

### 3. Sampling context

每个模型 step 都重新捕获：

- Runtime config 和当前 task model。
- 同一份 `RuntimeEnvironment`。
- Project workflow/instructions。
- Memory、Skills、MCP 和 tools。
- 压缩后的 portable history。
- Provider native replay compatibility。
- Approval/permission/world-state snapshot。

详情见 [上下文与环境](context-and-environment.md)。

### 4. Model stream

Sampler 发布：

- Assistant message/item start。
- Text/reasoning/commentary/final delta。
- Tool call preview/completion。
- Usage。
- Provider metadata。

Stream publisher 把可见状态转成 runtime events；provider raw event 不直接落进 thread。

### 5. Tool loop

如果模型请求工具：

1. `RuntimeToolCallExecutor` 交给 router/orchestrator。
2. 执行 policy、preview、approval、sandbox/permission。
3. 发布 tool run start/output/complete。
4. 把 tool result 添加到模型上下文。
5. 在安全检查点 drain steer。
6. 开始下一次 sampling。

工具链不按固定调用次数硬截断；直到模型正常结束、取消、hook 阻断或 provider/resource 错误。每次 sampling 前仍可因上下文边界触发压缩。

压缩交接由 `context-compaction-summary.ts` 构造和校验：保留已完成进度、结论与证据、
剩余缺口及下一步；旧摘要不再按普通工具结果截短。当前 turn 的用户请求和修正在有界预算内
保留原文，工具调用/结果仍按完整事务切分。最终交接文本最多约 16384 tokens，同时受保留
上下文后的剩余空间约束。`context-compaction-request.ts` 单独按实际摘要模型的上下文窗口、
完整摘要输入和模型输出上限计算生成预算；生成预算包含思考，不与最终摘要长度共用上限。
手动和自动压缩复用同一流程，按当前任务模型预留续跑输出及摘要包装空间；最新文本输入与
固定消息合计超出保留预算时，可将该输入纳入摘要。可用摘要空间不足 256 tokens，或完整
单个不可拆分的图片输入无法装入摘要模型窗口时，在模型调用前失败并保留原历史；长文本完整分批处理。
摘要使用普通交接文本，无需 JSON；仅完整结束、非空且不超长的摘要可替换历史。
仅残缺或非法摘要重试一次；鉴权与传输失败不会触发额外生成。失败保留原历史。
每次摘要或原生压缩调用结束时独立发布 `token.count`，统一模型 adapter 写入 UsageRecorder；截断、取消或
最终压缩提交失败都不丢弃供应商已返回的用量，同一调用的重复 usage 通知只结算一次。

显式配置摘要任务模型时只调用该模型。否则优先尝试 Responses V2 原生压缩；仅明确不支持协议、
context overflow 或有效结果不能满足目标窗口时转入可移植交接，其他失败不能静默降级。原生检查点通过
`nativeSourceMessageIds` 引用已有 transcript 中的原文；Contracts 的 `event-projections/native-compaction.ts`
在模型、供应商、端点或语义不兼容时先恢复原文，再检查预算和组织请求。恢复可递归展开多次
压缩，缺失原文时明确失败。无法保留原文的临时 model-only 消息使用文本摘要路径。
侧聊复制前递归展开原生检查点，把原文作为独立的 model-only 快照交接，再按侧聊窗口压缩。

后台预计算复用同一候选流程，并且只在 sampling 边界安装。软阈值不阻塞当前回答，硬阈值复用已有生成；
轮次结束后可继续生成，Goal 的计量结算会等待属于该轮的 usage，避免提前推进计量水位。
配置、取消、删除、迁移和关闭边界见[上下文与环境](context-and-environment.md#后台预计算)。
删除和截断事件在共享投影中移除受影响的原生检查点，恢复剩余有效原文；不能仅剪掉引用 ID
而继续回放含有已删除内容的 opaque 状态。无关检查点与其归档原文保持不变。

`ContextTokenCalibration` 用最近一次请求的供应商 input usage 补足本地估算的低估部分，
新增消息和新加载的工具继续独立估算；cached input 和账单累计 total 不额外计入。
模型/供应商变化或新的压缩摘要会使旧基准失效。压缩触发和采样快照使用同一预算口径，
输出预留只计算一次；这仍是保守估算，不承诺与供应商 tokenizer 完全一致。

#### 自动审批审查

“替我审批”保持既有 policy、sandbox、filesystem、network 和 hook 边界，只替代原本等待用户回答的交互审批：

- `packages/features/approval-review/` 通过可选 control capability 发起无工具、低温、结构化的独立模型请求；专用模型保存在 Feature settings，未配置或引用失效时跟随当前对话模型。
- Reviewer 接收精确工具参数和紧凑的可见对话记录。用户原话与 runtime 验证过的 `request_user_input` 回答作为可建立授权的可信证据单独传递；assistant、其他 tool output、文件内容和审批理由只能用于判断风险，不能扩大用户授权。精确参数仅存在于本次调用内，不写入 thread event；持久化审计只包含 reviewer、来源、风险、授权判断、理由和模型标识。
- Reviewer 先分别判断 `riskLevel` 与 `userAuthorization`，再按矩阵决策：低/中风险默认允许，高风险仅在授权至少为中且范围明确时允许，严重风险始终拒绝。`require_escalated`、`sudo`、工作区外路径或危险命令名本身不直接决定风险，必须判断精确目标和副作用。
- 允许只批准当前这一项精确操作，不创建 session/persistent grant，也不能放宽确定性的安全策略。
- 无沙箱 shell 进程的空 stdin 轮询仍按只读处理；任何非空 stdin 都作为新的精确动作重新审批，避免一次批准意外覆盖后续 root/admin shell 命令。
- 明确拒绝会作为不可绕过的工具拒绝返回主 Agent；同一 turn 连续拒绝 3 次或最近 50 次中拒绝 10 次时中止 turn，避免改写命令反复试探。
- 超时、无效结构化输出、模型或配置故障均先记录失败审计，再创建新的人工审批请求；用户输入和 MCP elicitation 始终由用户回答。

外部 API 只能调用 `ApprovalGate.answerApproval()` 回答人工请求；自动请求使用 runtime 内部 resolver，防止 renderer 或 app-server 抢答。

Core 保留 sandbox/policy、人工审批、事件投影和审计 DTO；Feature 只拥有模型判定。Feature 激活失败或 reviewer 返回技术故障时，`tool-approval-lifecycle` 仍必须 fail closed 并转人工确认。

### 6. Finalize

`RuntimeTurnFinalizer` 按固定顺序：

1. 结算累计 usage（只有 provider 返回时才记录）。
2. 完成当前 assistant message。
3. 提交自动标题。
4. 退出 review 等临时状态。
5. 保存本轮显式 memory。
6. 写 `turn.completed`。
7. 排队被动 memory consolidation。

被动 memory 在串行可取消后台队列运行，失败不能把已完成回答改成失败。

## Cancel 与终态

取消可能来自用户、shutdown、delete thread、data migration 或错误恢复。

`RuntimeTurnTerminationCoordinator` 保证：

- 一个 turn 最多一个有效 terminal event。
- Cancel signal 和终态写入串行。
- 迟到的 completed 不覆盖 cancelled/error。
- Aborted streaming message 被结算。
- Queue coordinator 能识别正常完成和异常暂停。

`turn.completed` 只有在正常 finalization 后才表示可自动调度下一个队列项。

## Queued input 与 steer

`RuntimeQueuedTurnCoordinator`：

- 每线程 promise tail 串行操作。
- 最多 20 个持久化队列项。
- 默认 FIFO；显式排序以事件持久化，后续调度遵循新顺序。
- Retrieve 原子取走队列项，返回内容成为普通输入草稿。
- 自动调度隔离旧 run 的迟到结算。
- Cancel/error 后暂停自动发送。

普通 send-now 可在可接收输入的 active normal/goal turn 上转 steer；Goal 不能被改写为 steer。详见 [设计文档](../../designs/current/queued-turn-inputs.md)。

## Goal

`RuntimeGoalCoordinator`：

- 原子建立 goal 与 source message。
- 持久化执行选项：附件、Skill、thinking、source message。
- 按稳定 Goal ID 记录进展、计量、停止原因和安全状态。
- 在当前 goal turn 正常结束后创建 continuation。
- 用户队列优先于自动 continuation。
- Goal 完成/清除后停止；reload、取消、provider 错误和无进展循环进入显式暂停/阻塞状态。

Goal continuation 复用 execution metadata，避免重复保存内联图片。
模型仅在 active Goal 中获得 `get_goal` / `update_goal`，且只能用 `update_goal` 提交 `complete`；
`create_goal` 始终可用但只响应用户显式 Goal 请求。完整状态机和 renderer 控制见
[持久化 Goal 设计](../../designs/current/persistent-goals.md)。

## Collaboration / mailbox

Collaboration 业务由 `packages/features/collaboration` 纵向拥有。Feature 内的
`RuntimeCollaborationCoordinator` 管理协作工具、子任务台账及其生命周期：

- 子线程身份与每次执行分开，执行绑定父轮次；父轮次取消或失败会取消所属子执行。
- 父子双向 mailbox 只投递，不由子代理启动父任务；队列消费通过持久模型消息确认，重启后可恢复。
- `collaboration.task-created` / `collaboration.execution-changed` 是新写事件；旧 status/下划线事件只兼容读取。
- 每次采样前非阻塞地接收已完成子结果，结束前再等待剩余执行；等待由可消费结果或新输入唤醒。终态结果和交付回执一起写入父线程，超长输出按稳定执行引用分页读取。
- renderer 通过 Feature state operation 和全局序号事件流维护任务投影，不从通用 thread snapshot 读取协作私有状态。
- 子代理模型与思考配置在派发时解析并保存；角色指令、Skill 和受管附件引用经现有 turn 工厂进入采样。用户补充、中断、继续和关闭通过 Feature typed action 接入，历史转录仍保持只读。
- 自动审批的父授权上下文由 Collaboration 根据持久执行归属解析；运行时生成的任务描述和邮箱不会因此提升为用户授权。

Agent loop 只消费 `collaboration.control`，并通过 `collaboration.runtime-host` 向 Feature
提供通用 thread、turn、cancel、mailbox 和事件写入能力。协议展示可以通过 app-server
mapper，但实际任务状态仍由 Feature event 表达；child thread 关系和 turn 本身仍属于 Core。
恢复按父线程惰性执行，不阻塞 runtime ready。详细边界、迁移和上下文选择见 [Agent 状态 Feature](../../features/agent-state.md#collaboration)。

## Review

Review turn 分离：

- UI 可见说明。
- 模型 review prompt。
- Review target。

Review Feature 组装 target、语言化 prompt、只读策略和专用模型选择，再把通用的
`ReviewTurnRequest` 交给 Agent loop。Core 复用同一套 turn/tool/context 基础设施，完成或取消后退出 review state。
Feature 未配置专用模型或引用失效时继续跟随当前对话模型；旧 `taskModels.review` 只作为兼容配置入口映射到 Feature settings。

## Title

自动标题只在符合资格的早期 turn 运行：

- 读取最新 config/model。
- 模型生成失败时稳定 fallback。
- 记录独立 usage。
- 手动重命名与迟到自动结果竞争时，手动修改优先。

不要在 renderer 根据首条消息另算一套 title。

## Memory

Memory 业务实现位于 `packages/features/memory/src/runtime/`：

- `runtime-memory-coordinator.ts`：查询、注入、显式保存、后台 consolidation。
- `memory-citation.ts`：模型上下文中的 memory 引用。
- `memory-consolidation-agent.ts`：被动抽取。

Core 不导入这些实现，只依赖 `memory.control`；composition root 通过 `memory.runtime-host` 提供通用 model/thread/event/usage 与 Feature-owned `MemoryStore`。因为 Feature 在 `AgentLoop` 创建后激活，所有长期持有者必须通过 accessor 读取当前 control，不能在构造期捕获 no-op 实例。

Memory mode 与 citation 仍属于 thread/message 持久 contract：前者参与线程生命周期，后者要随历史消息重放。抽取使用 runtime model client，但与主 turn task 分开计量和取消。

## Tool call/result 顺序

发送模型前统一正规化：

- 同一 assistant transaction 的 call ID 唯一。
- 厂商跨轮复用 ID 时，在 model-facing 副本中确定性改为 window-unique wire ID。
- 对应 result 同步改写。
- 可恢复中断补 recovery result。
- N-1 压缩边界 orphan result 可省略并产生 warning。
- 同一 transaction 无法消歧的重复 ID 明确失败，且不执行工具。

这个 normalize 只改变模型请求副本，不回写 portable transcript。

## 不变量

- 所有用户可见 thread 状态由 event 表达。
- Event 先落盘后广播。
- 每线程同时只有一个 active task。
- Queue/goal/collaboration 调度按线程串行。
- Cancel/error 不能自动吞掉队列。
- Usage 不伪造。
- Background memory 不影响主回答终态。
- Delete thread 要等待/取消相关 mutation。
- Shutdown 后不接收新 turn/tool。

## Facade

入口：`loop/core/agent-loop.ts`

公开能力包括：

- Start/send turn。
- Queue/steer/mailbox input。
- Cancel。
- Regenerate。
- Review。
- Goal/collaboration。
- Context clear/compact。
- User shell。
- Thread delete。
- Data migration readiness/shutdown。
- Memory startup extraction。

Facade 负责依赖组装、准入和窄事件桥接。新增横切能力时先寻找所属 coordinator；只有新的顶层 runtime action 才扩展 facade。

## 内置提示词与回复语言

`desktopSettings.interfaceLanguage` 同时选择界面语言和内置模型文案。采样上下文将它传入 `ToolExecutionContext`，各工具 owner 使用 `runtimeText` 就地维护中英文说明，共用参数结构和执行逻辑。基础指令、环境/权限、Skill 引导、工具策略、工具及参数描述按语言生成；MCP/扩展提供方内容、用户的项目规则、Skill 正文和工具结果保留原文。

已选择的语言是默认回复语言；用户在当前请求或 steer 中明确要求另一语言时覆盖。没有保存语言设置的旧配置仍按用户请求和对话历史推断。每次采样末尾保留高权限的回复语言约束，覆盖工具前后说明、进度、工具参数中的用户可见文案和最终答复。设置变化在下一次采样生效，旧对话无需重建；专用 review 优先根据用户请求确定回复语言，调用方提供的语言只作兜底。

## Core 协作者

| 文件 | 职责 |
| --- | --- |
| `runtime-turn-run-factory.ts` | 创建 normal/review/mailbox/regenerate turn run |
| `runtime-agent-turn-runner.ts` | 单 turn 的 sampling/tool 循环 |
| `runtime-sampling-context-builder.ts` | 每步 config/environment/history/tool snapshot |
| `runtime-model-sampler.ts` | 调用 `ModelClient` 与消费 stream |
| `runtime-model-stream-event-publisher.ts` | Assistant/item/delta/tool event |
| `runtime-model-input-guard.ts` | 附件/模型能力校验 |
| `runtime-model-message-order.ts` | Tool call/result transaction 正规化 |
| `runtime-provider-metadata.ts` | 最终 provider metadata 绑定 |
| `runtime-task-model.ts` | 根据 task kind 选择模型 |
| `runtime-usage.ts` | Sampling usage 累计 |
| `runtime-thread-title-generation-host.ts` | 向自动标题 Feature 提供窄模型/事件/usage adapter |
| `model-stream-output.ts` | Stream 输出收集 |
| `runtime-turn-errors.ts` | Cancel/termination error |

## Lifecycle 协作者

| 文件 | 职责 |
| --- | --- |
| `turn-task-registry.ts` | 每线程 active task、取消和完成 |
| `runtime-event-writer.ts` | 事件落盘后发布 |
| `runtime-turn-input-coordinator.ts` | 用户输入、steer、mailbox |
| `runtime-queued-turn-coordinator.ts` | 持久化 FIFO、原子取回、调度 |
| `runtime-compaction-turn-coordinator.ts` | 显式 compaction task |
| `runtime-hook-coordinator.ts` | Session/UserPrompt/Stop/Compact hooks |
| `runtime-turn-finalizer.ts` | Message、Feature title commit、memory、completed；保留 turn usage 投影，不重复写统计明细 |
| `runtime-turn-termination-coordinator.ts` | Cancel/error terminal event 串行化 |
| `runtime-background-task-queue.ts` | 可取消后台任务 |
| `turn-input-queue.ts` | Active turn 内部 steer 队列 |

Goal 与 Collaboration 的 coordinator 分别位于 `packages/features/goal/src/runtime/runtime-goal-coordinator.ts` 和 `packages/features/collaboration/src/runtime/runtime-collaboration-coordinator.ts`，通过窄宿主 capability 接入调度；业务状态和恢复语义见 [Agent 状态 Feature](../../features/agent-state.md)。

## 测试

Integration：`packages/desktop-runtime/test/integration/agent-loop/`

- Turn execution、tool、approval、cancel。
- Queue/steer/collaboration/goal。
- Compaction、history、attachments。
- Memory context/extraction/policy。
- Hooks。
- Permissions/sandbox/network。

单元：`packages/desktop-runtime/test/loop/{core,lifecycle,tools}/` 与 `packages/features/memory/test/runtime/`

共享 harness：`packages/desktop-runtime/test/support/agent-loop/`。

修改 turn 生命周期时，优先增加一个精确 integration 场景，再给可独立协作者补单元测试。
