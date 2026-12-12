# 窗口与本机能力

这篇文档覆盖 main 中除数据根、runtime/IPC 和浏览器之外的本机模块。

## Window

源码：`apps/desktop/main/src/window/`

### `state.ts`

- 读取和持久化窗口 bounds/maximized。
- 用当前 display work area 校正离屏窗口。
- 应用最小尺寸。
- 对 resize/move 写入做 debounce。

### `surface.ts`

根据平台决定 frame、titleBarStyle、traffic light 等 `BrowserWindow` 选项。macOS 使用原生标题栏语义，Windows 使用自定义 frame。

### `frame.ts`

Windows 自定义标题栏的双击等动作由原生窗口处理。最大化、全屏与焦点分开读取和广播，窗口关闭或注销时清理监听。焦点以原生窗口为准，内嵌浏览器获得焦点不会改变整窗外观。Renderer 先订阅再读取初始状态，迟到的快照不能覆盖刚收到的事件，首帧也无需等待快照。

主题偏好通过 `windowControls.setThemeMode` 异步同步给原生窗口，只接受已注册桌面窗口的主 frame，并返回原生侧实际解析后的浅色或深色，拒绝请求时返回 null。macOS 的 vibrancy 随 `nativeTheme.themeSource` 使用应用选择的浅色、深色或系统外观；Windows 保持 HWND 不透明，底衬随主题切换，支撑日间的半透明外框与侧栏。首次绘制不等待此同步；切回系统时先解除原生主题覆盖，再直接应用返回的实际主题，避免用仍被覆盖的 `matchMedia` 误判系统主题。迟到结果不能覆盖后续选择，系统模式的颜色变化也会刷新底衬。

### `splash/`

在主 native window 内用临时 `WebContentsView` 显示启动页，等待 renderer 首帧后揭示，避免 OS 做窗口交换动画。Splash 必须 sandbox，且不能加载业务 preload。

测试位于 `apps/desktop/main/test/unit/window/`。

## 截图和贴图窗口

[桌面 IPC](../../../apps/desktop/main/src/ipc/desktop-ipc.ts)收到 `desktop.captureScreenshot(hideWindow)` 后校验调用方，再按需加载[截图模块](../../../apps/desktop/main/src/screenshot/)。主进程负责跨窗口互斥、隐藏和恢复发起窗口、显示器变化时取消、释放快捷键，以及区分附件、复制、保存与贴图结果。选区和编辑器只加载[专用 preload](../../../apps/desktop/preload/src/screenshot-editor.ts)。

修改坐标或图像处理时，分别核对 Windows 物理像素和 macOS 显示器匹配。按钮和草稿归属从[截图全链路](../screenshots.md#代码与进程边界)查。网页截图由[内置浏览器](../../features/browser.md#favicon截图和设备模拟)负责。

## Review

宿主向 [Review](../../features/desktop-workbench.md#review) 注入主 renderer 的 sender 校验、已认证的文件预览 registry，以及调用默认模型的 RuntimeHost adapter。Review 在 main 将 workspace 解析为 Git root，接受相对于 Git root 的文件路径，拒绝绝对路径与越界路径。Git 参数按数组传入，丢弃未跟踪文件仅对普通文件生效。[Main 组装入口](../../../apps/desktop/main/src/composition/builtin-main-features.ts)

## Terminal

主窗口经固定 bridge 打开 PTY，session ID 由 main 生成。关窗只释放该窗口的会话，Feature 释放或应用退出时才关闭其余会话并撤销 handler。[终端会话与重连续读](../../features/desktop-workbench.md#terminal)

## Workspace apps 与文件动作

宿主传入应用 ID、workspace root、相对路径和可选行号。[Workspace Apps](../../features/desktop-workbench.md#workspace-apps) 负责应用检测和平台启动参数，宿主自己提供下列两类文件动作。[宿主文件实现](../../../apps/desktop/main/src/workspace)

### `file-opening.ts`

规范化 workspace root 与目标文件，保证目标仍在 workspace 内。支持编辑器 URI 和行号，但不通过 shell 字符串拼接。

### `generated-image-actions.ts`

处理聊天图片的复制、显示目录和另存为。生成图片使用 runtime 管理的 asset contract；用户图片附件只传 thread ID 和 attachment ID，由 main 通过 runtime 再次验证线程归属并读取。Main 校验图片魔数、MIME、大小和管理目录边界；另存为使用原生保存对话框和原始图片字节，取消不产生错误提示。

宿主文件动作测试位于 `apps/desktop/main/test/unit/workspace/`。

## Plugin Management

源码：`packages/features/plugin-management/src/{contracts,runtime,main,preload,renderer}/`

Plugin Management 是 Plugin catalog 和管理事务的纵向 Feature。runtime 入口登记聚合 snapshot、详情、市场安装/更新、卸载和 extension trust typed operations；main/preload 入口单独拥有本地目录选择桥。Feature 自己持有原生选择器标题文案，宿主只提供当前界面语言、可信 sender 判定、目录选择实现和 RuntimeHost 安装能力。

本地安装 operation 虽位于统一 `/v1/features/plugin-management/*` namespace，Electron main 的通用 runtime proxy 会拒绝该精确路径；只有 Feature IPC 在原生选择器返回绝对目录后才通过 main 内部 RuntimeHost 调用。renderer service 不持有也不传递路径。

## 系统通知

`packages/features/notifications/` 通过 Electron `Notification` 发送 macOS / Windows 原生通知，系统负责横幅和通知中心展示。Main 接收已有认证 native bridge 上的 Feature 请求；preload 只传递点击通知后的对话导航事件。详细边界见 [系统通知](../../features/notifications.md)。

## Network Proxy

宿主提供配置目录、凭据库、原子写入和系统代理 fetch。Updater 与 Terminal 只使用激活后的窄服务。删除代理先经 runtime 检查模型引用，再由 native bridge 执行；代理初始化失败时保持阻断，设置页仍可修复配置。[代理行为](../../features/desktop-workbench.md#network-proxy)

## Windows Sandbox

Runtime 通过 `ShellSandboxProvider` 请求沙箱。上游路由由 Network Proxy 解析，能否安全建立出口由 Windows Sandbox 决定；验证失败时拒绝执行。[Windows 原生沙箱](../../designs/current/windows-native-sandbox.md)

## Updater

宿主注入版本、下载路径和代理 fetch，并控制检查与停止时点。安装 macOS 更新 ZIP 前，`window/update-install.ts` 协调未保存文件、窗口关闭和 runtime 停机。[更新检查、校验与安装](../../features/desktop-workbench.md#updater)

## Desktop IPC 辅助能力

`ipc/desktop-ipc.ts` 组合 Electron：

- 目录选择器。
- 用户 profile。
- 外链和本地路径。
- Clipboard 图片。
- Workspace 文件复制路径、Reveal、预览。
- Renderer interface language 同步。

所有 URL 与路径都必须在 main 重做校验。`shell.openExternal()` 不能接受任意 scheme；本地文件动作不能信任 renderer 已经限制 workspace。

## Main i18n

`src/i18n/native-messages.ts` 只保存宿主原生菜单/提示需要的少量文案。单一 Feature 使用的原生文案（例如 updater 安装提示）留在 Feature 内；完整宿主 UI 翻译仍在 renderer `shared/i18n/`。

新增 main 文案时：

- 使用 contract 中的 `RuntimeInterfaceLanguage`。
- 保持 fallback。
- 不从 renderer 传入已拼好的安全敏感确认文本。

## 跨平台检查

修改本机能力时至少考虑：

- 路径分隔符和盘符。
- macOS app bundle/Helper。
- Windows custom frame、installer 与 shell。
- GUI 启动缺少 login-shell PATH。
- 应用不存在、被移动或启动失败。
- Unicode、空格和引号路径。
