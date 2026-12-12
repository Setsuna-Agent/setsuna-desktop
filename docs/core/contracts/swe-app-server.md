# SWE / App-server Contracts

App-server 为 SWE 客户端提供 JSON-RPC 和通知流。桌面工作台走[普通 REST 与 Thread SSE](transport-and-data.md#rest-与-sse)。排查协议问题时，先分清请求返回值、连接通知和线程事件，再查对应的映射。

| 目标 | 从哪里进 |
| --- | --- |
| 建立连接、发送请求、识别错误 | [连接与初始化](#连接与初始化) · [请求与错误](#请求与错误) |
| 发消息后只拿到排队 ID | [轮次与引导](#轮次与引导) · [队列状态机](../../designs/current/queued-turn-inputs.md) |
| 断线后丢失通知或重复 item | [选择事件流](#选择事件流) · [跨事件映射状态](#mapper-state) |
| 核对桌面与 SWE 的兼容行为 | [双协议能力对照](../../architecture/runtime-boundary-matrix.md#已迁移的双协议能力) · [服务实现](#server-实现对应) |

## 目录职责

| 文件 | 职责 |
| --- | --- |
| [`swe-events.ts`](../../../packages/contracts/src/swe-events.ts) | 公共门面和兼容导出 |
| [`swe/types.ts`](../../../packages/contracts/src/swe/types.ts) | SWE notification/item 基础类型 |
| [`swe/mapper.ts`](../../../packages/contracts/src/swe/mapper.ts) | 总体 event → notification 映射 |
| [`swe/mapper-state.ts`](../../../packages/contracts/src/swe/mapper-state.ts) | 跨事件映射状态 |
| [`swe/mapper-utils.ts`](../../../packages/contracts/src/swe/mapper-utils.ts) | 共享纯 helper |
| [`swe/stream-mapper.ts`](../../../packages/contracts/src/swe/stream-mapper.ts) | Assistant/reasoning/tool stream |
| [`swe/turn-mapper.ts`](../../../packages/contracts/src/swe/turn-mapper.ts) | Turn 生命周期 |
| [`swe/items.ts`](../../../packages/contracts/src/swe/items.ts) | Item 形状与转换 |
| [`swe/capabilities.ts`](../../../packages/contracts/src/swe/capabilities.ts) | 客户端 capability 分支 |
| [`swe/tool-names.ts`](../../../packages/contracts/src/swe/tool-names.ts) | Runtime tool 与协议展示名 |
| [`swe/think-tag-scanner.ts`](../../../packages/contracts/src/swe/think-tag-scanner.ts) | 处理跨文本片段的思考标签 |

## 两个协议面

### Runtime REST / Thread SSE

- 面向本项目 renderer。
- 先取得线程快照，再接收 `StoredThreadEvent`。其中包含 Core 事件、Feature 事件封套和可读的历史记录。[存储事件契约](../../../packages/contracts/src/events.ts)
- 使用 thread `seq` 恢复。

### App-server JSON-RPC / notification SSE

- 面向 SWE client。
- 方法、item 和 notification 语义。
- 有独立 connection/session capability。
- Command exec、fs、dynamic tools 有独立生命周期。

App-server mapper 可以读取 runtime event，但 notification 不是新 `RuntimeEvent`，也不写 thread store。

协作派发需要人工审批时，SWE 格式的线程事件流通过 `item/tool/requestUserInput` 列出接收方和任务。客户端使用原审批 ID 回答，一次允许或拒绝这批派发。[协作审批映射](../../../packages/desktop-runtime/src/server/app-server/collaboration-approval.ts)

## 连接与初始化

[HTTP 入口](../../../packages/desktop-runtime/src/server/runtime-server.ts)先检查认证和维护状态。下面的请求体示例供已有的受控客户端或[协议集成用例](../../../packages/desktop-runtime/test/integration/runtime-server/app-server-catalog.test.ts)使用，认证由调用环境提供。

1. 给同一客户端的 RPC 和通知订阅传递一致的连接 ID。优先用请求头 `x-setsuna-app-server-connection-id` 或查询参数 `connectionId`。未显式指定时使用 `default`。并发客户端应各用独立 ID。
2. 通过 `POST /v1/swe/app-server` 发送初始化请求。下面的示例打开该连接的实验能力。

```json
{
  "id": 1,
  "method": "initialize",
  "params": { "capabilities": { "experimentalApi": true } }
}
```

3. `result` 包含 `userAgent`、`appHome`、`platformFamily` 和 `platformOs`。`appHome` 是本机路径，分享排障记录前需脱敏。无 `id` 的 `initialized` 通知返回 HTTP 204。
4. 按需要订阅下表中的事件流。`thread/start` 和 `turn/start` 传入动态工具前，服务端检查[该连接登记的实验能力](../../../packages/desktop-runtime/src/server/app-server/connections.ts)。仅在 SSE 上设置查询参数不能代替 RPC 初始化。

## 选择事件流

| 调用 | 对应内容 | 续接规则 |
| --- | --- | --- |
| `GET /v1/swe/app-server/events` | 连接通知总线发送的 `swe-notification` | 接收当前连接或未限定连接的实时通知。这里没有线程序号回放。 |
| `GET /v1/threads/:threadId/events?format=swe&sinceSeq=0` | 单个线程的持久事件映射成 SWE 通知 | 从头重建 mapper 状态，只发送原始事件序号超过 `sinceSeq` 的通知。 |
| `GET /v1/threads/:threadId/events?sinceSeq=0` | 普通线程事件和必要时的快照 | 按 `seq` 衔接。积压过多或超过热存储边界时接收 [`runtime-resync`](../runtime/server.md#thread-sse)。 |

[订阅实现](../../../packages/desktop-runtime/src/server/sse.ts)在连接通知流关闭时解除订阅。主服务随后终止这条连接的文件监听。只有**显式指定连接 ID** 时，这条关闭路径还会通知命令管理器终止该连接的会话。对话事件、审批和动态工具使用各自的 ID，不要用通知条数推算线程序号。

## 请求与错误

[请求类型](../../../packages/desktop-runtime/src/server/app-server/rpc-types.ts)允许字符串、数字或 `null` 作为 `id`。要等待方法结果，传入稳定的字符串或数字。对带 `method` 的普通消息，省略 `id` 会按通知处理，直接返回 204。审批与动态工具的回包使用原请求 ID 和 `result` 或 `error`。

[RPC 处理器](../../../packages/desktop-runtime/src/server/app-server/rpc.ts)完成分发后，HTTP 200 既可能携带 `{ id, result }`，也可能携带 `{ id, error: { code, message, data? } }`。先检查 HTTP 层，再检查响应对象。

| 常见错误码 | 检查方向 |
| --- | --- |
| `-32600` | 请求结构、ID 类型、所需实验能力或方法的业务前置条件 |
| `-32601` | 方法名是否在[分发器](../../../packages/desktop-runtime/src/server/app-server/dispatcher.ts)注册 |
| `-32602` | 参数错误，或用例报告 MCP 服务不存在 |
| `-32004` | 所需线程不存在 |
| `-32603` | 未单独映射的异常，结合服务阶段定位 |

## 轮次与引导

下例在现有线程开始一轮。把 `thread-id` 换成真实线程 ID，使用与初始化相同的连接。

```json
{
  "id": 2,
  "method": "turn/start",
  "params": {
    "threadId": "thread-id",
    "input": [{ "type": "text", "text": "用一句话概括当前任务。" }]
  }
}
```

- 已启动时，返回的 `result.turn` 包含真正的轮次 ID。轮次仍在执行时，可用 `turn/steer` 传入 `threadId`、`expectedTurnId` 和非空 `input`，成功后返回 `turnId`。
- 已排队时，结果包含 `queued: true`、`queuedInputId` 和 `turn: null`。等待实际调度后再追踪轮次。`turn/interrupt` 需要 `threadId` 和真正的 `turnId`，不能传入排队 ID。
- [轮次引导测试](../../../packages/desktop-runtime/test/integration/runtime-server/app-server-steering.test.ts)和[事件测试](../../../packages/desktop-runtime/test/integration/runtime-server/app-server-events.test.ts)可用于核对回复与通知的先后关系。

## Mapper state

单个 runtime event 不一定包含生成 SWE notification 所需的全部上下文。Mapper state 可以跟踪：

- Turn/item identity。
- Assistant stream segment。
- Tool call/result pairing。
- Review/collaboration/goal metadata。
- Client capability。

它只能用于协议投影，不能成为业务状态真源。重连/历史投影必须能从 runtime thread/events 重建。

## Stream 映射

需要处理：

- Assistant item start/delta/complete。
- Reasoning/commentary/final phase。
- Tool call 与 output。
- File change。
- Shell/background process。
- Approval / user input。
- Collaboration/mailbox。

Runtime provider 内部 item ID 可能跨 sampling transaction 复用；mapper identity 必须结合 turn/transaction，避免把两次工具调用合并。

## Client capabilities

不同 app-server client 可能支持不同 experimental API。Capability 影响：

- Notification 形状。
- Item 是否拆分。
- Dynamic tools。
- Stream event 粒度。

Capability 分支集中在 `swe/capabilities.ts` 和 server connection registry，不能散落到 runtime AgentLoop。

## Server 实现对应

[服务端协议目录](../../../packages/desktop-runtime/src/server/app-server/)按业务领域拆分。

- `rpc.ts` / `dispatcher.ts`：JSON-RPC 分发。
- [线程协议](../../../packages/desktop-runtime/src/server/app-server/thread-protocol.ts)处理线程、轮次、引导与审查。[轮次模型选择](../../../packages/desktop-runtime/src/server/app-server/turn-model-selection.ts)解析本次请求的模型。
- [配置协议](../../../packages/desktop-runtime/src/server/app-server/config-protocol.ts)处理配置读写、模型与沙箱映射，记忆字段另见[记忆配置适配](../../../packages/desktop-runtime/src/server/app-server/memory-config-protocol.ts)。
- `feature-protocol.ts`：experimental feature 目录、默认值与 enablement。
- `approval-protocol.ts`：审批。
- `command-exec.ts`：command/exec session facade 与兼容导出。
- `process-manager.ts`：process session、background terminal 与连接生命周期。
- `command-process-runtime.ts`：PTY、stdin/output、env 和 termination 共享基础设施。
- `command-sandbox.ts`：权限策略、Seatbelt profile 与 fail-closed spawn 包装。
- `fs-protocol.ts`：文件协议。
- `hooks-protocol.ts` / `skills-protocol.ts`：能力。
- `dynamic-tools.ts`：动态工具目录。
- `connections.ts`：连接 capability/lifecycle。
- `errors.ts` / `input.ts` / `pagination.ts` / `platform.ts`：边界 helper。

协议 handler 做解析和映射；核心行为仍调用 runtime container/AgentLoop。

## 修改规则

新增 app-server 能力时：

1. 确认是否已有 runtime contract/action。
2. 在 contracts 定义 notification/item。
3. 更新纯 mapper 与 capability 分支。
4. 在 server protocol/dispatcher 注册方法。
5. 保持 JSON-RPC error 与 runtime error 的映射。
6. 添加 contracts mapper tests 和 runtime server integration。

更新线程仍需经过事件存储和投影，避免直接修改线程快照。

## 测试

Contracts：

- `packages/contracts/test/swe-events/`
- `packages/contracts/test/support/swe-events.ts`

Runtime：

- `packages/desktop-runtime/test/server/app-server/`
- `packages/desktop-runtime/test/integration/runtime-server/app-server-*.test.ts`
- `packages/desktop-runtime/test/support/runtime-server/app-server-*`

选择与改动相关的可观察结果。例如，修改事件映射时比较历史重放和实时流给出的 item，修改连接管理时验证断开后对应资源已回收。
