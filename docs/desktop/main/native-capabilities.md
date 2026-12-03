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

处理 Windows 自定义标题栏双击等原生交互。`readWindowControlsState` 和 `observeWindowControlsState` 将最大化、全屏和焦点作为独立字段读取与广播，监听对应的原生状态事件；订阅由窗口 registry 在关闭或注销时清理。Renderer 根据状态展示窗口控件；日间外框与左侧栏底色在聚焦时设为 80% 不透明度、失焦时恢复为 100%，夜间始终为 100%。浅色「层次」预设失焦时，外框底色为 `#f6f6f6`，内侧栏底色为 `#fcfcfc`。焦点以原生窗口为准，切换到内嵌浏览器等 WebContents 不会触发失焦外观；初始状态读取不阻塞首帧，迟到快照不能覆盖较新的原生事件。

主题偏好通过 `windowControls.setThemeMode` 异步同步给原生窗口，只接受已注册桌面窗口的主 frame，并返回原生侧实际解析后的浅色或深色，拒绝请求时返回 null。macOS 的 vibrancy 随 `nativeTheme.themeSource` 使用应用选择的浅色、深色或系统外观；Windows 保持 HWND 不透明，底衬随主题切换，支撑日间的半透明外框与侧栏。首次绘制不等待此同步；切回系统时先解除原生主题覆盖，再直接应用返回的实际主题，避免用仍被覆盖的 `matchMedia` 误判系统主题。迟到结果不能覆盖后续选择，系统模式的颜色变化也会刷新底衬。

### `splash/`

在主 native window 内用临时 `WebContentsView` 显示启动页，等待 renderer 首帧后揭示，避免 OS 做窗口交换动画。Splash 必须 sandbox，且不能加载业务 preload。

测试位于 `apps/desktop/main/test/unit/window/`。

## Review

源码：

- `packages/features/review/src/main/`
- `packages/features/review/src/runtime/`
- `apps/desktop/main/src/composition/builtin-main-features.ts`

职责：

- 从 workspace 解析 Git root。
- 读取 unstaged、staged 与 branch diff。
- Branch diff 使用 `merge-base(baseRef, HEAD)`，并合并 untracked summary。
- Stage、unstage、discard unstaged。
- 限制 diff 行数、文件数和 untracked 文件大小。
- 通过 typed runtime operation 生成 commit message，并在 Feature 内维护 prompt 安全、输出归一化与 fallback。

安全规则：

- Renderer 传入的文件路径必须是 git-root-relative。
- 拒绝绝对路径和 `..` 逃逸。
- Untracked discard 只删除普通文件，不递归猜测用户意图。
- Git 命令参数使用结构化数组，不拼接 shell。

宿主 composition 只提供默认模型 runtime host adapter、受认证文件预览 registry 与主 renderer sender policy。Main integration 测试：`packages/features/review/test/integration/main/`。

Renderer 的 review 编排见 [Workspace](../renderer/workspace-and-debug.md)。

## Terminal

源码：

- `packages/features/terminal/src/main/`
- `apps/desktop/main/src/composition/builtin-main-features.ts`

`DesktopTerminalStore` 用 `node-pty` 管理：

- open
- write
- read/recover buffered events
- resize
- close / closeAll

规则：

- Cwd 必须是存在目录，默认用户 home。
- 根据平台选择 shell。
- 补齐可用 PATH、颜色变量并禁用 pager。
- 输出事件有有界缓存，renderer 重挂载可以从 sequence 恢复。
- 关闭窗口时只释放该窗口的 PTY。应用退出或 Feature 释放时撤销 IPC handler 并关闭其余会话。
- Session ID 由 main 生成，renderer 不能选择任意进程。

Integration 测试：`packages/features/terminal/test/integration/main/terminal-sessions.test.ts`。

## Workspace apps 与文件动作

Workspace Apps 源码：

- `packages/features/workspace-apps/src/{contracts,main,preload,renderer}/`
- `apps/desktop/renderer/src/composition/workspace-apps-feature-adapter.ts`

Workspace Apps 是纵向 Feature，拥有应用 DTO 与固定 IPC channel、平台应用检测和启动参数、preload 子桥，以及打开方式子菜单、图标、偏好和作用域样式。它检测 VS Code、Cursor、Finder/Explorer、Terminal、JetBrains 等应用；renderer 只传结构化 app ID、workspace root、relative path 和可选行号。通过终端打开文件时，由 main 构造固定的 Vim 命令并按目标 shell 转义路径。Feature scope 会排空在途操作并撤销 handler。

宿主 Workspace hook 负责当前 project、panel 和文件动作的编排，并通过 `workspace-apps-feature-adapter.ts` 使用应用图标、打开方式子菜单和偏好存取。对话标题旁的三个点菜单通过「打开方式」直接打开当前对话工作区，并保存选中的应用偏好；文件右键菜单复用同一个子菜单。Feature 不再注册顶部 launcher。Feature 测试位于 `packages/features/workspace-apps/test/`。

宿主的文件操作位于：`apps/desktop/main/src/workspace/`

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

源码：

- `packages/features/network-proxy/src/{contracts,main,preload,renderer}/`
- `apps/desktop/{main,preload,renderer}/src/composition/`

Network Proxy 是纵向 Feature：配置 store、凭据引用、受保护 loopback relay、浏览器 session 路由、Node fetch dispatcher、IPC/preload bridge、renderer 状态服务和完整设置页都由同一包拥有。宿主只注入配置路径、credential vault、原子 JSON writer、系统代理 fetch、主窗口和 runtime 删除入口；Updater 与 Terminal 只依赖 activation 后暴露的窄 `NetworkProxyMainService`。

删除代理必须经 runtime 配置 route，先校验模型 provider 引用，再由 native bridge 回调 Feature 完成真实删除。普通配置不保存密码，browser/runtime 看到的也只是 Feature 管理的 loopback relay；代理初始化失败时保持 fail-closed，但设置页仍可用于修复配置。

测试位于 `packages/features/network-proxy/test/`。

## Windows Sandbox

源码：

- `packages/features/windows-sandbox/src/{contracts,main,preload,renderer,runtime}/`
- `native/windows-sandbox/`
- `apps/desktop/{main,preload,renderer}/src/composition/`

Windows Sandbox Feature 拥有 sidecar 定位和 fail-closed 校验、UAC 状态机、curl 信任快照、固定端口认证出口、IPC/preload bridge、renderer 设置扩展以及 runtime request provider。Network Proxy 只解析 runtime 上游路由；沙箱 Feature 自己决定 direct route 是否可安全建立出口。Core runtime 通过 `ShellSandboxProvider` port 使用该能力，不导入 Windows 实现。

测试位于 `packages/features/windows-sandbox/test/`，完整安全边界见 [Windows 原生沙箱设计](../../designs/current/windows-native-sandbox.md)。

## Updater

源码：

- `packages/features/updater/src/{contracts,main,preload,renderer}/`
- `apps/desktop/{main,preload,renderer}/src/composition/`

Updater 是纵向 Feature：状态 DTO、IPC channel、main 状态机、preload 子桥、renderer 状态服务、设置扩展、顶栏提示、文案和 scoped CSS 都由同一包拥有。宿主只注入版本、数据/下载路径和网络代理 fetch，并控制 `initialize/start/stop` 时点。更新确认使用 renderer 共享弹窗，确认后再调用安装 IPC。

### `metadata.ts`

- 请求 GitHub latest release。
- 解析版本、asset 和 `SHA256SUMS`。
- 按平台/架构选择安装包。
- Asset 命名必须与 release workflow 保持一致。

### `download-sources.ts`

- 持久化默认 GitHub 或用户自定义下载源。
- 支持 URL prefix 与 `{url}` / `{encodedUrl}` 模板。
- 只改写安装包和 checksum 下载 URL；release metadata 仍来自 GitHub API。

### `updater.ts`

- 管理 check/download/open 状态机。
- 下载到用户 Downloads 下的专用目录。
- 校验 SHA-256。
- macOS ZIP 经原生验证后，由宿主 `window/update-install.ts` 协调未保存文件、窗口关闭与 runtime 停机，再交给 Squirrel 安装；DMG 仍打开文件位置。Windows 打开 installer。
- 下载期间切换源会取消并按新源重试。

常规开发实例允许手动检查版本；自动检查、下载和安装只在 packaged 或 `SETSUNA_DESKTOP_ENABLE_UPDATES=1` 时启用。Computer Use Lab 禁用更新。测试位于 `packages/features/updater/test/`。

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
