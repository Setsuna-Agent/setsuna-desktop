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

## 目录导航

| 源码目录 | 职责 | 文档 |
| --- | --- | --- |
| `src/cli.ts` | 子进程入口、环境读取和 ready 输出 | [Server](server.md) |
| `src/server/` | HTTP、REST、SSE、app-server、shutdown | [Server](server.md) |
| `src/runtime/` | 依赖组装、event-coordinated store | [Ports 与 adapters](ports-and-adapters.md) |
| `src/loop/core/` | AgentLoop facade、turn runner、sampling | [Agent loop](agent-loop.md) |
| `src/loop/context/` | Prompt、环境、附件、compaction | [上下文与环境](context-and-environment.md) |
| `src/loop/lifecycle/` | 排队输入、hook、轮次完成与取消 | [Agent loop](agent-loop.md) |
| `src/loop/tools/` | Tool router/orchestrator/executor/user shell | [工具与能力](tools-and-capabilities.md) |
| `packages/features/*/src/runtime/` | Feature-owned use case、typed operation、settings/event owner 与协议实现 | [Feature inventory](../../features/README.md) |
| `src/ports/` | Runtime 内部抽象 | [Ports 与 adapters](ports-and-adapters.md) |
| `src/adapters/store/` | SQLite、JSON、附件、memory | [存储](storage.md) |
| `src/adapters/model/` | 模型可见图片资产解析 wrapper | [Model Provider Feature](../../features/model-provider.md) |
| `src/adapters/tool/` | 本地、Browser、Skill、Plugin 与 Feature ToolHost bridge | [工具与能力](tools-and-capabilities.md) |
| `src/adapters/{mcp,skill,plugin,workspace,search}/` | 宿主适配、依赖协调与外部能力实现 | [工具与能力](tools-and-capabilities.md) |
| `src/security/` | 文件、shell、网络和 ID 规则 | [工具与能力](tools-and-capabilities.md) |
| `src/hooks/` | Hook discovery、执行和输出解析 | [工具与能力](tools-and-capabilities.md) |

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

Factory 返回的 container 包含：

- `agentLoop`
- Thread/event/config/MCP/plugin/skill stores、Usage recorder proxy、Feature settings registry，以及注入 Memory Feature 的文件存储 adapter
- Approval 与 event buses
- Model client
- Composite tool host
- Workspace project/search services，以及通过 Capability 绑定的 Workspace Dependencies Feature
- Browser/native bridge clients
- Conversation Debug 的跟踪写入接口，实际存储由该 Feature 管理

这些基础设施并不代表业务所有权回到 Runtime Core。Factory 创建 store、bindable port 和宿主 adapter，`runtime-feature-composition.ts` 再把它们作为窄 Capability 注入对应 Feature；Feature 激活后把 service/control 绑定回 AgentLoop、ToolHost 或 server 接缝。

Server route 通过 container 调用明确能力，不通过全局 singleton。

## 两个服务入口

### Renderer REST / Thread SSE

面向 Setsuna renderer：

- Snapshot/CRUD REST。
- 跨线程运行活动 snapshot。
- Thread `RuntimeEvent` SSE。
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

## 测试结构

```text
packages/desktop-runtime/test/
├── adapters/          # adapter 单元测试
├── loop/              # loop 协作者单元测试
├── runtime/           # factory/event store
├── server/            # route/SSE/app-server 单元测试
├── security/          # policy
├── integration/
│   ├── agent-loop/
│   ├── runtime-server/
│   └── adapters/
├── support/           # 共享 harness
└── fixtures/
```

生产 `src/` 不放 `*.test.*`。Integration suite 的大型 setup 放 `packages/desktop-runtime/test/support/`，不要复制到每个场景。
