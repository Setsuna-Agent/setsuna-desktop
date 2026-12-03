# Ports 与 Adapters

源码：

- `packages/desktop-runtime/src/ports/`
- `packages/desktop-runtime/src/adapters/`
- `packages/desktop-runtime/src/runtime/`

Runtime 的核心业务依赖 port；文件、网络和平台实现放 adapter。MCP 协议与工具业务由 `packages/features/mcp` 持有，`runtime-factory.ts` 只组装宿主 adapter 与 Feature capability。

## 哪些依赖需要 port

| 核心逻辑需要什么 | 代表性接口 | 实现负责什么 |
| --- | --- | --- |
| 保存线程、配置或用量 | `ThreadStore`、`ConfigStore`、`UsageRecorder` | 数据格式、并发写入和恢复。Core 只追加用量，查询与存储由 Usage Feature 实现。 |
| 采样、执行工具或等待批准 | `ModelClient`、`ToolHost`、`ApprovalGate` | 与供应商、工具宿主或用户的交互，以及取消。 |
| 解析工作目录和项目上下文 | `RuntimeEnvironmentResolver`、`WorkspaceSearchEngine` | 规范化路径、限制访问范围、查询文件或索引。 |
| 向其他组件报告事件 | `EventBus`、`RuntimeDebugTraceSink` | `subscribe(threadId, listener)` 服务线程 SSE；`subscribeAll(listener)` 观察各线程的新事件，不回放历史。调试跟踪由 Conversation Debug 提供存储。 |

全局监听者抛出的同步异常与线程投递隔离。若监听者发起异步工作，由所属 Feature 负责错误处理和取消。查找具体接口从 [runtime ports](../../../packages/desktop-runtime/src/ports/) 和所属 Feature 的 `src/contracts/` 进入。

## Port 设计规则

- 描述 runtime 需要的最小能力，不复制 adapter API。
- 使用 contracts 或 runtime 内部稳定 DTO。
- 明确 timeout/cancel/stream/cleanup。
- 不泄漏具体 JSON path、SQLite row 或 SDK client。
- Read/write 边界要能测试。
- 高频聚合读取使用窄 projection；不得为了少量状态反复克隆完整 thread snapshot。
- Optional capability 用明确 optional method/dependency，不靠捕获 `MODULE_NOT_FOUND`。

## Runtime factory

[Runtime 工厂](../../../packages/desktop-runtime/src/runtime/runtime-factory.ts)根据数据根、内置资源和宿主选项创建 adapter，并把同一批实例注入 Agent loop 与 server。进程内的读写方必须共享线程存储和事件总线。需要替换实现时沿构造参数注入，避免另起一份状态。核心服务恢复后，[Feature 装配入口](../../../packages/desktop-runtime/src/composition/runtime-feature-composition.ts)把 MCP、用量和模型等服务绑定到宿主已经持有的窄接口。

## Event-coordinated thread store

`runtime/event-coordinated-thread-store.ts` 包装持久化 ThreadStore：

- 把 event writer 与 generated image cleanup 等跨 store 副作用收敛。
- 保持 AgentLoop 只依赖一个 thread facade。
- 透传 active turn 的有界 activity projection，供 Runtime Activity Feature 轮询而不复制消息历史。
- 删除/截断时协调相关 managed asset。

它不是第二个持久化 store。

## In-memory 不等于不重要

以下状态进程重启后消失是设计的一部分：

- Pending approval waiters。
- Live event subscribers。
- App-server notification subscribers。
- 调试跟踪。内存实现位于 [Conversation Debug 的 trace store](../../../packages/features/conversation-debug/src/runtime/in-memory-conversation-debug-trace-store.ts)。
- Active MCP connections。

但对应的用户可见长期状态必须通过 thread/config/store 持久化。比如 approval request event 可以恢复 UI，而等待中的 Promise 不能跨进程恢复。

## Search adapter

`createWorkspaceSearchEngine()`：

- Packaged 优先要求 main 注入的 bundled ripgrep。
- 测试/受限环境可使用 JavaScript fallback。
- Policy 统一排除 VCS/generated、secret 文件和 sandbox deny path。
- Ripgrep 使用固定参数，不读取机器全局 config。
- Supersession 只取消相同 workspace + `supersedeKey` 的旧搜索。
- 全局搜索的 `fileExtensions` 在两个引擎中都按大小写不敏感的字面后缀筛选，先筛选再累计结果限额，继续遵守忽略和路径限制。文件名搜索的 `filesOnly` 同样在限额前排除目录。

Project panel 可以 latest-wins；Agent 并行 `search_text` 不应互相取消。

## Native adapter

Runtime 不能 import Electron：

- Browser Feature 在自身 contracts 中定义 `BrowserControlPort`，并在 runtime 入口使用 `HttpBrowserControlClient`。
- Credential/open external 使用 `HttpDesktopNativeBridge`。
- 地址和 token 从 main 注入环境。
- Port 只暴露固定动作。

如果新增 Browser 动作，在 `packages/features/browser` 内同步扩展窄 loopback protocol 和 port；其他必须由 main 持有的能力仍按其 owner 建立窄 bridge，不要把 Electron 放进 runtime。

## 新增 port/adapter

1. 在 `src/ports/` 定义最小 contract。
2. 在 core/coordinator 注入 port。
3. 在 `src/adapters/<domain>/` 实现。
4. 在 factory 唯一组装。
5. 定义 shutdown/recovery。
6. Adapter 单元测试覆盖边界和 I/O。
7. Core 测试用 fake port 验证业务，不依赖真实文件/网络。
8. 必要时增加 integration 验证 wiring。

如果只有一个纯函数且没有外部边界，不需要为了形式创建 port。

## 反模式

- Route 直接 `readFile(config.json)`。
- AgentLoop 直接 new provider SDK。
- Adapter import renderer/main。
- Port 暴露 `Database`/`Response`/SDK raw object。
- 多个模块各自创建 ThreadStore。
- 测试通过修改生产全局 singleton 注入依赖。
- Adapter 把未经清洗的外部 payload直接写 event。

## 测试

- `packages/desktop-runtime/test/runtime/runtime-factory.test.ts` 验证 wiring。
- `packages/desktop-runtime/test/runtime/event-coordinated-thread-store.test.ts`。
- `packages/desktop-runtime/test/adapters/<domain>/`。
- `packages/desktop-runtime/test/integration/adapters/`。
- Core/loop tests 使用 support fake/harness。
