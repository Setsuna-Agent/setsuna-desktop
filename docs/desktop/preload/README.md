# Preload bridge

[桌面 preload](../../../apps/desktop/preload/src/index.ts) 用 `contextBridge` 暴露 `window.setsunaDesktop`，封装 IPC 调用和订阅清理。业务状态由调用方或主进程维护。

## 不同页面加载的入口

[Electron 构建配置](../../../scripts/build-electron.ts)分别生成以下文件。先确定代码在哪个页面执行，避免在只需要一项能力的页面加载整套桌面桥。

| 产物 | 用在哪里 | 能力范围 |
| --- | --- | --- |
| [`index.cjs`](../../../apps/desktop/preload/src/index.ts) | 桌面窗口 | 组装宿主与 Feature 的固定方法、通知和取消订阅 |
| [`startup-splash.cjs`](../../../apps/desktop/preload/src/startup-splash.ts) | 启动占位页面 | 读取已保存的主题，通知主进程并尽早应用配色。读取失败时跟随系统。 |
| [`screenshot-editor.cjs`](../../../apps/desktop/preload/src/screenshot-editor.ts) | 截图选择、编辑和贴图窗口 | `window.screenshotEditor` 提供载入画面、选区、取色、贴图移动、完成和取消等专用操作 |
| [`browser-extensions.cjs`](../../../packages/features/browser/src/preload/extension-actions.ts) | 浏览器扩展上下文 | 在扩展脚本前初始化标签、界面、系统和用户脚本适配。[扩展兼容范围](../../features/browser.md#chrome-扩展商店) |

## API namespaces

查一个方法先确定它由谁提供。宿主维护 `runtime`、`dataRoot`、`desktop` 和 `windowControls` 等基础桥，方法签名见[桌面契约](../../../packages/contracts/src/desktop.ts)。浏览器、Git、终端等 Feature 自己声明和注册子桥，具体入口见 [preload 组装清单](../../../apps/desktop/preload/src/composition/builtin-preload-features.ts)。[Preload 入口](../../../apps/desktop/preload/src/index.ts) 将它们合为一个对象，再通过 `contextBridge` 暴露给 renderer。

### 窗口与原生编辑

`windowControls.executeTextEdit` 只接受 `cut`、`copy`、`paste`，Main 校验调用来自登记的宿主窗口主 frame，并在该窗口执行原生编辑命令。Renderer 在菜单关闭后恢复原选区；剪贴板数据继续经过现有编辑器的 clipboard 事件，不通过此 API 直接读写。

`windowControls.getState` 与 `onStateChange` 传递 `DesktopWindowControlsState`，包含 `maximized`、`fullScreen` 和 `focused`。初始读取校验宿主主 frame，原生变化只发送给对应窗口；renderer 先订阅再异步读取，避免迟到的初始状态覆盖刚发生的全屏切换，不进入启动等待链路。

`desktop.revealPath` 用于在系统文件管理器中定位 Skill 等工作区外的应用文档。Main 限制调用来自登记的宿主窗口主 frame，校验绝对路径和目标存在后调用 `shell.showItemInFolder`；它不读取文件内容，也不执行文件。工作区引用仍通过 `revealWorkspaceFile` 的 root + 相对路径边界校验。

### 截图和对话导出

工作台调用 `desktop.captureScreenshot(hideWindow)` 请求主进程按需创建独立窗口。只有「添加到草稿」成功会向输入框返回图片。具体输出、大小限制与并发处理见[截图与贴图](../screenshots.md#代码与进程边界)。

[对话导出 IPC](../../../apps/desktop/main/src/ipc/conversation-export-ipc.ts) 校验请求来自已登记宿主窗口的主 frame，按需生成文件。

- `desktop.saveConversationExport` 是直接保存接口，接收标题、`markdown | html | png` 格式与内容，系统保存对话框授权目标位置。当前[对话菜单](../../../apps/desktop/renderer/src/app/thread-menu/useThreadMenu.ts)和[消息选择](../renderer/chat.md#选择与导出消息)都先走下面的预览流程。
- `desktop.prepareConversationExport` 接收相同内容，在系统临时目录生成可立即打开的文件，返回文件名、路径、预览 ID 和 PNG 图片数据，不弹保存对话框。成功文件保留给外部查看器，关闭预览不删除；失败清理未完成的临时文件。
- `desktop.savePreparedConversationExport` 只接受预览 ID，主进程按来源 renderer 查找文件，再经系统对话框复制原文件；不接受来源路径，也不重新生成内容。返回保存后的文件名与路径，供预览切换打开和定位目标。

PNG 输入沿用静态 HTML，按需创建隔离的隐藏渲染窗口，禁用脚本、preload 与本机能力，仅允许网络图片资源。生成完整 PNG 后才写文件；渲染限制为 30 秒和 32,000 像素高度，超限返回失败而不截断内容，所有结束路径销毁渲染窗口。取消保存正常返回，失败由调用方显示 Toast。

### 诊断和文件拖放

`diagnostics.getLogDirectory` 和 `diagnostics.openLogDirectory` 不接受路径参数，仅向登记的宿主主 frame 返回或打开 main 选定的 bootstrap 日志目录。读取位置不触发磁盘访问，打开时才按需创建目录。

`diagnostics.reportRendererError` 仅供登记的宿主主 frame 上报[渲染异常](../../features/diagnostics.md)。Renderer 提取异常分类、React 错误码和有限调用位置，main 重新校验后写入固定的 `renderer-error` 事件。接口不接收自定义事件名、任意日志正文或文件路径。

`desktop.startFileDrag` 接收 workspace root + 相对文件路径，或现有 `DesktopImageInput` 图片引用。Main 校验宿主主 frame，复用工作区 canonical path 或受管图片资产边界，按需读取系统图标后调用来源窗口的 `webContents.startDrag`，支持拖到桌面、系统文件管理器和接收文件的其他应用。启动只注册 handler，不扫描或预读文件。`desktop.resolveWorkspaceFileDrop` 在 preload 用 `webUtils.getPathForFile` 读取真实 `File` 路径，再由 Main 校验并返回工作区内的相对文件路径；外部文件、目录和越界路径返回 null。文件树用它接回原生拖拽后执行已有移动操作，目录仍走内部拖拽。

## Runtime SSE 的细节

`runtime.startSse()` 需要处理订阅 ID 的异步竞态：

1. 先注册 `runtime:event` listener。
2. 调用 `runtime:subscribe` 获取 subscription ID。
3. ID 返回前到达的 batch payload 暂存。
4. 只投递 ID 匹配的 `RuntimeEventBatch`，不在 preload 重新拆成逐事件 callback。
5. 如果调用方已取消，立即请求 main unsubscribe。
6. 返回的 cleanup 同时移除 listener 和关闭远端订阅。

这避免快速切线程时旧 SSE 事件落到新线程，也保留 main 建立的渲染批次边界。
Batch 可以携带 `resync` snapshot，此时 `events` 为空也必须转发；preload 保持原子边界，
renderer 负责 owner/sequence 校验并在后续增量事件前采用该 snapshot，调试面板据此补读缺失的历史事件。

## 事件 API

事件方法返回取消订阅函数。以窗口状态为例，下面的函数返回清理操作，供调用方在卸载或更换窗口时执行。

```ts
function observeWindowFocus(onFocus: (focused: boolean) => void) {
  const desktop = window.setsunaDesktop
  if (!desktop) return () => {}
  return desktop.windowControls.onStateChange((state) => {
    onFocus(state.focused)
  })
}
```

不能暴露原始 `ipcRenderer.on`，也不能要求 renderer 自己记 channel 名。

## 安全规则

- 不暴露 `ipcRenderer`、`shell`、`fs`、`process.env` 或任意 invoke。
- 方法名和 channel 在 preload 中固定。
- 输入输出使用 contracts 类型。
- 不在 preload 缓存 token、secret 或业务 snapshot。
- 文件路径、URL 和 guest ID 仍由 main 二次校验。
- Listener 必须可取消，避免组件重挂载后重复处理。
- 不把 Electron event object 传给 renderer callback。

## 新增 API

1. 在共享 contracts 或 Feature contracts 声明窄子对象。
2. 在 main domain 模块实现能力。
3. 在所属 main 模块注册固定 handler/event；Feature 通过自己的 scope 释放 handler，宿主公共能力留在 main `src/ipc/`。
4. 在 host preload namespace 添加明确映射，或由 Feature preload module 向 `PreloadBridgeBuilder` 贡献子对象。
5. 在 renderer 增加 hook/helper。
6. 测试 main 行为和 renderer 调用。

如果方法需要大量本地状态机，状态机应留在 main service；preload 只做代理和 listener cleanup。

如果方法访问 runtime 数据，Core 使用 `DesktopRuntimeClient`，Feature 使用 typed operation transport；不要新建直达 main 文件存储的桥。

## 类型来源

Renderer 的 `window.setsunaDesktop` 类型来自 host contract 与已安装 Feature bridge contribution 的显式组合，不应另写重复方法签名；preload builder 会在 expose 前拒绝重复 key 和缺失实现。

## 验证

宿主 preload 由入口、Feature composition 和少量事件辅助模块组成，业务子桥位于各 Feature。验证重点是：

- `pnpm typecheck` 确认 bridge 两端一致。
- Main 对应模块单元测试。
- `apps/desktop/renderer/test/unit/services/runtime-client/client.test.ts`。
- 使用事件 API 的 hook/component cleanup 测试。
