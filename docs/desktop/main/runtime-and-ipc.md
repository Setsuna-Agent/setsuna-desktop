# RuntimeHost、原生桥与 IPC

源码目录：

- `apps/desktop/main/src/runtime/`
- `apps/desktop/main/src/ipc/`
- `apps/desktop/main/src/security/`

这组模块把 renderer 和 runtime 接到 Electron main 持有的可信能力上，同时避免泄漏任意 IPC、token 或系统 API。

## RuntimeHost

入口：`src/runtime/host.ts`。HTTP/SSE 代理留在 Host；`runtime-process.ts` 持有子进程与恢复状态，`runtime-process-environment.ts` 解析启动环境，`runtime-process-control.ts` 处理端口、关闭与可取消等待。

### 启动职责

`RuntimeHost`：

- 分配本地端口并生成一次性 bearer token。
- 解析 runtime CLI、spawn cwd 和 Electron Node-mode 可执行文件。
- 注入数据根、内置 Skill/Plugin、browser control、native bridge 与 ripgrep 环境。
- 监听 stdout ready JSON 和 stderr 诊断。
- Ready 后请求 `/health`，只有健康检查成功才对外提供 request/subscribe。

开发环境可用 `SETSUNA_DESKTOP_RUNTIME_ENTRY` 指向编译后的 runtime CLI。Packaged 环境需要兼容 `app.asar`、unpacked native dependency 和平台 Helper 路径。

### 异常退出恢复

旧版本同步还原遗留的事务日志不会再被自动执行；启动阶段只读检查该日志，存在日志或无法确认其不存在时，在任何数据根写入、Store 或 Runtime 初始化之前进入现有数据恢复页面。须先离线检查并恢复原数据，确认事务已安全解决后再移走日志；不会自动清理回滚目录或凭据。

首次启动失败仍交给启动调用者处理。成功就绪的子进程意外退出时，先完成 main 持有的原生输入等资源清理，再按 1、2、4 秒退避尝试重启，最多三次。短暂就绪后再次崩溃不会重置预算；连续稳定运行一分钟后才恢复预算。资源清理失败时停止恢复，不能越过未释放的本机资源启动新进程。

并发 `start()` 共享同一次 ready/health 检查，整个握手最多 30 秒；失败或超时会先回收残留子进程。`stop()` 取消退避和未完成的启动，并等待子进程及原生资源退出；更新、迁移和正常退出不触发自动重启，显式再次启动会等待上次关闭完成。恢复调度不增加冷启动扫描、就绪等待或后台采样。

恢复复用同一 Host 和现有 renderer 订阅，保留页面与输入现场。新进程继续通过 Store 独占租约取得数据根；强制退出时可能要等待原租约到期，不能提前绕过。Runtime 在 ready 前将未完成 turn 持久化为取消并结算协作/Goal 状态，重连只读取状态和事件，不重发原来的写请求或工具操作。

### 请求代理

`RuntimeHost.request()` 只接受：

- `/health`
- `/v1/*`

它负责附加 Authorization、JSON 编解码和 transport 诊断。runtime 开发重载或崩溃恢复期间，
新请求和 GET 重试都等待子进程通过健康检查，再使用当前端口。启动失败会返回给等待中的调用方。
幂等 GET 在 loopback
连接失败时会短重试一次；POST/PUT/PATCH/DELETE 不会盲重试，因为响应丢失不能证明
runtime 没有执行写操作。最终 transport 错误必须携带 method/path、底层错误码和
runtime 子进程状态。Renderer 永远看不到实际端口、token 或 headers。

### SSE

Main 为每个 renderer 订阅创建独立 runtime SSE：

- 输入是 `threadId` 与 `sinceSeq`。
- 输出按最多 16ms / 128 条组成有序 `RuntimeEventBatch`，通过 `runtime:event` IPC 转发。
- Approval 与 turn 终态会立即 flush，并与之前待发增量保持同一顺序。
- unsubscribe、窗口销毁和 host shutdown 都会关闭连接。
- Event stream 错误通过订阅通道报告，不能让旧订阅污染新线程。
- 已接受的事件序号随订阅保存，连接异常抛出也不丢失；意外退出后使用新进程端口从该序号继续订阅，不重复派发已收到的事件。

### 关闭

优先关闭 runtime stdin 触发 graceful shutdown。数据迁移要求这个控制协议正常结束且退出码为 0；SIGTERM/SIGKILL 只能作为失败后的进程清理，不能算安全排空。

## Bundled tools 与环境

### `runtime/bundled-tools.ts`

- 解析开发或 packaged 的 ripgrep 路径。
- 校验平台/架构产物存在。
- 把绝对路径注入 runtime 环境。
- Packaged 模式缺失 bundled ripgrep 时直接失败，避免静默使用机器上的未知版本。

### `runtime/desktop-environment.ts`

负责在 GUI 启动缺少 login-shell PATH 时补齐桌面进程环境。必须保留已有显式变量，并避免把平台 shell 行为硬编码为单一系统。

## 原生 bridge 与凭据

### `runtime/native-bridge-server.ts`

原生 bridge 是 runtime 到 main 的窄 loopback API。目前承载需要 Electron 信任边界的能力，例如：

- Credential vault 读写/删除。
- 受控打开外链。

Server 使用独立随机 token。Runtime 通过 `HttpDesktopNativeBridge` port adapter 调用，renderer 不参与。

### `security/credential-encryption.ts`

把 Electron `safeStorage` 适配为加解密接口。要明确处理平台不支持或加密不可用，不能把明文伪装成已加密结果。

### `security/credential-vault.ts`

- 在 data root 内持久化加密凭据。
- 对 key、payload 和文件格式做 normalization。
- 使用原子写入。
- 不向 list/status 调用返回 secret 明文。

Runtime 的 `secrets.json` 只保存适合 runtime 管理的 secret 状态；需要 OS-backed 加密的凭据通过原生 bridge 管理。

## IPC 目录

`src/ipc/` 按能力拆分，避免所有 handler 堆在 `index.ts`。

| 文件 | Namespace / 职责 |
| --- | --- |
| `runtime-ipc.ts` | runtime request、attachment upload、SSE subscribe/unsubscribe |
| `data-root-ipc.ts` | 数据根状态、扫描、迁移、恢复、旧根清理 |
| `desktop-ipc.ts` | 目录选择、profile、clipboard、图片、本地路径与外链 |
| `file-drag-ipc.ts` | 宿主主 frame 的原生文件拖出、工作区内文件 drop 解析；路径与图片资产校验由 `workspace/file-drag.ts` 复用现有 owner |
| `window-ipc.ts` | minimize/maximize/close、标题栏 scale |
| `sender.ts` | 已登记桌面窗口的 sender 校验，拒绝未登记窗口与 webview guest |

`window/thread-windows.ts` 提供 `window-control:open-thread` 和 `window-control:get-session-context`：校验来源窗口与目标会话，创建共享 runtime 的桌面窗口，并返回启动会话和窗口恢复键。Registry 为主窗口、按会话打开的附加窗口分配独立槽位；同时打开同一会话的窗口不会共享恢复键，关闭后再次打开复用空闲槽位。槽位分配只使用已登记窗口，不读取磁盘或增加启动等待。`desktop:when-ready` 按 sender 保存 readiness，关闭一个窗口不会撤销其他窗口的 handler。

Browser 的 tab 注册、active tab、截图、favicon、设备模拟和扩展 IPC 由 `packages/features/browser/src/main/` 持有，固定桥在该 Feature 的 preload 入口组装，不再有宿主 `browser-ipc.ts`。

`window/thread-deletion.ts` 在转发线程 DELETE 前串行检查所有桌面窗口。目标会话及子会话存在文件草稿时，在发起窗口确认是否放弃修改并删除；文件操作未完成或窗口无法响应时不执行删除。取消以结构化结果返回，renderer 不将其当成操作失败或已删除。

Review 的固定 handler、Git 状态和变更监控已由 `packages/features/review/src/main/` 拥有。它监听 worktree、worktree Git 目录及共享 Git 目录，合并事件并过滤 ignored 文件后，只向 renderer 发布失效通知；具体 diff 仍由带当前比较基准的 `get-state` 请求生成。Commit message typed operation 由 `packages/features/review/src/runtime/` 登记；宿主 composition 只注入默认模型 adapter、preview registry 与 sender policy。

Terminal 的固定 handler 已由 `packages/features/terminal/src/main/ipc.ts` 拥有，并通过 Main Feature scope 注册/撤销；app main 的 composition root 只提供环境与 renderer event 出口。

Terminal IPC 按创建会话的 WebContents 记录归属，读写、附着、重启和关闭只接受所属窗口。窗口销毁时释放其全部会话，其他窗口和共享 Feature 继续运行；窗口关闭期间尚未完成的创建请求在返回时立即释放会话。Feature 退出时也会撤销窗口监听。

Updater 的固定 handler、channel contract 和状态机由 `packages/features/updater/src/{contracts,main}` 拥有。Main composition 只注入版本、路径与代理 fetch；Feature scope 排空在途检查后撤销全部 handler。更新就绪确认由 renderer 共享弹窗显示，确认后才通过安装 IPC 打开安装包或重启。

Network Proxy 的固定 handler 和 channel contract 由 `packages/features/network-proxy/src/{contracts,main}` 拥有。Main composition 注入配置、凭据、系统 fetch 与 runtime 删除入口；Feature scope 负责撤销 handler、停止 browser proxy 更新并关闭 fetch dispatcher 与通用 relay。

Plugin Management 的本地 Bundle 目录选择、可信 renderer 校验和固定 IPC 由 `packages/features/plugin-management/src/{contracts,main,preload}` 拥有。绝对路径只由 main 传给 runtime 的受保护 typed operation；通用 renderer runtime proxy 会拒绝该路径，Capabilities renderer 只能通过 Feature 子桥触发原生选择器。

Windows Sandbox 的 sidecar 资源、UAC 生命周期、固定 IPC、curl 信任快照与受限出口由 `packages/features/windows-sandbox/src/{contracts,main}` 拥有。Main composition 只注入可信 renderer 判定和 runtime 路由解析；native bridge 通过激活后的窄服务取得一次性认证环境。

Workspace Apps 的固定 handler、应用检测和平台启动参数由 `packages/features/workspace-apps/src/{contracts,main}` 拥有。Feature scope 会先排空在途打开/检测操作，再撤销全部 handler；宿主 composition 只登记该 Feature，不再持有业务实现。

## IPC 设计规则

### 固定命名

Channel 使用领域前缀，例如 `runtime:*`、`desktop-data-root:*`、`browser:*`。不要增加“任意 channel invoke”或把 channel 名从 renderer 输入传入。

### 校验 sender

Main handler 要确认请求来自 `DesktopWindowRegistry` 登记的可信桌面 renderer。Browser guest 相关调用还要核对：

- `guestContents.hostWebContents` 是主 renderer。
- guest 属于内置浏览器 partition。
- tab ID 与 `webContents.id` 映射一致。

### 结构化数据

- 输入输出使用 contracts 类型。
- 错误保持可展示的稳定语义。
- 长期事件返回 unsubscribe。
- 二进制/图片通过明确受限的 payload 或 asset ID 传递。
- 本地路径在 main 再次规范化，不能相信 renderer 已检查。

### 生命周期

注册函数需要能够：

- 访问当前活跃 service，而不是捕获已销毁对象。
- 在窗口销毁后停止推送事件。
- 对 data-root 等状态订阅返回 unregister。
- 在重复创建窗口时避免残留重复 handler。

## 新增一条桌面 API

完整路径：

1. `packages/contracts/src/desktop.ts`、Feature contracts 或相应领域 contract。
2. Main 的 domain service/helper，独立业务能力优先进入 Feature main owner。
3. App main IPC 或 Feature-owned 固定 handler。
4. Host preload namespace 或 Feature preload contribution。
5. Renderer hook/feature。
6. Main 单元测试、renderer helper 测试。

如果能力本质属于 runtime 数据或 Agent 行为，应走 Runtime REST/port，而不是新增 main IPC。

## 任务防休眠、全局唤起与托盘

`DesktopActivityPreferencesController` 持有设备级 `activity-preferences.json`。一般设置提供任务期间防休眠和单个全局唤起快捷键，两项默认关闭；快捷键冲突或持久化失败保留原设置。只注销自身的快捷键，不影响 Computer Use 的紧急停止键。托盘的「新建对话」经窄 preload 事件进入现有全局新对话流程。

Runtime 在恢复结束后观察实时持久化事件，用 stdout 控制帧 `{type:"activity",activeTurns:N}` 报告实际活动轮次。排队输入不会计入；完成、取消、失败和 shutdown 清理计数。Main 只接受当前子进程的帧，进程退出清零。多个任务共用一个 `prevent-app-suspension` blocker，允许屏幕息屏；未开启偏好时不申请 blocker。

偏好恢复在首帧等待结束、splash reveal 之后后台执行，不加入 `whenReady` 或 runtime health 关键路径。启动观察仅注册内存监听，不读取历史、不请求网络。销毁时立即释放 blocker、已注册及保存中的快捷键；迟到读取不能重新注册。

## 测试

重点测试：

- `apps/desktop/main/test/unit/runtime/host.test.ts`
- `apps/desktop/main/test/unit/runtime/runtime-recovery.test.ts`：退避上限、原生清理、并发启动、超时及关闭取消。
- `apps/desktop/main/test/integration/runtime/runtime-recovery.test.ts`：真实 CLI 子进程强制退出后的 Store 恢复、原订阅续接和不重放请求。
- `apps/desktop/main/test/unit/runtime/bundled-tools.test.ts`
- `apps/desktop/main/test/unit/runtime/desktop-environment.test.ts`
- `apps/desktop/main/test/unit/runtime/native-bridge-server.test.ts`
- `apps/desktop/main/test/unit/security/credential-encryption.test.ts`
- `apps/desktop/main/test/unit/security/credential-vault.test.ts`

IPC 的领域行为通常由被调用 service 的测试和 renderer bridge/client 测试共同覆盖；新增复杂校验时应为 IPC helper 提取可测试的纯函数。
