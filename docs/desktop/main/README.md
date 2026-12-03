# Electron main

源码目录：`apps/desktop/main/`

Electron main 是桌面可信边界。它负责应用生命周期、窗口、IPC、本机系统能力和 runtime 子进程；Agent 业务逻辑留在 `packages/desktop-runtime`。

## 目录职责

| 源码 | 职责 | 详细文档 |
| --- | --- | --- |
| `src/index.ts` | 启动模式判定、窗口和服务组装、生命周期 | 本文 |
| `src/composition/` | Main FeatureHost、宿主 Capability adapter、静态 settings catalog | [Feature Composition](../../architecture/feature-composition.md) |
| `src/data-root/` | 数据根定位、迁移、恢复、旧根清理 | [数据根](data-root.md) |
| `src/runtime/` | RuntimeHost、bundled tools、native bridge、进程环境 | [Runtime 与 IPC](runtime-and-ipc.md) |
| `src/ipc/` | 按能力注册 main IPC 与 sender 校验 | [Runtime 与 IPC](runtime-and-ipc.md) |
| `packages/features/browser/src/main/` | `<webview>` 注册、CDP 自动化、控制 server 与浏览器扩展 | [浏览器](../../features/browser.md) |
| `src/security/` | `safeStorage` 加解密和 credential vault | [Runtime 与 IPC](runtime-and-ipc.md) |
| `src/window/` | frame、窗口状态、surface、splash | [本机能力](native-capabilities.md) |
| `src/diagnostics/` | 诊断上报隔离、受限异常快照 | [Diagnostics](../../features/diagnostics.md) |
| `packages/features/diagnostics/src/main` | 诊断文件写入、轮转、日志目录 IPC | [Diagnostics](../../features/diagnostics.md) |
| `src/app-identity.ts` | Windows 应用、任务栏和开始菜单身份、按需注册开发通知品牌 | [系统通知](../../features/notifications.md) |
| `packages/features/review/src/main` | Git review 状态、watcher、IPC 与 stage/unstage/discard | [本机能力](native-capabilities.md) |
| `packages/features/workspace-apps/src/main` | 外部应用检测、平台启动参数与 IPC | [本机能力](native-capabilities.md) |
| `packages/features/updater/src/main` | release metadata、下载源、checksum、安装包与 IPC | [本机能力](native-capabilities.md) |
| `packages/features/windows-sandbox/src/main` | sidecar、信任快照、受限出口与 IPC | [Windows 原生沙箱](../../designs/current/windows-native-sandbox.md) |
| `src/workspace/` | 宿主文件打开、生成图片动作 | [本机能力](native-capabilities.md) |
| `src/i18n/` | main 原生菜单与提示文案 | [本机能力](native-capabilities.md) |

## `src/index.ts` 的职责

`index.ts` 是 composition root，不是放业务逻辑的通用位置。它主要做五件事。

### 1. 早期启动

- 为未打包开发实例选择独立的 bootstrap 与默认数据根；正式版沿用既有路径。
- 取得 bootstrap 实例锁。
- 解析数据根 boot mode。
- 在 Electron 创建 session 前设置 `userData` 与 `sessionData`。
- 创建 `DesktopDataRootCoordinator`。

这部分位于模块顶层是有意的：等待 `app.whenReady()` 后再选 profile 已经太晚。

### 2. 正常窗口

- 读取并跟踪窗口 bounds/maximized 状态。
- 创建主 `BrowserWindow` 和同窗 splash。
- 配置 context isolation、sandbox、custom frame 与平台图标。
- 拦截外链和 `<webview>` attach。
- 等待 renderer 首帧后揭示工作台。

窗口首轮 renderer 资源和本机服务就绪后，`window/renderer-recovery.ts` 监听桌面文档的 `render-process-gone`，记录 reason/exitCode；非正常退出仅在窗口可见且未最小化时延迟重载同一受信入口，不重新准备服务、不创建另一套 runtime、不抢焦点。隐藏窗口等到 show/restore/focus 后再恢复；正常退出、应用退出和更新安装期间不启动恢复。自动恢复最多连续尝试两次，成功加载后须稳定运行一分钟才重置预算，避免崩溃循环；`unresponsive` 只记录诊断，不因暂时卡顿强制丢弃编辑。恢复沿用窗口 session slot 和已持久化会话，无法挽回进程退出前尚未保存的内存状态。Runtime SSE 订阅随文档的崩溃、销毁或非同文档主框架导航释放，防止旧连接在重载后继续存活。

`composition/diagnostics-main-binding.ts` 在单实例锁确认后、任何窗口创建前建立进程级诊断 writer，注册 app 级 renderer/原生子进程退出和窗口无响应监听。记录不依赖标准输出、renderer 或其他 Feature 就绪；bootstrap 日志位置不随数据根迁移改变。

文件写入、轮转和目录访问归 Diagnostics Feature，启动、runtime 子进程、renderer 自动恢复和 GPU 等进程异常通过共享 reporter 上报；这些采集点留在原生命周期 owner 中。日志异步限量写入，设置通过 Feature preload 的 `diagnostics.getLogDirectory` / `openLogDirectory` 访问固定目录。完整边界与保留规则见 [Diagnostics](../../features/diagnostics.md)。

Windows 任务栏和系统托盘使用无透明外边距的 `assets/build/icon-windows.png`，安装包/可执行文件使用由同一画面生成的多尺寸 `assets/build/icon.ico`；macOS 继续使用保留平台留白的 `icon.icns` / `icon.png`。

Windows 开发窗口在显示前通过 `setAppDetails` 配置开发 AppUserModelID、`icon.ico` 和完整的 relaunch 信息。首帧后后台准备该身份的开始菜单快捷方式：Windows 优先读取匹配快捷方式的图标，单独设置窗口属性不足以覆盖 Electron 自动创建的入口。宿主保留 Electron 的快捷方式文件名、目标、工作目录与通知激活 CLSID，更新 Setsuna 图标和应用参数；不会修改其他应用的入口。正式版由安装器快捷方式和应用可执行文件提供任务栏身份。

### 3. 本机服务组装

按依赖顺序启动：

1. Desktop 环境与 bundled ripgrep。
2. Credential vault 与 `DesktopNativeBridgeServer` 容器。
3. Main Feature composition；Network Proxy Feature 启动代理服务与浏览器路由，Browser Feature 启动 controller 和独立 control server，Terminal、Updater 等 Feature 注册服务与 IPC。
4. 启动 native bridge，再创建 `RuntimeHost`，注入 Browser Feature 与 native bridge 的地址/token；runtime 启动与 renderer 资源加载并行。
5. 初始化 Updater 的持久下载源和其余宿主 IPC，再通过 `desktop.whenReady()` 放行 renderer 业务初始化；renderer 首帧后才启动自动检查。

Runtime 依赖 Browser Feature/native bridge 的地址和 token，因此相应 provider 必须先激活；关闭时先停止 runtime consumer，再 dispose Main Feature composition。

启动速度是全局硬性指标，现有功能与后续新增功能都必须遵守 [启动性能约束](../../architecture/runtime-flows.md#启动性能约束硬性)。Feature setup 只等待核心可用所必需的工作；外围恢复、扫描、预热、自动检查与网络请求不得进入 runtime/renderer 就绪等待。Browser Feature 提供控制地址和注册 IPC 后就交还激活流程，扩展独立后台恢复，失败或超时不会延长 splash；关闭时取消等待并阻止迟到加载复活服务。

### 4. 维护窗口

数据迁移、恢复或旧数据导入时：

- 使用隔离临时 profile。
- 只注册 data-root、window 和必要 desktop IPC。
- 不启动 runtime、browser control、terminal 或 updater。
- 由 renderer 的数据根页面驱动状态机。

### 5. 关闭

侧栏会话支持在新窗口打开。`window/registry.ts` 只登记宿主创建的桌面窗口，`window/thread-windows.ts` 校验会话后加载同一 renderer，并通过窄 IPC 提供窗口的初始会话 ID。所有窗口共享 runtime 和 Main Feature 服务；renderer readiness、快捷键、文件监听和浏览器菜单按窗口分别维护。注册器通过每个窗口唯一的 `closed` 监听器释放各订阅；退订同时移除清理回调，避免服务重启后累积监听器。

最后一个桌面窗口关闭和 app quit 都收敛到幂等的服务关闭流程。关闭其中一个窗口只释放其订阅和本机视图，不停止其他窗口的 runtime。要先停止 Updater 定时检查等新工作，再排空 runtime，随后 dispose Main Feature（Review 撤销 handler/watcher，Terminal 撤销 handler 并关闭 PTY，Updater 撤销 handler 与下载），最后关闭 native bridge；重复 quit 事件不能启动两套 shutdown。

Windows 用户可选择关闭窗口时直接退出或隐藏到系统托盘。托盘模式只隐藏原窗口并保持本机服务运行；托盘图标负责恢复窗口，右键菜单提供打开与显式退出。若托盘初始化失败，关闭行为必须回退为直接退出。

## Main 中应该放什么

适合放在 main：

- Electron `BrowserWindow` / `WebContents` / `session`。
- 系统文件选择器、clipboard、shell、safeStorage。
- `node-pty` 和本机进程。
- 需要隐藏 token 的 loopback server。
- 跨平台应用发现和安装包处理。

不适合放在 main：

- Prompt、模型协议和工具循环。
- Runtime event reducer。
- Renderer 页面状态。
- 可由 runtime port/adapter 独立表达的业务规则。

## 新增 main 模块

1. 先判断能力是否真的需要 Electron/Node 信任边界。
2. 若能力具备独立业务 owner，放入 `packages/features/<feature>/src/main/`；宿主模块才留在 app main。
3. 在对应 Feature contracts 或共享 contracts 定义输入输出。
4. 注册窄 handler，并校验 sender；Feature handler 由其 scope 负责撤销。
5. 通过 preload composition 暴露固定子对象。
6. 在 scope/shutdown 中释放长期资源。
7. 测试镜像真实 owner；PTY 等真实进程边界放 integration。

## 测试入口

- `apps/desktop/main/test/unit/data-root/`
- `packages/features/browser/test/main/`
- `apps/desktop/main/test/unit/runtime/`
- `apps/desktop/main/test/unit/security/`
- `apps/desktop/main/test/unit/window/`
- `apps/desktop/main/test/unit/workspace/`
- `packages/features/review/test/{main,integration/main}/`
- `packages/features/workspace-apps/test/{main,renderer}/`
- `packages/features/terminal/test/integration/main/`
- `packages/features/updater/test/{main,renderer}/`

修改 `index.ts` 组装顺序时，除定向测试外至少运行 `pnpm typecheck`，因为跨模块 constructor 和 bridge contract 很容易在这里暴露漂移。
