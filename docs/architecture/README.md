# Setsuna Desktop 怎样运行

假设你在项目里发了一句「读一下 README」。输入框知道你选了哪段对话，读文件的工具需要知道项目目录，模型供应商还需要接收工具的结果。这三件事分别发生在界面、本地运行时和模型服务。理解它们如何交接，就能判断一个问题该从哪里查。

## 先看请求和结果怎样传递

```mermaid
flowchart TD
    R["React 界面"] -->|固定方法| P["窗口 Preload"]
    P -->|IPC| M["Electron 主进程"]
    M -->|窗口与系统操作| N["本机能力"]
    M -->|本机 HTTP| S["Runtime Server"]
    S --> A["Agent loop"]
    A <-->|模型请求与回复| F["Model Provider"]
    A <-->|授权与执行| T["ToolHost"]
    A -->|持久事件| D["线程存储 SQLite"]
    D -->|写入成功后发布| B["事件总线"]
    B -->|实时增量| S
    D -->|快照与回放| S
    S -->|快照或 SSE| M
    M -->|IPC| P
    P -->|响应与订阅| R
```

图中实线表示数据流。写入方等待存储成功后才发布事件。主进程把线程事件按批转给界面，界面不用接触端口和凭据。窗口控制等操作直接由主进程处理。SWE 客户端另走 [JSON-RPC 与通知订阅](../core/contracts/swe-app-server.md)，与桌面界面共享业务实现。[协议与事件去向对照](runtime-boundary-matrix.md)

## 按问题理解运行原理

| 想知道什么 | 阅读路径 |
| --- | --- |
| 点一次发送为什么可能多次调用模型，什么时候才算完成？ | [Agent Loop](../core/runtime/agent-loop.md) → [收尾条件](../core/runtime/agent-loop.md#为什么模型回答后还会继续) |
| 主代理如何分工、等待和收回结果？ | [子任务交接](subagents.md) → [等待和结果交付](subagents.md#主代理何时等待) |
| 模型这次看到了什么，旧消息为何要压缩？ | [上下文与项目指令](../core/runtime/context-and-environment.md) → [长期记忆与上下文压缩](../guide/memory-and-context.md) → [供应商协议](../features/model-provider.md) |
| 调用工具前如何决定是否放行？ | [实际任务中的工具调度](feature-flows.md#工具从哪里来什么时候真正执行) → [工具宿主](../core/runtime/tools-and-capabilities.md) → [数据与安全边界](data-and-security.md) |
| 侧边对话、持续目标和长期记忆各自保存什么？ | [Agent 状态](../features/agent-state.md) → [事件与恢复](../core/contracts/threads-and-events.md) |
| 为什么对话、Git、产物卡片显示的内容不同？ | [跨功能执行](feature-flows.md) → [桌面工作台](../features/desktop-workbench.md) → [工具结果与内容](../features/tools-and-content.md) |
| 定时任务和助理怎样触发，运行状态和用量从哪里来？ | [触发与恢复](feature-flows.md#哪些工作可以自动继续) → [活动与用量](../features/operations-and-environment.md) |

要查操作步骤，回到[功能全览](../guide/capabilities.md)。

## 跟一次项目对话

| 顺序 | 发生的事 | 想看代码时从这里进 |
| --- | --- | --- |
| 1. 发送 | React 界面把消息和附件交给当前对话的发送动作。一次对话可以包含多轮问答。 | [聊天的发送动作](../../apps/desktop/renderer/src/features/chat/hooks/useChatTurnActions.ts) |
| 2. 进入本机服务 | 界面通过 preload 暴露的固定方法调用 Electron 主进程。主进程持有地址和凭据，把请求转给本机运行时（runtime）。 | [桌面请求桥](../desktop/main/runtime-and-ipc.md) |
| 3. 开始一轮 | runtime 检查对话和输入。如果已有一轮在执行，普通消息会排队。轮到这条消息时，Agent loop 取出项目目录、历史、模型设置和可用工具，向模型发送请求。 | [本轮怎样执行](../core/runtime/agent-loop.md#一次普通-turn) |
| 4. 使用工具 | 如果模型请求读取 README，runtime 检查工具权限和路径，取得内容后把结果交回模型。一次问答可能多次调用模型，直到得到最终答复。 | [工具执行与审批](../core/runtime/tools-and-capabilities.md) |
| 5. 显示并恢复 | runtime 先保存对话事件，再发布给订阅者。主进程转发增量，界面按序号更新文字与工具状态。重开对话时，界面先读取已保存的状态，再续接新事件。 | [线程事件的顺序和恢复](runtime-flows.md#顺序和恢复) |

源码中的 `thread` 是整段对话，`turn` 是其中一轮执行。重开对话时读到的状态称为快照（`snapshot`），后续变化通过服务器发送事件（`SSE`）持续推送。请求已返回轮次 ID，只表示 runtime 已接手，最终结果要看该轮的结束事件。

## 哪一层负责什么

| 部分 | 它能做什么 | 源码 |
| --- | --- | --- |
| Renderer | 绘制聊天、设置和工作区，保留输入草稿等界面状态，根据快照和事件显示进度。 | [React 界面](../../apps/desktop/renderer/src) |
| Preload | 在桌面窗口中提供 `window.setsunaDesktop`，只开放已声明的方法与订阅。网页标签有独立的权限边界。 | [桌面桥](../../apps/desktop/preload/src) |
| Electron main | 管理窗口、系统 API 和 runtime 子进程。它鉴别 IPC 调用者，并用自己持有的凭据访问本机服务。 | [主进程](../../apps/desktop/main/src) |
| Runtime | 执行 Agent、调度工具、保存对话和恢复中断的状态。Agent 依赖模型、工具、存储的接口，具体实现负责协议和 I/O。 | [本地运行时](../../packages/desktop-runtime/src) |

画面停在启动页，先看主进程和 runtime 的就绪条件。模型一直在等工具，先看 runtime 的审批与工具执行。重新打开后有结果，但原界面没有更新，先查该线程的事件订阅、序号与快照恢复。[各阶段时序与排查入口](runtime-flows.md) · [本地数据和权限边界](data-and-security.md)

## 一个功能为什么横跨几个目录

“在哪里执行”和“谁负责这条业务规则”是两个不同的问题。例如，模型设置页面在 renderer 显示，调用供应商的代码在 runtime 运行。两端对模型 ID 和协议的理解必须一致，因此它们同属 `packages/features/model-provider`。该功能的 `src/contracts/` 定义双方共用的数据和操作，各进程只加载自己的入口。[模型服务的实现](../features/model-provider.md)

定位改动时，先区分以下三类职责。

- 对话、消息和通用事件由共享契约定义。历史事件可以重放，快照是它们在某一时刻的结果。[线程与事件](../core/contracts/threads-and-events.md)
- 功能自己的设置、操作、事件和视图放在对应 Feature。其他 Feature 通过它公开的契约协作。每个执行环境在一个固定入口装配所需的功能，代码里称为 *composition root*。[按功能找实现](../features/README.md) · [各包参与的进程](../features/README.md#包与进程对照) · [功能如何装配](feature-composition.md)
- 共享控件和界面扩展位置只供 renderer 使用。通用数据类型、功能装配和本机运行时各有自己的包。[共享包职责](../core/README.md) · [桌面宿主](../desktop/README.md)

如果已经知道要修改什么，可以直接看[常见改动涉及的模块](change-map.md)。修改交互协议、持久状态或访问本机资源时，这份清单列出了需要一起检查的调用方。
