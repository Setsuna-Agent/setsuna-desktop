# Runtime Server

[Runtime Server](../../../packages/desktop-runtime/src/server/runtime-server.ts) 负责本机协议、鉴权、请求准入、恢复和关闭。Agent 的业务执行见[一轮对话](agent-loop.md)。查后端接口时，可以直接跳到 [REST 分发](#rest-route)、[历史分页与设置管理](runtime-api.md)、[线程订阅](#thread-sse)或[对话调试](#conversation-debug-数据路由)。

## CLI

Electron 开发版和打包版都由[主进程](../../../apps/desktop/main/src/runtime/runtime-process.ts)启动同一个 [CLI](../../../packages/desktop-runtime/src/cli.ts)。入口、工作目录、版本、内置 Skill 和插件目录、原生桥、浏览器和电脑控制地址、ripgrep 路径由宿主准备。[参数来源和缺省值](../../development/environment.md#启动器和主进程自动提供的值)

1. CLI 读取 `--port`，未提供时用 `0`。`SETSUNA_DESKTOP_DATA_DIR` 和 `SETSUNA_DESKTOP_RUNTIME_TOKEN` 任一缺失，都会在 stderr 写出缺失项并以退出码 `1` 结束。
2. 创建 `RuntimeServer` 并完成核心恢复后，监听 `127.0.0.1`。stdout 逐行输出 JSON，`ready` 携带实际 `port`，`activity` 携带 `activeTurns`。主进程据此判断是否就绪和是否有活动轮次。普通日志不能伪装成控制消息。
3. stdin 收到 `RUNTIME_PROCESS_SHUTDOWN_MESSAGE`、输入流结束、`SIGINT` 或 `SIGTERM` 都会请求[正常关闭](#graceful-shutdown)。如果请求早于服务器创建完成，CLI 会记住请求并在服务可关闭后执行，避免再发就绪信号。

## `createRuntimeServer()`

启动顺序：

1. `createRuntimeFactory()` 组装 container。
2. 迁移 MCP legacy secrets。
3. 恢复 thread store 和 owner lease。
4. 按仍在使用的图片和线程 ID 恢复图片、附件及工具结果存储。
5. 结算异常退出遗留的 streaming turn。
6. 激活 Runtime Feature composition；MCP Feature 此时只建立 control 与生命周期 owner、不连接 server，Skills Feature 登记 typed routes 和 change-notification cleanup。
7. 核对恢复出来的 Goal，等待用户明确恢复后才继续执行。核心恢复完成后，把历史记忆抽取排到后台。
8. 创建 app-server command/fs manager、connection registry 和 HTTP server。

默认插件准备通过 `installDefaultPlugins()` 在后台启动，按需读取可以复用准备工作。它不能阻塞服务就绪。[启动性能约束](../../architecture/runtime-flows.md#启动性能约束硬性)

核心恢复失败时，释放已激活的 Feature、扩展管理器、代理网络、原生桥和线程存储，刷新模型延迟日志，再把错误交给上层。

## HTTP 分发

请求顺序：

1. `InFlightRequestTracker.begin()` 登记。
2. Shutdown 中直接返回 503。
3. `/health` 无需 bearer token，但只暴露健康元数据。
4. 其他请求先校验 Authorization，再检查数据迁移准入。
5. SWE 通知走独立的 SSE handler，SWE JSON-RPC 进入 dispatcher。线程事件连接在这里登记，交由 REST 的轮次路由启动 SSE。
6. 其余路径按顺序分派到 REST handler，未匹配返回 404。
7. `finally` 结束在途请求登记。

| 抛出的错误 | HTTP 响应 |
| --- | --- |
| `RuntimeHttpError` | 使用该错误的 `statusCode`，有 `code` 时一并返回。 |
| `RuntimeUseCaseError` | `thread_not_found` 和 `mcp_server_not_found` 返回 404，`conflict` 返回 409，其余返回 400。保留 `code` 和已提供的 `details`。 |
| 其他异常 | 返回 500。`error` 取自 `Error.message` 或异常的字符串形式。构造错误时避免写入凭据和内部请求内容。 |

## REST route

[分发入口](../../../packages/desktop-runtime/src/server/runtime-rest-routes.ts)按表中顺序尝试处理。首个认领请求的处理器结束分发。

| 顺序 | 处理器 | 范围 |
| --- | --- | --- |
| 1 | [Runtime API](../../../packages/desktop-runtime/src/server/runtime-api-routes.ts) | 接口发现、持久化事件页和已保存的工具输出 |
| 2 | `runtime.featureRoutes.handle` | Skills、Usage、Runtime Activity、Plugin Management 等 Feature 在 setup 中注册的 typed operations |
| 3 | [Feature 管理](../../../packages/desktop-runtime/src/server/runtime-feature-management-routes.ts) | 状态、设置文档读写、诊断与重置 |
| 4 | [线程命令](../../../packages/desktop-runtime/src/server/runtime-thread-command-routes.ts) | 删除与 Review 兼容入口。Goal 操作由 Goal Feature 持有。 |
| 5 | [能力](../../../packages/desktop-runtime/src/server/runtime-capability-routes.ts) | 旧 Hook 查询、MCP 状态、资源与工具兼容入口 |
| 6 | [工作区](../../../packages/desktop-runtime/src/server/runtime-workspace-routes.ts) | 项目、目录项、读取、搜索与工作区状态 |
| 7 | [记忆](../../../packages/desktop-runtime/src/server/runtime-memory-routes.ts) | 旧 Memory REST 接口。新管理页使用 Memory Feature 的操作。 |
| 8 | [资源](../../../packages/desktop-runtime/src/server/runtime-resource-routes.ts) | 附件创建、读取与清理 |
| 9 | [配置](../../../packages/desktop-runtime/src/server/runtime-config-routes.ts) | Core 配置和兼容投影。供应商设置和模型发现由 Model Provider 持有。 |
| 10 | [扩展](../../../packages/desktop-runtime/src/server/runtime-extension-routes.ts) | MCP 和审批的兼容入口 |
| 11 | [线程](../../../packages/desktop-runtime/src/server/runtime-thread-routes.ts) | 对话、消息与上下文读写 |
| 12 | [轮次](../../../packages/desktop-runtime/src/server/runtime-turn-routes.ts) | 启动、插入指引、取消、输入队列和线程事件 SSE |

Route family 只做 method/path/body 解析、错误映射和 response DTO。跨 port 的业务事务下沉到 `runtime/use-cases/`；例如项目归档由 `workspace-operations.ts` 持有。Feature-owned typed operation 则由对应 Feature runtime 入口登记；Runtime Activity 在 `packages/features/runtime-activity/src/runtime/` 聚合 active turn、approval 与后台服务，Core 只注入线程和生命周期窄接口。Review 的 commit message prompt、安全边界与 fallback 位于 `packages/features/review/src/runtime/commit-message-generation.ts`。

查一个具体端点时，先分清它属于 Core 还是某个 Feature。Core 从 [REST 分发入口](../../../packages/desktop-runtime/src/server/runtime-rest-routes.ts) 跟进对应 handler；Feature 从所属包的 `src/contracts/` 找 operation，再到同包的 `src/runtime/` 找注册和实现。路由要校验输入、调用业务接口并映射错误。[传输契约与示例](../contracts/transport-and-data.md#常见-rest-路由组)

## 数据迁移准入

开始数据根迁移前，main 调用 runtime readiness/shutdown 协议。Server/AgentLoop 必须区分：

- 新请求是否允许进入。
- 已取消但终态还未写完的 turn。
- 已进入 handler 尚未完成的持久化写入。
- Automation scheduler 已接纳的执行中与排队 mutation；readiness 返回 ready 后同步暂停其调度和写入，解除 gate 后再处理到期任务。
- Background memory/tool/process。

“active task registry 已空”不等于所有写入已经落盘；shutdown 还要等待 `InFlightRequestTracker` idle。

## Thread SSE

[SSE 处理器](../../../packages/desktop-runtime/src/server/sse.ts)按以下顺序接续线程。

1. 解析 thread 和 `sinceSeq`。
2. 先订阅 `InMemoryEventBus`，把回放期间的新事件放入有界队列。
3. 普通线程流先检查积压。已有元数据且 `lastSeq - sinceSeq > 512` 时，返回原因为 `replay_limit` 的 `runtime-resync`。若仍在回放上限内却早于可回放边界，原因是 `retention_gap`。两种恢复都取最近 160 条消息的分页快照，随后从快照序号继续。
4. 能直接回放时按序发送 `runtime-event`，再排空实时队列。写入受阻时等待 `drain`，积压超过 512 条待发事件会断开，由 main 续订。这里的待发队列和上一步的历史跨度分别检查。
5. 心跳间隔为 15 秒。
6. Client close 时解除订阅。

Sequence 由持久化 store 决定，event bus 只负责通知。SWE 映射仍从头读取包含压缩 archive
在内的完整逻辑事件历史，避免改变兼容协议的 item 投影语义。

SSE response 被 server 跟踪，shutdown 时先 end 长连接，避免 `server.close()` 永远等待。

## Conversation Debug 数据路由

[调试操作契约](../../../packages/features/conversation-debug/src/contracts/operations.ts)声明两条只读数据路径。[运行时注册](../../../packages/features/conversation-debug/src/runtime/feature.ts)先检查设置中的 `enabled`，再检查线程。关闭调试返回 `DEBUG_DISABLED`，线程不存在返回 `THREAD_NOT_FOUND`，两者都是 HTTP 404。

| 方法与路径 | 参数和返回值 |
| --- | --- |
| `GET /v1/features/conversation-debug/threads/:threadId/events/:afterSeq/:throughSeq/:limit` | 读取 E# 持久事件。`afterSeq` 不得大于 `throughSeq`，`limit` 为 1 到 1,000。返回连续的 `records` 与上界 `throughSeq`，可跨热表和压缩归档。 |
| `GET /v1/features/conversation-debug/threads/:threadId/traces/:afterSeq` | 读取进程内 D# 跟踪记录。返回 `traces`、`nextSeq` 和可选的 `droppedBeforeSeq`，后者标记已淘汰的范围。 |

序号和页长使用不带前导零的非负十进制安全整数，零写作 `0`。E# 和 D# 分别推进。跟踪记录由[有容量限制的内存缓存](storage.md#debug-trace)保存，进程重启后清空。调试追加或读取失败不能中断当前轮次。[调试面板怎样合并两种记录](../../desktop/renderer/workspace-and-debug.md#e-与-d)

## App-server

SWE 客户端通过 JSON-RPC 请求和通知 SSE 访问 runtime。显式 connection ID 在请求和通知间关联同一连接。通知流关闭时清理文件订阅，显式连接还会终止其命令会话。[协议映射与实现入口](../contracts/swe-app-server.md)

## Graceful shutdown

`RuntimeServer.close()` 重复调用返回同一个关闭任务。

1. 标记 `shuttingDown`，拒绝新工作，发起默认插件与工作树维护的停止操作，取消活动监听。
2. 停止 HTTP 监听，结束 SSE，关闭连接，终止 app-server 命令和文件订阅。
3. 等待 `agentLoop.shutdown()` 取消并排空任务。再等待在途 HTTP 请求和工作树维护结束。轮次未按时排空会报错，迁移方不能把这次关停当成成功。
4. 等待默认插件停止，释放 Runtime Feature 组合。Skills 变更订阅和 MCP 连接随相应的 Feature scope 释放。
5. 依次关闭扩展、后台 shell、网络代理、原生桥和线程存储，释放租约，刷新模型延迟日志，等待 HTTP 服务器关闭。嵌套的 `finally` 用来在清理失败后继续释放后续资源。

## 新增 route

1. 宿主公共领域先扩展 contracts `DesktopRuntimeClient`；单一 owner 的业务路由在对应 Feature contracts 定义 typed operation。
2. 在 route 中解析并立即拒绝非法输入。
3. 复用现有 container service；必要时先加 port/adapter。
4. 不在 route 内直接读取私有 JSON 文件。
5. 确认 shutdown/data migration 准入语义。
6. 更新实际调用方使用的宿主 client 或 Feature typed client。
7. 根据风险验证协议行为，例如确认取消后哪些写入仍需等待。[测试编写规范](../../development/writing-tests.md)

## 怎样验证

修改线程 SSE 时，对照[事件订阅用例](../../../packages/desktop-runtime/test/server/runtime-thread-events.test.ts)验证按序续接和断开清理。涉及关停或迁移时，要经过 [HTTP 集成场景](../../../packages/desktop-runtime/test/integration/runtime-server/)核对已进入的写入能否收尾、之后的新请求是否仍会修改数据。
