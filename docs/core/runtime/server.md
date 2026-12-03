# Runtime Server

源码：

- `packages/desktop-runtime/src/cli.ts`
- `packages/desktop-runtime/src/server/`

Server 负责本地协议、鉴权、准入、恢复和关闭。它不实现 Agent 业务细节。

## CLI

`src/cli.ts` 从参数/环境读取：

- Port。
- Data root。
- Bearer token。
- Runtime version。
- Builtin Skills / Plugins。
- Browser control / native bridge。
- Bundled ripgrep。

它创建 `RuntimeServer`，监听 `127.0.0.1`，然后向 stdout 写 main 可解析的 ready JSON。普通日志不能伪装成 ready payload。

Electron dev 和 packaged 都使用同一个 CLI；差异由 main 注入的 entry、cwd 和资源路径处理。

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

恢复失败时必须 dispose 已激活的 Feature scope，并关闭 thread store，再把错误交给 main。

## HTTP 分发

请求顺序：

1. `InFlightRequestTracker.begin()` 登记。
2. Shutdown 中直接返回 503。
3. `/health` 无需 bearer token，但只暴露健康元数据。
4. 其他请求先校验 Authorization，再检查数据迁移准入。
5. SWE 通知走独立的 SSE handler，SWE JSON-RPC 进入 dispatcher。线程事件连接在这里登记，交由 REST 的轮次路由启动 SSE。
6. 其余路径按顺序分派到 REST handler，未匹配返回 404。
7. `finally` 结束在途请求登记。

异常通过 `RuntimeHttpError` 映射稳定 status/code；未知异常返回安全 message，不能回传任意内部对象。

## REST route

`runtime-rest-routes.ts` 是小型有序分发入口，只组合窄 domain handler：

- `runtime-config-routes.ts`：Core Config 与兼容配置投影；供应商设置和模型发现由 Model Provider typed operations 持有。
- `runtime-extension-routes.ts`：MCP 和 Approvals 兼容入口。
- `runtime-resource-routes.ts`：Attachment 创建、读取与清理。
- `RuntimeRouteRegistry`：由 Skills、Usage、Runtime Activity、Plugin Management 等 runtime Feature setup 登记 typed operations；在中央 route family 之前分发。
- `runtime-thread-routes.ts` 处理线程、消息和上下文读写。
- `runtime-turn-routes.ts` 处理轮次启动、插入指引、取消、排队输入和线程事件 SSE。
- `runtime-thread-command-routes.ts`：删除和 Review 兼容入口；Goal 状态操作由 Goal Feature 持有。
- `runtime-capability-routes.ts`：旧 Hook query 与 MCP status/resource/tool 兼容入口。
- `runtime-workspace-routes.ts`：Projects、entries、read/search 和 workspace status。
- `runtime-memory-routes.ts`：旧 Memory REST 兼容入口；新 renderer 管理面走 Memory typed Feature operations。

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

`sse.ts`：

1. 解析 thread 和 `sinceSeq`。
2. 先订阅 `InMemoryEventBus`，把回放期间的新事件放入有界队列。
3. 从 store 回放热事件；若 `sinceSeq` 落在归档边界前，发送 `runtime-resync` snapshot。
4. 按序排空队列，写缓压期间等待 `drain`；队列溢出时断开并让 main 从最后 seq 续订。
5. 空闲连接发送 heartbeat。
6. Client close 时解除订阅。

Sequence 由持久化 store 决定，event bus 只负责通知。SWE 映射仍从头读取包含压缩 archive
在内的完整逻辑事件历史，避免改变兼容协议的 item 投影语义。

SSE response 被 server 跟踪，shutdown 时先 end 长连接，避免 `server.close()` 永远等待。

## Conversation Debug 数据路由

Conversation Debug Feature 注册两个只读数据入口：

- `GET /v1/features/conversation-debug/threads/:id/events/:afterSeq/:throughSeq/:limit`：按固定 E# 水位读取连续、精确的持久化事件页，能跨 hot table 和压缩 archive。
- `GET /v1/features/conversation-debug/threads/:id/traces/:afterSeq`：增量读取进程内 D# trace。
- 只有 Feature settings 中 `enabled` 开启时可用。
- 返回独立 D# trace 和 `droppedBeforeSeq`。
- 不读取 thread event sequence 作为 trace sequence。
- Feature 内部 store 是进程内有界 LRU。
- Append 和 route 失败不能中断 turn。

## App-server

SWE 客户端通过 JSON-RPC 请求和通知 SSE 访问 runtime。显式 connection ID 在请求和通知间关联同一连接；断开时，应回收该连接建立的命令进程和文件订阅。[协议映射与实现入口](../contracts/swe-app-server.md)

## Graceful shutdown

`RuntimeServer.close()` 幂等：

1. 设置 `shuttingDown`，拒绝新请求。
2. 停止 HTTP listener。
3. End 所有 SSE 并关闭连接。
4. 终止 app-server command/fs managers。
5. `agentLoop.shutdown()` 取消并排空任务。
6. 等待 in-flight HTTP idle。
7. Dispose Runtime Feature composition；Skills change subscription 和 MCP 连接都由各自 Feature scope 在这里释放。
8. 关闭 extension、background shell、network/native bridge。
9. 关闭 thread store/lease/checkpoint。
10. 等待 server closed。

嵌套 `finally` 确保前一层失败也会释放后续资源。

## 新增 route

1. 宿主公共领域先扩展 contracts `DesktopRuntimeClient`；单一 owner 的业务路由在对应 Feature contracts 定义 typed operation。
2. 在 route 中解析并立即拒绝非法输入。
3. 复用现有 container service；必要时先加 port/adapter。
4. 不在 route 内直接读取私有 JSON 文件。
5. 确认 shutdown/data migration 准入语义。
6. 更新实际调用方使用的宿主 client 或 Feature typed client。
7. 根据风险验证协议行为，例如确认取消后哪些写入仍需等待。[测试编写规范](../../development/writing-tests.md)

## 测试

单元：

- `packages/desktop-runtime/test/server/runtime-workspace-routes.test.ts`
- `packages/desktop-runtime/test/runtime/use-cases/workspace-operations.test.ts`
- `sse.test.ts`
- `http-utils.test.ts`
- `in-flight-requests.test.ts`
- `runtime-thread-events.test.ts`
- `packages/desktop-runtime/test/server/app-server/`

Integration：

- `packages/desktop-runtime/test/integration/runtime-server/rest-*.test.ts`
- `app-server-*.test.ts`
- `mcp.test.ts`
- `memory.test.ts`
- `reviews-messages.test.ts`

Harness 位于 `packages/desktop-runtime/test/support/runtime-server/`。
