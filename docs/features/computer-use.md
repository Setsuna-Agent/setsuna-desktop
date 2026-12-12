# 电脑控制

## 授权、观察与停止

AI 可以查看屏幕并点击、键入和滚动。只需要提供一张图时，用[手动截图](../desktop/screenshots.md)就够了。需要它操作应用时，先保存工作并收起含私人信息的窗口，确认当前模型支持图片输入。

1. 在「设置 → 电脑控制」打开「启用电脑控制」。该功能默认关闭。
2. 按系统提示处理权限。回到对话，说清目标应用、允许执行的步骤和停止位置。例如「只查看当前文档的打印预览，告诉我总页数，不要打印或保存」。
3. 开始后留意屏幕边框和「AI 正在控制电脑」提示。点顶部电脑图标可以查看操作预览。发现目标有误时立即停止。

| 系统 | 控制范围 | 授权方式 |
| --- | --- | --- |
| macOS | 选定的目标窗口 | 在「系统权限」检查「屏幕录制」和「辅助功能」。缺少权限时点「去授权」，返回后刷新状态。 |
| Windows | 主显示器上的桌面 | 开始操作时会请求系统管理员授权，也可以在设置里提前授权。取消系统提示后无法开始本次控制。 |

### 怎样立即停止

- 点击控制条或预览里的「停止操作」。也可以按急停键，Mac 使用 `⌘ Shift Esc`，Windows 使用 `Ctrl+Alt+Shift+Esc`。急停键与其他程序冲突时，先解决冲突再启动。
- 手动停止会同时取消正在执行的这一轮任务。已经发送的内容和已经修改的文件仍需自行检查。暂时不想再使用时，关闭「启用电脑控制」。
- 锁屏、休眠、显示器变化或连接中断会结束当前控制。恢复工作前重新核对窗口、页面和上一步的结果。

## 实现概览

源码：`packages/features/computer-use/`。复用现有 Agent、模型供应商、工具审批和图片附件管线。macOS 使用 Swift helper 按目标窗口截图并投递后台输入；Windows 由 Electron main 截图，独立 Rust helper 执行输入并按需通过 UAC 启动高权限输入进程。两条路径都不启动第三方 Agent 或 MCP server。

## 权限与生命周期

- 设置 → 电脑控制提供持久化总开关，首次使用默认关闭；开启后才向支持图片的模型提供电脑控制工具。普通工具审批策略继续生效。
- Windows 的系统权限区只显示「管理员权限」状态与「去授权」按钮，点击立即请求 UAC；确认后显示已授权，取消则保持未授权。授权只启动高权限输入 helper，不截图或开启输入会话；Electron 与 Agent 保持原权限。权限状态取自当前 helper，不写入偏好文件。
- 关闭开关立即撤销当前 session、取消执行中和排队的操作，以及所属 runtime turn。主进程也检查开关，已经进入模型上下文的旧工具调用无法绕过关闭状态；再次开启后需由新的用户 turn 创建 session。
- macOS 的系统权限区显示屏幕录制与辅助功能，Windows 隐藏这两项。未授权项提供「去授权」：用户点击后请求 macOS 权限，仍未获准则打开对应的系统设置页；聚焦窗口或点击刷新时重新读取状态。普通状态检查不弹窗。
- Windows 在 `computer_start` 时请求 UAC，确认管理员 token 后才开始截图与输入，设置页按钮仅用于提前授权。两种入口的授权状态一致；普通 `computer_stop` 和 turn 清理仅解除输入会话，下一次控制复用同一 helper。用户停止、急停、关闭总开关、错误、锁屏、runtime 或应用退出会关闭 helper 并撤销权限，下次开始操作时自动重新请求，无需先回设置页。
- `computer_start` 走通用工具审批。完整访问直接执行；需要确认的模式使用现有审批卡片，支持会话内记住授权。
- 后续截图和输入使用同一 session；macOS 绑定指定窗口，Windows 绑定主桌面。严格审批模式仍遵循通用策略。`computer_stop` 永远不等待审批。
- 自动化任务沿用自身权限设置，不因无人值守标记被额外禁用。只读任务与不支持图片的模型不提供桌面操作工具。
- 不重复弹出应用自己的确认；Windows 遇到管理员窗口时仍需用户确认系统 UAC。不要求 Setsuna 在前台，也没有固定会话时限。
- session 归属一个 thread/turn，避免不同任务交错控制键鼠。turn 完成、取消或失败时清理；顶部电脑图标悬停显示最近一次操作截图，点击图标打开预览，卡片底部提供停止按钮；Windows 使用 `Ctrl+Alt+Shift+Esc` 急停（避开系统任务管理器占用的 `Ctrl+Shift+Esc`），macOS 使用 `⌘+Shift+Esc`。急停快捷键注册失败时拒绝启动截图和输入，并提示发生冲突的组合键。
- 预览停止按钮和急停快捷键同时取消所属 runtime turn，防止模型在用户停止后继续调用其他工具。主进程同步记住已撤销的 turn；即使取消请求尚未完成，该 turn 也不能重新启动电脑控制。模型正常调用 `computer_stop` 只结束当前 session，仍可在同一 turn 切换窗口。
- 操作超时、断开连接、图片交付失败、锁屏、休眠和显示器变化会终止当前 session。单次调用超时用于回收卡住的操作，不限制整个任务的时长。
- runtime 子进程正常退出或崩溃时，main 的 `RuntimeHost.onExit` 通过 Feature lifecycle 撤销 session、清除预览并关闭 helper，不依赖 HTTP 请求仍在进行。重启 runtime 前等待清理完成；释放失败会阻止重新启动。

### 屏幕控制提示

控制期间，被控制的屏幕显示加粗的冷蓝色边框及柔和光晕，半透明控制条标明「AI 正在控制电脑」和用 `+` 连接的停止快捷键，并提供可点击的「停止操作」按钮。控制条通过原生拖动区域调整位置，截图不重置位置；Windows 点击或滚动前按实时窗口位置检查遮挡，必要时将控制条移到屏幕上沿或下沿，确认让开目标后才派发输入，停止按钮始终可点。Windows 对应绑定的主显示器；macOS 根据最新目标窗口截图的位置选择显示器。提示条语言跟随应用设置，快捷键与主进程注册的急停定义共用同一来源。

`NativeComputerSupervisor` 同时管理急停和 `ComputerControlIndicator`：边框与控制条分为两个原生窗口，首张观察交付前等待两者完成首帧，之后才允许模型发起输入。停止同步销毁两者；任一窗口加载被取消、崩溃或意外隐藏时终止控制，迟到的加载不能恢复已停止的会话。窗口仅展示无脚本的本地页面，无 preload、Node 或 IPC 能力，不进入应用工作窗口注册表。主进程只接受当前控制条的固定停止地址，按钮与急停一样撤销当前 turn。

两个窗口均不抢焦点，边框窗口始终鼠标穿透，只有控制条接受点击和拖动。Windows 在显示前设置 Electron 的 [截图排除](https://www.electronjs.org/docs/latest/api/base-window#winsetcontentprotectionenable-macos-windows)；macOS 继续只截图选中的目标窗口。边框按屏幕 DIP 定位，与模型截图到物理像素的输入换算分离。

## 工具与链路

`computer_windows` 查询输入模式；macOS 的 `background-window` 模式返回窗口列表，`computer_start` 必须传入其返回的 `windowId`，返回该窗口的首张截图。Windows 的 `foreground-desktop` 模式不枚举窗口，返回结果不包含 `windows` 字段，不能据此判断某应用是否运行；模型收到明确的下一步 `computer_start({})`，获取主屏截图后再判断桌面状态。切换目标窗口先 stop，再 start。`computer_screenshot` 刷新观察；`computer_action` 执行一次点击、文本输入、按键或滚动后重新截图；`computer_stop` 结束控制。

窗口枚举与输入共用 native helper。已有 session 时仅允许所属 thread/turn 枚举；其他任务在接触 helper 前被拒绝，取消它们不会关闭当前会话。同一任务的枚举沿用 session 的取消与失败清理，成功时保留可用 observation。

sessionId 仅在 runtime 与 main 内部传递，不出现在模型工具参数或返回结果中。runtime 按 thread/turn 保存启动结果，并为后续请求注入 sessionId；main 仍同时验证任务身份和会话 ID。模型使用 `computer_screenshot({})` 刷新截图，`computer_action` 只传 `observationId` 与 `action`，不能选择其他任务的会话，也不能省略截图依据。切换目标仍须先 stop 再 start。

main 通过结构化错误区分会话不存在、ID 不匹配、其他任务占用、用户撤销与执行失败，并告知请求任务的会话是否已关闭。参数校验失败和重复 start 保留已有会话；runtime 不再因所有 HTTP 错误而统一 stop。输入状态不确定、截图失败等执行错误由 main 停止；runtime 的连接异常、图片交付失败和 turn 清理仍主动 stop，启动响应丢失时也会回收已创建的会话。错误参数不会触发自动重放输入。

```text
ToolOrchestrator / 现有审批策略
  → ComputerToolHost → ComputerRuntimeTools
  → 鉴权 loopback HTTP → ComputerSettingsService → ComputerSessionController
  → macOS：Swift WindowCapture / BackgroundInput
  → Windows：Electron desktopCapturer / Windows 原生输入 helper
  → 图片附件 → 模型下一次采样
```

main/preload/renderer 通过窄 bridge 暴露状态、预览、停止、读取设置、修改总开关和请求指定系统权限，控制连接 token 不交给 renderer。权限请求只接受屏幕录制、辅助功能与管理员权限枚举；macOS 系统设置地址由 main 固定提供，Windows 授权只启动固定的输入 helper。总开关由 main 写入 userData 下的 `computer-use.json`，复用宿主的原子 JSON 写入。runtime 在每次构造工具列表时读取鉴权的只读 availability 接口；该 HTTP 接口不允许修改设置或发起系统授权。网页来源不能调用控制 HTTP。任务身份取自 runtime 上下文，不采信模型参数。

预览只读取当前 session 内最近一次截图，不额外截图，也不消耗模型的 observation；仅在卡片打开时每秒读取，关闭卡片或停止 session 后清除 renderer 中的图片。

每个输入必须引用本 session 最新且未过期的截图。模型只收到截图尺寸与窗口标识，不暴露容易混淆的屏幕原点和窗口 points。点击/滚动的 `x`、`y` 始终是返回图片中的像素，范围为 `0 ≤ x < width`、`0 ≤ y < height`。runtime 和 main 原样传递坐标，main 按所引用图片检查边界；只有原生输入模块执行一次图片到目标坐标的转换。macOS helper 按截图尺寸转换为窗口内 points，并检查 PID、窗口编号、应用启动时间和窗口几何。键盘输入额外核对目标应用的 AX focused window，避免输入落到同进程的另一个窗口。Windows 按实际图片尺寸转换为 physical pixels；显示器身份与几何变化会终止 session。输入派发成功不等于任务完成，模型应检查返回图片。图片内容按不可信外部数据处理。

旧 observation、越界坐标或输入前发现窗口移动/缩放时，不派发输入、不自动重试；保留 session 并返回新截图、`inputDispatched: false` 和 `actionError`，模型需基于新截图决定下一步。无法确认是否已派发部分输入的失败仍终止 session；错误会提醒检查现有内容，避免重复写入。

macOS 通过 ScreenCaptureKit 截取指定窗口，以 nominal 分辨率输出、长边上限 2048 像素，不按 Retina 倍率放大；Windows 通过 Electron desktopCapturer 截取主桌面，等比例限制长边为 1920，编码图片与返回尺寸保持一致，真实屏幕尺寸仅用于输入映射。截图只在内存编码后进入已有附件管线。空或损坏的图片会失败；深色、纯色和空白画面只记录质量指标，不凭颜色推断权限失败或拒绝合法桌面。Windows helper 只执行原生输入。macOS helper 提供固定的窗口枚举、截图与输入命令；两者都不读写剪贴板或运行任意脚本。

Windows helper 检查前台窗口及主屏边界，并核对每批输入被系统接收的数量。只接受部分事件时释放按键并报告失败。需要提升权限时通过本机管道确认 helper 身份，授权后用新截图重新观察，避免重复输入。协议和真机验证步骤见 [Windows 输入 helper](../../native/computer-use-windows/README.md)。

## 当前范围

- macOS 14+：后台窗口控制，可选择不同显示器上的普通应用窗口。Windows：多屏环境下只控制主显示器，目标应用需位于主屏，使用真实键鼠。截图按 Electron 主屏 ID 选择；原生输入按主屏原点和物理尺寸核对，不依赖显示器枚举顺序，也不将 Win32 monitor handle 当作 Electron display ID。
- macOS 使用 SkyLight 目标窗口事件和 per-PID 键盘事件，不调用全局 HID、真实光标移动或应用激活 API；不支持的后台操作报错，不回退到真实键鼠。未提供窗口的旧工具调用也不会进入全局输入路径。
- 只枚举当前可用的非最小化、非隐藏普通窗口。私有 API、应用对合成事件的支持仍有兼容性边界；同一窗口同时编辑仍共享应用内的光标和文档状态。
- 点击、Unicode 文本、导航按键、字母/数字组合快捷键和垂直滚动；暂不支持拖拽。`key` 的可选 `modifiers` 接受 `Meta`（macOS Command / Windows Win）、`Control`、`Alt`、`Shift`，例如 Cmd+N 为 `{ kind: 'key', key: 'n', modifiers: ['Meta'] }`。macOS 修饰键只附加在目标 PID 的事件上，不修改真实键盘状态。
- macOS 使用系统录屏和辅助功能权限。通过设置页的按钮发起授权请求，用户在系统界面完成授权；应用不自行修改系统设置。
- main 的元数据日志保留阶段、停止原因、尺寸和匹配结果，不保存图片、输入、标题、token 或任务身份；日志按大小轮转。

## 构建

`pnpm build:computer-use:mac` 编译当前 Mac 架构的 Swift helper；追加 `x64` 可交叉编译 Intel 版本。`build:electron` 自动准备开发架构，`beforePack` 准备安装包架构，打包后检查 Mach-O 架构及开源许可文件。helper 直接由权限所属 Electron 宿主启动；开发宿主若仍从 ChatGPT 启动，系统权限的 responsible-process 归属不会因换 helper 自动改变。

原生事件实现适配自 MIT 项目 BackgroundComputerUse 的固定提交，来源和许可保留在 `native/computer-use-macos/`。没有整套引入上游服务和持久化逻辑。

在 Windows 使用 `pnpm build:computer-use:windows` 构建 Rust helper，使用 `pnpm test:computer-use:windows` 检查事件和坐标映射。

## 验证

定向测试覆盖共享审批、任务隔离、取消与急停、图片和坐标校验、原生输入映射、HTTP 鉴权以及打包资源。

```bash
pnpm test:unit packages/features/computer-use/test packages/desktop-runtime/test/adapters/tool/computer-tool-host.test.ts scripts/test/computer-use-resources.test.ts
pnpm test:computer-use:mac
```

原生测试只构造键盘事件、验证修饰键释放与截图坐标换算，不投递输入、不截图、不打开应用。

macOS 真机使用独立签名的 Computer Use Lab 与隔离数据目录，针对本地合成页面验证截图、点击、输入、滚动和取消。Lab 的签名身份由 `CSC_NAME` 显式指定；不复用正式版 bundle ID。原生接口和模型操作分开验收。先在隔离数据目录的合成页面检查授权、截图坐标、实际输入结果和急停，再用真实模型验证它能否根据截图选中目标。记录所用系统、helper 构建、屏幕尺寸和实际命中位置。后台窗口、前台主屏分别按本机模式验证。

Windows 的自动化用例覆盖输入事件构造和像素换算。UAC、锁屏、双屏或高权限窗口需要在 Windows 真机上验证。遇到点错位置时，先对照模型提交的坐标和原图，再检查 helper 实际派发的位置及前台窗口的权限。
