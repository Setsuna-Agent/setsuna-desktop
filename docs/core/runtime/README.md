# 本地 Agent 运行时

runtime 是应用在本机启动的服务。发送消息、调模型和工具、保存及恢复对话都经过它。主进程负责和它建立经过认证的连接。

| 想查的问题 | 先看 |
| --- | --- |
| 请求有没有到达本地服务，启动时恢复了什么？ | [服务入口与请求处理](server.md) |
| 为什么这轮在等待、排队或重复调用模型？ | [一轮 Agent 对话怎样执行](agent-loop.md) |
| 模型收到哪些历史，工具以哪个目录为基准？ | [上下文与工作目录](context-and-environment.md) |
| 工具怎样选择、申请审批、返回结果？ | [工具宿主](tools-and-capabilities.md) |
| 应用重开后，消息和附件从哪里恢复？ | [本地存储](storage.md) |
| 要替换模型或存储实现，该接哪一层？ | [运行时接口与适配器](ports-and-adapters.md) · [模型供应商](../../features/model-provider.md) |

## 组装关系

```text
cli
  → createRuntimeServer
      1. createRuntimeFactory 建立存储、事件总线、审批、工具宿主和 AgentLoop
      2. 恢复线程与资源，结算异常中断的轮次
      3. activateBuiltinRuntimeFeatures 绑定各 Feature 的能力，核对恢复的 Goal
  → CLI 监听本机端口，提供 REST、SSE 和 SWE app-server
```

要追踪 store、事件总线和 Agent loop 用的是哪个实例，查看 [runtime 工厂](../../../packages/desktop-runtime/src/runtime/runtime-factory.ts)。要追踪某个 Feature 在哪儿获得这些能力，查看 [Feature 装配入口](../../../packages/desktop-runtime/src/composition/runtime-feature-composition.ts)。

## Runtime container

Factory 为本次 runtime 创建存储、事件总线、工具宿主和 Agent loop，server 通过这一组对象处理请求。例如，线程路由与 Agent loop 必须使用同一个存储实例，才能按同一序号恢复历史。Feature 的业务服务由装配入口通过窄接口接入；替换实现的位置见 [Ports 与 Adapters](ports-and-adapters.md)。

## 两个服务入口

### Renderer REST / Thread SSE

面向 Setsuna renderer：

- Snapshot/CRUD REST。
- 跨线程运行活动 snapshot。
- Thread SSE 以线程序号续接持久事件 `StoredThreadEvent`，其中包括 Core 事件、Feature 事件封套及可读的历史事件。main/preload 通过 `RuntimeEventBatch` 向界面转发。[传输契约](../contracts/transport-and-data.md#thread-sse)
- Debug trace 增量 REST。

### SWE app-server

面向 Codex/SWE protocol：

- JSON-RPC。
- Notification SSE。
- Connection capability。
- Command exec、fs、dynamic tool。

两者可以复用 runtime container，但不共享协议状态或 sequence。

## 关键不变量

- 事件先写 store，再发布。
- 一个数据目录只能有一个有效 runtime owner。
- Route 只做协议边界，业务状态机放 loop/coordinator/adapter。
- AgentLoop 是 facade，不继续吸收所有横切逻辑。
- 每个 sampling step 使用同一份 `RuntimeEnvironment` snapshot。
- Tool mutation 必须经过 policy、preview、approval 和权限检查。
- Provider 原生 metadata 是 semantic history 的可选增强。
- Shutdown 停止准入后排空已进入请求和后台任务。
- Runtime 不 import Electron 或 renderer。

验证时先按问题选入口：[运行时集成场景](../../../packages/desktop-runtime/test/integration/)、[仓库测试命令](../../development/testing.md)。
