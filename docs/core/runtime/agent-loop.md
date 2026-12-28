# Agent Loop 如何完成一轮对话

用户点一次发送，runtime 可能要调用模型好几次。第一次模型要求读文件，下一次根据工具结果继续作答，这些步骤都属于同一个 `turn`。本页从普通问答讲起，再查取消、排队和后台任务。

- 发送之后没有开始执行，查[准入与创建](#1-准入与创建)和[已有活动轮次时如何排队](#queued-input-与-steer)。
- 已经出现工具请求，却一直没有结果，查[工具调用与审批](#5-tool-loop)。
- 切走会话或点击停止后状态异常，查[取消与终态](#cancel-与终态)。界面漏收已保存的结果，查[事件顺序与恢复](../../architecture/runtime-flows.md#顺序和恢复)。

执行入口在 [AgentLoop](../../../packages/desktop-runtime/src/loop/core/agent-loop.ts)。模型接入、工具路由和存储分别由对应模块负责。

## 从一条提问到多次模型请求

例如你问「README 写的启动命令在 package.json 里还存在吗」。这里有三种不同的计数。

| 单位 | 这次提问里发生了什么 |
| --- | --- |
| 对话（thread） | 保留这个项目中的前后文。你以后还可以在同一条对话里追问。 |
| 执行轮次（turn） | 这次发送启动一轮工作。一轮包含多次模型请求、工具调用和过程说明，直到正常完成、取消或失败。 |
| 模型步骤（step） | 模型基于当下可见的材料回答一次。它可能一次提出读取两个文件，也可能先读 README，再决定还要检查哪个脚本。 |

```mermaid
flowchart TD
    A["收到用户消息"] --> B{"当前对话有任务在执行吗"}
    B -->|有| C["普通消息先排队"]
    B -->|没有| D["建立本轮任务并保存开始事件"]
    C -->|轮到该消息| D
    D --> E["汇入新输入、子结果并构建上下文"]
    E --> F["模型生成文字或工具请求"]
    F --> G{"需要调用工具吗"}
    G -->|是| H["检查权限、执行并记录结果"]
    H --> E
    G -->|否| I{"还有输入或工作需要处理吗"}
    I -->|有| E
    I -->|没有| J["保存最终答复和完成事件"]
```

图中展示正常执行路径。比如模型一次要求读取两个文件，工具都返回后，再一次模型请求就可能给出结论。若第一次读取失败，模型能看到失败结果，并可能重新确认路径。判断实际做了什么，要看工具记录和最终答复，不能只数界面里出现了几段文字。

## 为什么模型回答后还会继续

[每轮执行器](../../../packages/desktop-runtime/src/loop/core/runtime-agent-turn-runner.ts)处理完模型流后，依次检查以下条件。命中需要继续的分支时，当前文字可以保留为过程说明，新的材料进入下一次模型请求。

1. **模型需要工具。** 例如尚未看到 `package.json`。工具返回后，重新组装上下文。
2. **有新输入。** 主动插入本轮的用户补充或邮箱消息可能在生成文字期间到达。普通排队的下一条消息仍等待自己的轮次。
3. **还有子任务。** 先收取已完成的结果，必要时等待剩余任务。详见[子代理怎样交回结果](../../architecture/subagents.md#主代理何时等待)。
4. **完成条件还没满足。** 目标验收有缺口，或停止 Hook 要求继续工作时，运行时把原因交回模型。[目标验收](../../guide/conversation-modes.md#为什么目标完成前还要验收)与[插件 Hook](tools-and-capabilities.md#hooks)有各自的判断依据。
5. **收尾期间又有补充。** 结束前会再读一次邮箱和引导消息，避免最后一次检查期间到达的输入被遗漏。

一次模型请求结束后仍可在同一轮继续采样。目标模式还可以在一轮正常完成后启动**新一轮**。自动化又有独立的日历调度。三种情况的停止条件不同。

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

每次采样前会核对上下文预算。需要压缩时，runtime 保留用户要求和完整工具调用关系，只有新窗口通过校验后才安装。后台候选也在这个边界安装。[上下文的组成](context-and-environment.md#sampling-context-builder) · [压缩与恢复](context-and-environment.md#context-compaction)

### 4. Model stream

Sampler 发布：

- Assistant message/item start。
- Text/reasoning/commentary/final delta。
- Tool call preview/completion。
- Usage。
- Provider metadata。

Stream publisher 把可见状态转成 runtime events；provider raw event 不直接落进 thread。

### 5. Tool loop

模型应在同一次响应中发出进度说明和结构化调用。只有预览或一段文字时，运行时不会推断要执行的命令。若结束原因为 `toolUse` 却没有完整调用，且本轮没有新输入、当前允许调用工具，运行时保留已完成操作的结果，在同一轮要求模型补发一次。再次缺失会明确失败。普通 `stop` 文字回答不会触发补发。[诊断日志](../../features/diagnostics.md)可以区分模型返回、解析和工具启动三个阶段。

如果模型请求工具：

1. `RuntimeToolCallExecutor` 交给 router/orchestrator。
2. 执行 policy、preview、approval、sandbox/permission。
3. 发布 tool run start/output/complete。
4. 把 tool result 添加到模型上下文。
5. 在安全检查点 drain steer。
6. 开始下一次 sampling。

每轮可多次往返模型与工具，直到模型给出最终答复、用户取消、hook 阻断或出现供应商或资源错误。工具结果已返回但模型没有继续时，可以沿[工具调用链](tools-and-capabilities.md#loop-tool-pipeline)检查审批和执行记录。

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

成功时，[RuntimeTurnFinalizer](../../../packages/desktop-runtime/src/loop/lifecycle/runtime-turn-finalizer.ts) 依次完成助手消息、发布审查退出消息（如适用）、保存用户明确要求记住的信息，再写入 `turn.completed`。该事件携带本轮已取得的用量。被动记忆抽取在事件持久化后才进后台队列。

自动标题在符合条件的轮次开始时另行生成。主回答完成时无需等待标题结果。[标题的生成与覆盖](#title)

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

普通消息点「立即发送」后，可以在仍接收输入的普通轮次或目标轮次变成引导消息（steer）。排队的目标保持独立轮次。详见[发送队列的使用方法](../../guide/README.md#执行过程中补充要求)和[队列状态机](../../designs/current/queued-turn-inputs.md)。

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

先看[委派任务、传话、等待与交付](../../architecture/subagents.md)，再沿下面的调用边界找实现。[子代理使用指南](../../guide/subagents.md)说明如何指定角色、补充要求和中断任务。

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

## 从故障找实现

| 现象 | 先查的边界 |
| --- | --- |
| 轮次已接受，模型没有继续生成 | [执行循环](../../../packages/desktop-runtime/src/loop/core/runtime-agent-turn-runner.ts)；采样前的配置、历史与工具见[上下文组装](context-and-environment.md)。 |
| 工具已经返回，后续请求出现调用顺序错误 | [模型消息排序](../../../packages/desktop-runtime/src/loop/core/runtime-model-message-order.ts)，核对工具调用与结果是否属于同一次模型事务。 |
| 普通发送入队后停住，或取回时发生竞态 | [队列协调器](../../../packages/desktop-runtime/src/loop/lifecycle/runtime-queued-turn-coordinator.ts)；输入状态转移见[发送队列设计](../../designs/current/queued-turn-inputs.md)。 |
| 停止后仍有一条迟到的完成通知 | 分别检查[取消与失败](../../../packages/desktop-runtime/src/loop/lifecycle/runtime-turn-termination-coordinator.ts)、[正常收尾](../../../packages/desktop-runtime/src/loop/lifecycle/runtime-turn-finalizer.ts)及[事件写入](../../../packages/desktop-runtime/src/loop/lifecycle/runtime-event-writer.ts)。 |

Goal 和协作的调度通过窄接口接入此循环，持久状态及恢复规则由[对应 Feature](../../features/agent-state.md)维护。[Agent loop 集成场景](../../../packages/desktop-runtime/test/integration/agent-loop/)覆盖真实的采样、工具、取消与恢复顺序。
