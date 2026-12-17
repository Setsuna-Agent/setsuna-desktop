# 运行链路

排查时从症状对应的阶段进入。如果刚接手项目，先读[一次项目对话如何运行](README.md)，再查这里的时序与恢复条件。

| 现象 | 先看哪里 |
| --- | --- |
| 启动停在 Logo，或新增功能拖慢首屏 | [主进程启动](#应用启动) · [界面何时放行](#renderer-初始化) |
| 点击后请求没有生效 | [普通请求经过哪些层](#普通-rest-请求) |
| 切换对话后漏了一段，或重连后出现重复 | [事件顺序与快照恢复](#顺序和恢复) |
| 请求已接受，但一直没有最终回答 | [一轮执行的准入、工具调用与结束](#一次-agent-turn) |
| 运行时意外退出、关闭或迁移后无法继续 | [runtime 子进程](#3-启动-runtime-子进程) · [关闭与迁移准入](#关闭与迁移准入) |

## 应用启动

### 1. 选择数据根和启动模式

`apps/desktop/main/src/index.ts` 在 Electron profile 初始化前执行：

1. 选择正式或开发实例 profile，并取得其 bootstrap 目录的稳定实例锁。
2. 读取数据根位置指针和未完成的迁移/导入事务。
3. 判定 `normal`、迁移、恢复或清理等启动模式。
4. 把 Electron `userData` 与 `sessionData` 指向正常数据根或隔离的维护 profile。

这一步必须早于 `app.whenReady()` 后的窗口和 session 初始化，否则 Chromium 可能在错误的数据根产生写入。

### 2. 创建窗口与本机服务

正常模式下，main：

1. 读取窗口状态并创建主 `BrowserWindow`。
2. 在同一个 native window 内显示 splash `WebContentsView`。
3. 与 splash 加载并行补齐桌面进程 PATH，完成后解析随包发布的 ripgrep。
4. 启动原生凭据 bridge，并激活 Main Feature composition；Browser server、Terminal/Updater IPC 等由各自 Feature scope 管理。
5. 创建 `RuntimeHost`，并行启动 runtime 与加载 Vite dev server 或 `dist/renderer/index.html`。
6. 初始化 updater 持久下载源并注册其余宿主 IPC。
7. `desktop.whenReady()` 在以上服务准备完成后放行 renderer 的偏好设置、Feature 和工作台初始化；JS、CSS 等资源已可提前加载。维护模式复用同一入口，无需启动 runtime。
8. renderer 首帧完成后揭示主界面并启动 updater。

维护模式只创建数据迁移/恢复所需窗口，不启动 runtime、terminal、内置浏览器和 updater。

### 3. 启动 runtime 子进程

主进程的 [RuntimeHost](../../apps/desktop/main/src/runtime/host.ts) 提供请求和订阅接口。[RuntimeProcess](../../apps/desktop/main/src/runtime/runtime-process.ts) 管理子进程的启动和恢复。启动时由它完成以下工作。

- 分配随机 loopback 端口和 bearer token。
- 解析 runtime CLI、工作目录和 bundled dependency 路径。
- 通过 `ELECTRON_RUN_AS_NODE=1` 复用 Electron 可执行文件。
- 在 macOS 优先选无 Dock 图标的 Helper。
- 通过环境变量注入数据根、浏览器控制地址、原生 bridge、ripgrep 和内置 Skill/Plugin 路径。
- 等待 runtime stdout 的 ready JSON，再请求 `/health`。

Runtime 的 `src/cli.ts` 创建 server；`src/runtime/runtime-factory.ts` 组装 ports/adapters；`src/server/runtime-server.ts` 在监听前完成 store recovery 和 stale turn 结算。

运行后的子进程意外退出由 main 的 `runtime/runtime-process.ts` 在原生资源清理后按有限退避重启；正常关闭和首次启动失败不进入自动恢复。现有 HTTP/SSE Host 保持存活，订阅切换到新端口并保留已接收序号，写请求不重放。新进程仍须等待 Store 独占租约并完成异常 turn 结算，不能为缩短恢复时间绕过数据安全边界。恢复计时器仅在崩溃后创建，不增加首次就绪依赖。状态规则见 [RuntimeHost 异常退出恢复](../desktop/main/runtime-and-ipc.md#异常退出恢复)。

恢复时优先从 SQLite 检查点读取必要状态，旧数据或缺失摘要再回放事件。详细的恢复与按需读取规则见[存储的启动恢复](../core/runtime/storage.md#启动时需要读取哪些数据)。

### 启动性能约束（硬性）

用三个时点判断启动是否变慢：核心 runtime 可以响应、`desktop.whenReady()` 放行、主窗口揭示可交互的首帧。先完成本地权限隔离和必要的数据恢复。目录扫描、扩展恢复、原生通知准备和网络请求按需或在后台执行；即使其中一项挂起，用户也应当能进入工作台并使用核心服务。

后台工作还要限制同步开销与并发。应用关闭时取消未完成任务，清理迟到结果。修改启动链路时，比较开启与关闭该能力时三个阶段的耗时，并覆盖外围工作很慢、永不返回和失败的情况。实际例子如下。

| 外围工作 | 怎样验证它可以晚于首帧或核心服务 |
| --- | --- |
| 写故障日志 | 挂起写入，主进程仍能加载工作台并放行 renderer。[诊断测试](../../apps/desktop/main/test/unit/diagnostics/desktop-diagnostics.test.ts) |
| 恢复浏览器扩展 | 挂起扩展加载，浏览器控制服务仍能响应；关闭时卸载迟到的扩展。[浏览器集成测试](../../packages/features/browser/test/integration/extension-startup.electron.test.ts) |
| 准备系统通知 | 启动时只注册回调，原生通知准备发生在首帧之后或第一次发送时。[通知生命周期](../features/notifications.md) · [开发启动流程](../development/build-and-release.md#scriptsstart-electron-devts) |
| 准备 React 应用和构建器 | 挂起工具链或安装，runtime 仍能响应健康检查和对话读取。退出后不能再次注册或安装。[React 应用启动测试](../../packages/desktop-runtime/test/integration/plugin-react-app-startup.test.ts) · [构建器启动测试](../../packages/desktop-runtime/test/integration/builtin-builders-startup.test.ts) |

## Renderer 初始化

Renderer 模块可以在 runtime 恢复数据时加载，但有 IPC 副作用的偏好设置与 Feature setup 必须等 `desktop.whenReady()`。就绪 handler 保留到窗口关闭，支持 renderer reload；准备失败会同时拒绝 main 与 renderer 的等待。终端包入口只导出懒加载组件与类型，避免通过静态导出把 xterm 提前带入首屏。

窗口的恢复槽位随原有启动上下文 IPC 返回，不引入磁盘扫描或新的就绪等待。主聊天只读取当前会话的文字草稿；工作区标签恢复由 `useWorkspaceRecoveryKey` 推迟到 shell 绘制之后，未访问会话不读恢复记录，也不创建网页或终端。关闭窗口取消待执行的恢复；期间用户对标签的修改优先。生命周期测试覆盖延迟执行、退出取消、早期编辑、存储失败以及大量休眠记录下的按键读取，恢复数据不加入 runtime/bootstrap Promise。

`DesktopDataRootGate` 先读取 main 侧数据根状态：

- 正常模式进入 `App` 和 runtime controller。
- 迁移、恢复、清理模式进入对应维护页面。

正常工作台的 `useRuntimeClientState()` 会把初始化分成两类：

- 核心状态：config、可见 threads、包含归档的 threads、projects。失败会使工作台进入 error。
- 纵向 Feature 状态：Skills、MCP、plugins、usage 等由各自 renderer service 独立加载，不进入 Core bootstrap result。

第三方 Plugin UI gateway 在注册订阅后立即交还生命周期控制，插件目录刷新与 Core 工作台加载并行。刷新结束再动态挂载插件 UI；销毁 gateway 会取消刷新，并阻止迟到结果再次挂载。

恢复上次线程后，renderer 以该线程的 `lastSeq` 建立 SSE 订阅。

## 普通 REST 请求

```mermaid
flowchart TD
    A["Core 功能或界面 Hook"] --> B["DesktopRuntimeClient"]
    B --> C["window.setsunaDesktop.runtime.request()"]
    C -->|runtime:request IPC| D["主进程 ipc/runtime-ipc.ts"]
    D --> E["RuntimeHost.request()"]
    E -->|本机 HTTP| F["鉴权后分发到 runtime-rest-routes.ts"]
    F --> G["Store、Adapter 或 AgentLoop"]
```

关键规则：

- Core renderer 模块不能自己拼 URL；使用 `DesktopRuntimeClient`。纵向 Feature 使用 contracts 声明的 typed operation 与宿主注入的 `FeatureOperationTransport`。
- Renderer 提交本机路径、方法和请求体。可选的 `requestId` 用于取消，`responseMode` 控制错误如何跨 IPC 返回。地址和认证头由 main 设置。
- Main 只代理 `/health` 和 `/v1/*`。
- Runtime 先鉴权再进入 REST 或 app-server 分发。
- 错误应保持结构化语义；不能靠解析任意日志文本判断业务结果。

REST 适合可重拉状态，例如 config、thread snapshot、projects、usage、Skills、MCP 和 plugins。

## Thread SSE

```mermaid
flowchart TD
    A["useRuntimeClientState"] --> B["client.subscribeEvents(threadId, sinceSeq)"]
    B --> C["Preload 的 startSse()"]
    C -->|runtime:subscribe IPC| D["RuntimeHost 持有 SSE 连接"]
    D --> E["GET /v1/threads/:id/events"]
    E --> F["先订阅实时事件并缓冲"]
    F --> G["回放历史或同步快照，再续接增量"]
    G --> H["主进程按批转发"]
    H -->|runtime:event IPC| I["界面 applyRuntimeEvent()"]
```

### 顺序和恢复

- Store 为每个 thread 分配递增 `seq`。
- SSE 先订阅 event bus 并缓冲 live event，再回放 `seq > sinceSeq` 的持久化事件。
- `sinceSeq` 早于 transient-event 保留窗口，或重连积压超过 512 个序号时，runtime 发送分页 snapshot resync；
  Electron main 先 flush 旧 batch，再把 resync 作为独立原子 batch 转发。
- Main 的 SSE 解析器只扫描新到的数据片段，兼容跨分片的 CR/LF 与 UTF-8 字符，不反复复制、分割整个未完成帧。
- Preload 为每个订阅维护 `subscriptionId`，避免旧连接的事件投递给新订阅。
- Renderer 只接受当前线程且 `event.seq > thread.lastSeq` 的事件。
- 线程列表摘要通过非运行期短 debounce 或运行期单一 polling 收敛，不为每个 delta 重拉。
- 幂等 runtime GET 遇到 loopback transport 失败时短重试一次；后台投影刷新失败保留旧状态。
- Turn 写请求不盲重试。Renderer 为提交生成 `clientId`，响应丢失时从持久化 thread
  snapshot 对账已开始的消息或 queued input，再决定是否展示错误。

SSE 是增量优化，不是唯一恢复手段。重新进入线程时仍可通过 REST snapshot 恢复。

### 大会话的资源边界

- 会话页通常请求 160 条记录，尽量保持同一问题完整，每页最多 200 条，更早记录可按游标读取。活跃轮次保留所有已加载的助手片段。历史轮次的单个助手组默认展示最后 160 个片段和尚未结束的工具片段，展开历史可查看完整内容。
- 每页独立携带所涉及回合的完整文件操作索引，仅包含操作 ID、文件路径和增删统计。历史页按回合合并索引，汇总及撤销/重新应用不依赖消息窗口；索引不复制差异正文或撤销补丁。
- 文件差异在生成及历史存储投影时，每个文件独立保留最多 240 行、24,000 个内容字符，保证多文件 patch 的后续文件仍可按需查看；向桌面传输时，整批 patch 共用该预算。二进制删除只生成文件元数据。`turn.diff` 汇总也有 64,000 字符上限。
- 完整撤销补丁保留在 runtime 的工具数据中，预览字符串、REST 页面与 runtime SSE 不传输补丁正文。历史差异在选中会话时按需生成有界投影，原始事件不改写；不新增启动全库扫描或强制迁移。
- 正常接收 SSE 时减少重复快照读取，至少每五秒对账一次，避免持续事件掩盖漏掉的终态。事件流安静两秒后恢复常规轮询；先比较 `knownSeq` 和 `knownActiveTurnId`，未变化返回 `null`，变化才读取分页快照。工作区状态查询只读取会话归属元数据。
- 主会话和观察会话检测事件序号缺口；即使后续事件推进到最新序号，也必须单独执行无条件快照恢复。恢复请求合并并发缺口，失败或过期响应重试，切换会话/卸载后丢弃迟到响应。
- `pnpm benchmark:large-thread` 使用 430 条消息和三个模拟二进制删除记录，对比旧数据体积、读取投影和分片解析开销，不访问用户数据。

## 一次 Agent turn

### 准入

`POST /v1/threads/:id/turns` 进入 server 后：

1. 检查数据迁移准入状态。
2. 校验线程、输入、附件和模型能力。
3. 如果线程已有 active task，普通输入转入持久化发送队列。
4. 否则创建 turn task 并异步执行。

### 执行

```mermaid
flowchart TD
    A["AgentLoop"] --> B["RuntimeTurnRunFactory"]
    B --> C["RuntimeAgentTurnRunner"]
    C --> D["RuntimeSamplingContextBuilder"]
    D --> E["RuntimeModelSampler"]
    E --> F{"模型请求工具吗"}
    F -->|是| G["RuntimeToolCallExecutor"]
    G -->|带上工具结果重新采样| D
    F -->|否，完成答复| H["RuntimeTurnFinalizer"]
```

主要阶段：

1. 写 `turn.started` 和用户消息事件。
2. 每个 sampling step 解析一次 `RuntimeEnvironment`。
3. 读取最新 config、memory、Skill、MCP、工具面和 project instructions。
4. 在采样边界校验并安装可复用的后台压缩候选；必要时执行前台压缩，启用后台模式时在软阈值预计算稳定窗口。
5. 规范化模型历史和 provider replay metadata。
6. 流式发布 assistant item、text/reasoning delta 和 tool call preview。
7. 路由工具，执行审批、权限检查、预览和结果落盘。
8. 若模型继续请求工具则重复 sampling。
9. 累计 usage、完成消息、标题、review 与显式 memory。
10. 写 `turn.completed`；被动 memory 抽取进入可取消后台队列，启用后台压缩时也可预计算完成后的稳定窗口。

Notifications Feature 通过 EventBus 的全局实时订阅观察已持久化的完成事件，异步读取
该轮最终回答并请求系统通知。Main 在发送前判断窗口焦点，仅在应用处于后台时展示
自动完成通知；发送失败或缓慢不阻塞 turn 结束。此订阅不回放历史、不依赖 renderer
当前对话，也不在启动时读取线程。业务规则见 [系统通知](../features/notifications.md)。

取消和错误由 termination coordinator 串行化，确保一个 turn 最多只有一个有效终态。

### 输入队列和 steer

Active turn 期间的普通提交默认进入线程级 FIFO 队列。用户显式“立即发送”时，普通消息可以在安全检查点作为 steer 加入当前 turn；Goal 保持独立轮次。完整状态机见 [Active turn 发送队列](../designs/current/queued-turn-inputs.md)。

## 内置浏览器控制

用户看到的浏览器标签位于 renderer 的 `<webview>`；可信控制面位于 Electron main：

```mermaid
flowchart TD
    A["BrowserToolHost"] --> B["BrowserRuntimeTools"]
    B --> C["HttpBrowserControlClient"]
    C -->|带认证的本机 HTTP| D["BrowserControlServer"]
    D --> E["DesktopBrowserController"]
    E --> F["ElectronBrowserCdpAutomation"]
    F -->|CDP| G["目标网页的 WebContents debugger"]
```

关键点：

- Renderer 注册 React tab ID 与 guest `webContents.id`，main 校验 host 和专用 session。
- Runtime 只得到固定命令：tabs、snapshot、click、type、scroll、key、navigate、wait。
- Main 不暴露任意 JavaScript、Electron API 或原始 CDP。
- Snapshot 合并 DOM、Accessibility、布局和可见文本，生成短生命周期 ref。
- 页面内容以外部不可信上下文返回模型。
- click、type 和可能提交/删除内容的 key 继续走工具审批链。

详情见 [main 浏览器模块](../features/browser.md)。

## App-server / SWE 链路

`POST /v1/swe/app-server` 是与 renderer REST 平行的 JSON-RPC 入口。它通过 `server/app-server/*` 映射线程、配置、审批、文件、命令执行和动态工具；通知通过单独 SSE 发送。

不要把 app-server notification 当成 `RuntimeEvent`。映射层可以从 runtime 事件产生协议通知，但两者有不同的 contract 和连接生命周期。详见 [SWE / app-server](../core/contracts/swe-app-server.md)。

## 关闭与迁移准入

正常关闭按依赖逆序进行：

1. Main 先停止 Updater 定时检查等新的外围工作。
2. Runtime server 停止接收新请求并关闭 SSE。
3. 终止 app-server command/fs manager，`AgentLoop.shutdown()` 取消并排空 turn、后台 memory 和压缩生成，之后刷入事件。
4. 等待已进入的 HTTP handler 完成，dispose Runtime Feature composition（其中 MCP scope 关闭连接），再关闭后台 shell 和 thread store。
5. Main dispose Feature composition；scope 先拒绝新 IPC，排空已进入的操作，再关闭 Browser server、Network Proxy 的 browser/fetch/relay、Terminal PTY 和 Updater 传输并撤销 handler。
6. 关闭 native bridge。

数据根迁移要求 runtime 通过 stdin 控制协议正常退出并返回 0。超时后使用的终止信号只能算迁移失败，不能把未排空状态误判为安全。

## 排查顺序

请求没有生效时，按边界逐层检查：

1. Feature 是否调用了正确的 client 方法。
2. `client.ts` 是否构造了正确 path/body。
3. Preload/main IPC 是否注册且 sender 校验通过。
4. `RuntimeHost` 是否 ready，path 是否被允许。
5. REST route 是否进入正确 handler。
6. 状态改变是否先写事件/Store。
7. SSE 是否从正确 `sinceSeq` 续订。
8. Renderer reducer 是否认识该事件。

Turn 卡住时再检查 active task registry、approval、tool process、provider stream、termination event 和线程摘要的 `activeTurnId`。
