# 截图与贴图

想让 AI 看报错窗口，可以把标注过的截图放进对话草稿。只需要对照两份内容时，选「贴到屏幕」即可。以下操作由你在桌面应用中发起。[截取内置浏览器页面](../features/browser.md#截图查找和设备模拟)和[授权 AI 控制桌面](../features/computer-use.md)各有独立入口。

## 截一张图发给 AI

1. 在对话输入框输入 `/`，选择「截图」或「隐藏窗口并截图」。后一项会暂时隐藏发起截图的窗口，退出截图时恢复。也可以用[截图快捷键](../guide/shortcuts.md#对话和截图)。
2. 移动鼠标，单击高亮的窗口，或直接拖出矩形区域。多屏时在目标屏幕上选取。选择前按 `C` 可复制光标处的十六进制颜色值。
3. 调整选区，用矩形、椭圆、直线、箭头、画笔或文字标出问题。发送前检查选区，裁掉不需要的内容，必要时使用马赛克。选中标注后可以删除，工具条支持撤销和重做。
4. 点「添加到草稿」，确认附件出现在要发送的对话中。写清希望 AI 关注的位置，再发送消息。例如「看右下角的错误信息，帮我定位是哪一步失败了」。

在设置页或其他应用中，也可以直接按截图快捷键。选择「添加到草稿」时，图片会回到最近使用的 Setsuna 窗口。焦点在消息编辑框时，图片会交给这次编辑。页面上没有输入框时，会打开该窗口保留的对话草稿。macOS 关闭最后一个窗口后，只要应用仍在运行，也可以截图。

## 把截图用在别处

| 操作 | 结果 |
| --- | --- |
| 复制图片 | 写入系统剪贴板，可在其他应用中粘贴。 |
| 另存为 PNG | 在系统保存对话框选择位置。取消保存就结束本次操作。 |
| 贴到屏幕 | 在发起窗口所在屏幕上显示置顶图片，拖动图片可以移动。悬停后点关闭按钮，或在贴图获得焦点时按 `Esc`。发起窗口关闭时，贴图随之关闭。 |

这三项都会结束本次编辑，草稿保持原样。编辑画面时，`⌘/Ctrl+C` 复制图片，`⌘/Ctrl+S` 保存，`Enter` 添加到草稿，`Esc` 或右键取消。正在输入文字、调色或操作按钮时，先结束对应控件的操作。

添加到草稿后，右键单击输入框里的缩略图或放大预览中的图片，选择「复制图片」，即可将原图复制到系统剪贴板。草稿中的附件会保留。

## 常见问题

| 现象 | 检查方法 |
| --- | --- |
| 再次触发没有反应 | 各窗口共用一次截图操作。先完成或取消已打开的截图。若后台快捷键不可用，到「设置 → 键盘快捷键」检查绑定，并尝试未被系统或其他应用占用的组合。 |
| 没有窗口高亮 | 直接框选区域。窗口列表读取失败时仍可框选。若单独截取窗口失败，编辑器会改用原屏幕图像的可见部分，检查有无遮挡。 |
| 切换显示器后选择消失 | 拔掉显示器或更改屏幕边界、缩放、旋转会取消本次操作。等显示设置稳定后重新截图。 |
| 提示截图超过附件大小限制 | 添加到草稿时，PNG 上限为 20 MiB。缩小选区后再试。 |
| macOS 提示需要录制屏幕 | 在系统设置中允许 Setsuna Desktop 录制屏幕，按系统提示操作后重试。 |
| Windows 开发版刚启动时无法截图 | 截图程序在 Electron 启动后后台编译。稍后重试，若终端出现 `screenshot helper preparation failed`，见[构建与启动](../development/build-and-release.md#scriptsstart-electron-devts)。 |

## 代码与进程边界

| 阶段 | 实现 | 维护时要保留的行为 |
| --- | --- | --- |
| 全局快捷键 | [系统注册](../../apps/desktop/main/src/screenshot/screenshot-shortcuts.ts) · [窗口分发](../../apps/desktop/renderer/src/app/controller/chatScreenshotShortcuts.ts) | 主进程按当前绑定注册，录制时暂停。只向最近聚焦的桌面窗口分发。macOS 无窗口时直接截图，确认添加后再打开窗口。 |
| 定位输入框 | [快捷键目标](../../apps/desktop/renderer/src/features/chat/composer/editor/chatScreenshotTarget.ts) · [附件状态](../../apps/desktop/renderer/src/features/chat/composer/chatAttachmentStore.ts) | 优先使用焦点所在的编辑框，其次是活动工作区草稿。无输入框时使用该窗口保留的草稿。草稿被替换或丢弃后，忽略旧请求返回的图片。 |
| 发起请求 | [桌面桥](../../apps/desktop/preload/src/index.ts) · [IPC](../../apps/desktop/main/src/ipc/desktop-ipc.ts) · [截图入口](../../apps/desktop/main/src/screenshot/capture-screenshot.ts) | `desktop.captureScreenshot(hideWindow)` 只接受布尔开关。主进程校验调用来源，按需加载截图模块，负责并发互斥、隐藏恢复和结果分流。 |
| 取得图像 | [屏幕与窗口采集](../../apps/desktop/main/src/screenshot/screenshot-source.ts) · [屏幕坐标转换](../../apps/desktop/main/src/screenshot/window-bounds.ts) | Windows 用[原生程序](../../native/screenshot-windows/Screenshot.cs)按物理像素采集。macOS 由 Electron 按显示器 ID 匹配画面。 |
| 选择与编辑 | [选区协调](../../apps/desktop/main/src/screenshot/screenshot-picker.ts) · [隔离窗口](../../apps/desktop/main/src/screenshot/screenshot-editor.ts) · [编辑器](../../apps/desktop/renderer/src/screenshot/) | 每个显示器一个选择窗口。选定后锁住其他窗口，结束时释放临时快捷键和屏幕监听。独立页面只获得[截图专用桥](../../apps/desktop/preload/src/screenshot-editor.ts)。 |
| 导出 | [截图契约](../../packages/contracts/src/desktop/screenshot.ts) · [大小限制](../../packages/contracts/src/desktop.ts) · [贴图窗口](../../apps/desktop/main/src/screenshot/pinned-screenshot.ts) | 校验操作和 PNG 文件头。`attach` 成功返回图片数据，`pin`、`copy`、`save` 成功或用户取消返回 `null`。失败以 `ok: false` 和错误信息返回。 |

改动选区或跨屏逻辑时，查看[使用模拟显示器的 Electron 集成测试](../../apps/desktop/main/test/integration/screenshot/capture-screenshot.test.ts)。它覆盖选择流程，真实系统权限和原生取图仍需在目标平台核对。改动草稿或快捷键时，查看[输入框交互测试](../../apps/desktop/renderer/test/unit/features/chat/ChatComposer.input.test.tsx)。

[桌面宿主](README.md) · [文档首页](../README.md)
