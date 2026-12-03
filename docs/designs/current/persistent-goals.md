# 持久化 Goal

用户显式创建 Goal 后，runtime 在同一线程内自动推进目标，直到验收通过、用户暂停，或运行条件要求停止。线程中同时只有一个 Goal。创建新目标会替换旧目标并生成新 ID，普通对话继续按单轮请求处理。

## 数据模型

Goal 由 `@setsuna-desktop/feature-goal` 持有，通过 Feature 投影读取。排查恢复或计量问题时关注以下字段：

- `version`、`id`：识别持久化版本和替换边界；旧 Goal 在恢复时补齐。
- `objective`、`status`：当前目标与生命周期状态。
- `tokensUsed`、`timeUsedSeconds`：完成 turn 的累计计量。
- `stopReason`：暂停、取消、reload、provider 限制、runtime 错误或安全保护的结构化原因。
- `safety`：自动轮次数、连续无进展次数和最近进展指纹。
- `execution`：初始附件、Skill、thinking 配置和 source message，供后续续轮复用。

真源是 append-only `feature.event` envelope 中的 `goal/goal.state-replaced@1`；payload 是 `{ goal: Goal | null }`。runtime projection 使用 Goal reducer 从持久日志增量构建 `{ state, throughSeq }`，renderer 只读取这份 typed snapshot，不维护第二套 live reducer。旧 `thread.goal_updated` / `thread.goal_cleared` 只保留读取 decoder，新代码不再写入。`goal.id` 与 objective revision binding 共同阻止旧 turn 的迟到结算覆盖新版 Goal。

`goal/goal.verification-recorded@1` 保存最后一次完成验收，包含原始 objective、turn、证据 sequence、尝试次数、检查项、引用消息 ID 和缺口。相同 Goal 的用量更新保留它，目标修改、替换或清除移除它；该记录不是可以跨 turn 直接使用的完成授权。

旧数据与 AppServer 契约仍可读取 `tokenBudget` 字段和 `budgetLimited` 状态。新建 Goal 写入 `tokenBudget: null`。界面不提供预算设置，自动调度也不按这个字段停止。[兼容数据结构](../../../packages/contracts/src/threads.ts)

## 生命周期

| 当前状态 | 用户动作 | 下一状态 | runtime 行为 |
| --- | --- | --- | --- |
| 无 Goal | 创建 | `active` | 写状态，线程空闲时启动首轮 |
| 任意 Goal | 创建新 Goal | `active`（新 ID） | 取消旧 Goal turn，替换状态并重新开始 |
| `active` | 暂停 | `paused` | 写 `userPaused`，取消 active Goal turn |
| `paused` / `blocked` / `usageLimited` | 继续 | `active` | 清除停止原因与安全计数，启动续轮 |
| 非 `complete` | 编辑 | 状态不变 | 保留 ID、累计计量、创建时间和 execution；下一轮按新 objective 执行 |
| 任意 Goal | 删除 | 无 Goal | 取消 Goal turn，写 `{ goal: null }` Feature 状态，不保留 transcript 墓碑 |
| `active` | 模型完成审计 | `complete` | 停止续轮，最终 turn 结算后写一次退出总结 |
| `active` | runtime reload | `paused` | 写 `runtimeReloaded`，等待用户继续 |
| `active` | 连续无进展/轮次上限 | `blocked` | 写结构化 stop reason，不再自动续轮 |

`blocked` 是可恢复状态，不代表 Goal 已删除。用户确认新条件后可以继续，也可以编辑或替换目标。

## 自动续轮与优先级

每个 Goal turn 结束后，协调器重新读取 Goal Feature 投影、结算该 turn 的时间和 Token，并判断是否继续。续轮只在以下条件同时成立时创建：

- Goal 仍是同一个 `goal.id` 且状态为 `active`；
- 线程没有 active task；
- 没有显式 queued input；
- runtime 未关闭，线程未进入删除屏障；
- 安全保护没有把 Goal 转成 `blocked`。

显式用户输入优先于后台 Goal。普通消息可以在 Goal turn 的安全检查点作为 steer 消费；新 Goal 保持独立轮次语义。

协调器用成功的非 Goal 工具结果计算进展指纹。一轮没有成功工具证据，或进展指纹已在近期出现，会累计无进展次数。连续 3 轮没有新证据，或自动轮次达到 25 次，Goal 进入 `blocked`，由用户决定是否继续。[安全计数](../../../packages/features/goal/src/runtime/runtime-goal-state.ts) · [结算与停止条件](../../../packages/features/goal/src/runtime/runtime-goal-coordinator.ts)

## 模型上下文与工具

每个自动续轮注入两条仅对模型可见的消息：

1. developer policy：说明继续规则、真实证据审计和唯一完成入口。
2. synthetic user context：携带当前 objective 和累计用量。

开始、继续、暂停和恢复只更新 Goal 状态，不再生成 transcript 消息。完成、阻塞或用量受限后，runtime 才把已经结算最终 turn 的 Token 与耗时写成结构化退出数据；renderer 将它合并到该 turn 的最后一条助手消息，该数据不进入模型窗口。删除 Goal 不生成退出数据。工具暴露规则：

- 无 active Goal：`create_goal`。
- active Goal：`create_goal`、`get_goal`、`update_goal`。
- `create_goal` 是 replace/upsert；必须来自用户显式 Goal 请求。
- `update_goal` 只接受 `{ status: "complete" }`。

完成请求必须先通过独立模型采样审查现有证据，缺口返回给执行模型修复，同一 turn 最多三次；通过只建立待完成状态。后续工具操作或用户输入使证据失效，最终回答截断、取消或失败不能提交完成。验收也计入实际用量，既有恢复与无进展保护继续生效。协议与限制见 [Harness 执行与验收](harness-execution.md)。

内置 `skills/goal-writer/` 帮助模型把显式请求改写成经压缩后仍可执行、可验证的目标，并明确禁止补入 Token 预算。

## Renderer 交互

Goal renderer controller 先订阅当前线程的刷新信号，再读取强类型 state snapshot。Core sequence gate 接受 Goal event 时只传递最低 `throughSeq`，SSE resync 时也触发重读；controller 不接收 Goal payload。当前 Goal（除 `complete`）通过 composer-status Slot contribution 显示在输入框上方：

- 状态与单行 objective；
- 累计耗时，active turn 期间每秒更新；
- 编辑按钮，打开 textarea 弹窗并通过 Goal typed operation 更新 objective；
- active 时显示暂停，其他可恢复状态显示继续；
- 删除按钮清除 Goal。

开始、继续、暂停和恢复不在 transcript 留行。Goal 完成、阻塞或受用量限制后，在最后一条助手消息末尾追加一行准确耗时和 Token；删除 Goal 不留任何总结。线程总用量继续由“用量与诊断”展示。

## 错误与恢复

- runtime composition 激活 Goal 后完成旧 turn 收尾并执行 reconcile；旧 active Goal 转为 paused。单个损坏的历史投影使 Goal degraded/query fail closed，但不阻塞 Core thread 启动。
- provider usage/quota 错误进入 `usageLimited`，其他 runtime error 进入 `blocked`，错误内容写入 `stopReason`。
- 取消 active Goal turn 进入 `paused(turnCancelled)`；用户主动暂停使用 `userPaused`。
- 清除或替换时通过 Goal ID 绑定忽略旧 turn 的迟到结算；编辑后再用 objective
  绑定拒绝旧采样轮次完成或替换新版 Goal，旧轮次只保留已经产生的耗时和用量。

## 按问题定位

| 问题 | 从哪里核对 |
| --- | --- |
| 重启后自动续跑，或旧轮次改写了目标 | 对照[协调器](../../../packages/features/goal/src/runtime/runtime-goal-coordinator.ts)和[恢复测试](../../../packages/desktop-runtime/test/integration/agent-loop/goal-recovery.test.ts)，区分重启、用户暂停和替换目标的停止原因。 |
| 模型过早宣告完成 | 检查[独立验收与修复](harness-execution.md#goal-验收与修复状态机)及[验收集成测试](../../../packages/desktop-runtime/test/integration/agent-loop/goal-verification.test.ts)，核对证据是否在最终提交前失效。 |
| 切换线程后还显示旧目标 | [Renderer controller 测试](../../../packages/features/goal/test/renderer/goal-renderer-controller.test.ts)覆盖先订阅后查询、迟到结果与 resync。 |
