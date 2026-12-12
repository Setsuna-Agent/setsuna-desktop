# 按功能找实现

从界面现象找代码时，先区分宿主和业务包。以变更审查为例，面板开在哪里由[工作区](../desktop/renderer/workspace-and-debug.md)决定，如何读取 Git 差异由 [Review](desktop-workbench.md#review) 负责。已知包名时直接查[包与进程对照](#包与进程对照)。

## 按领域阅读

| 想修改的行为 | 从哪里开始 |
| --- | --- |
| 发送、排队、回复显示、附件 | [聊天界面](../desktop/renderer/chat.md) · [输入队列](../designs/current/queued-turn-inputs.md) · [手动截图](../desktop/screenshots.md) |
| 模型连接、协议、回复内容 | [模型服务](model-provider.md) · [一轮对话的执行](../core/runtime/agent-loop.md) · [模型收到的上下文](../core/runtime/context-and-environment.md) |
| 助理、子任务、侧聊、目标、记忆、调试 | [助理与 QQ](assistants.md) · [对话状态与上下文](agent-state.md) |
| 审批、产物、图片、Skill、插件 | [工具与内容](tools-and-content.md) · [MCP](mcp.md) · [工具调度](../core/runtime/tools-and-capabilities.md) · [扩展开发](../extensions/README.md) |
| 画布编辑、网页操作、桌面控制 | [设计画布](design.md) · [画布命令](design-commands.md) · [内置浏览器](browser.md) · [桌面控制](computer-use.md) |
| 定时任务、完成通知、GitHub PR | [自动化](automation.md) · [系统通知](notifications.md) · [Pull Request 工作台](pull-requests.md) |
| Git、工作树、终端、代理、更新、沙箱、外部应用 | [工作台功能](desktop-workbench.md) · [桌面宿主](../desktop/README.md) |
| 活跃任务、用量、工具链、故障日志 | [运行状态与环境](operations-and-environment.md) · [本机诊断](diagnostics.md) |

### 常用操作直达

| 功能 | 操作与实现细节 |
| --- | --- |
| 浏览器 | [标签休眠](browser.md#手动页面休眠) · [扩展安装](browser.md#安装更新与持久化) · [权限与标签可见性](browser.md#权限声明授权和标签可见性) · [网页标注](browser.md#网页标注) · [截图和设备模拟](browser.md#favicon截图和设备模拟) |
| 设计画布 | [组件与变量](design.md#组件变量和共享资源) · [原型与导出](design.md#原型与导出) · [发布预览](design.md#导出源包和发布预览) · [外部 Agent 读取](design.md#在外部-agent-中读取设计) |
| 项目与 Git | [工作树](desktop-workbench.md#工作树) · [编辑与外部修改](../desktop/renderer/workspace-and-debug.md#编辑外部修改与文件操作) · [Review](desktop-workbench.md#review) · [仓库 PR](pull-requests.md#打开一个仓库的-pr) |
| 运行与排查 | [进程资源](operations-and-environment.md#进程采样与终止) · [会话用量对账](operations-and-environment.md#会话与实时用量对账) · [调试记录与导出](../desktop/renderer/workspace-and-debug.md#调试轮询与导出) · [启动日志](diagnostics.md) |

## 包与进程对照

想从使用场景找入口，先看[功能全览](../guide/capabilities.md)。要从包名查运行位置，可以对照下表和[各进程的装配方式](../architecture/feature-composition.md#各进程怎样装配)。

点包名打开源码，点职责查看对应说明。每个包的 `src/contracts/` 定义业务身份和共享契约。包名与持久化 ID 可能不同，例如 [Review 的 ID](../../packages/features/review/src/contracts/definition.ts) 是 `desktop-review`。

「必需」和「可选」表示该执行环境如何处理模块初始化失败。Preload 静态组合子桥，「有」表示参与组合。「—」表示该环境没有登记此包的独立入口。用户能否启用某功能，还取决于平台、配置和授权。

| 功能包 | 职责与说明 | Renderer | Runtime | Main | Preload |
| --- | --- | --- | --- | --- | --- |
| [`approval-review`](../../packages/features/approval-review/src/) | [审批复核](tools-and-content.md#approval-review) | 可选 | 可选 | — | — |
| [`artifact`](../../packages/features/artifact/src/) | [对话产物](tools-and-content.md#artifact) | 必需 | 必需 | — | — |
| [`assistants`](../../packages/features/assistants/src/) | [助理和 QQ 连接器](assistants.md) | 可选 | 可选 | — | — |
| [`automation`](../../packages/features/automation/src/) | [定时任务](automation.md) | 可选 | 可选 | — | — |
| [`browser`](../../packages/features/browser/src/) | [内置浏览器与网页控制](browser.md) | 必需 | 必需 | 必需 | 有 |
| [`collaboration`](../../packages/features/collaboration/src/) | [子任务与协作](agent-state.md#collaboration) | 可选 | 可选 | — | — |
| [`computer-use`](../../packages/features/computer-use/src/) | [桌面控制与授权](computer-use.md) | 必需 | 必需 | 必需 | 有 |
| [`conversation-debug`](../../packages/features/conversation-debug/src/) | [对话调试](agent-state.md#conversation-debug) | 可选 | 可选 | — | — |
| [`design`](../../packages/features/design/src/) | [设计画布与稿件](design.md) | 可选 | 可选 | 可选 | 有 |
| [`diagnostics`](../../packages/features/diagnostics/src/) | [本机诊断日志](../guide/troubleshooting.md#收集诊断信息) | 可选 | — | 可选 | 有 |
| [`goal`](../../packages/features/goal/src/) | [目标与自动续轮](agent-state.md#goal) | 可选 | 可选 | — | — |
| [`image-generation`](../../packages/features/image-generation/src/) | [图片生成](tools-and-content.md#image-generation) | 可选 | 可选 | — | — |
| [`mcp`](../../packages/features/mcp/src/) | [MCP 连接、工具与认证](mcp.md) | 必需 | 必需 | — | — |
| [`memory`](../../packages/features/memory/src/) | [记忆提取与召回](agent-state.md#memory) | 可选 | 可选 | — | — |
| [`model-provider`](../../packages/features/model-provider/src/) | [模型服务与协议](model-provider.md) | 必需 | 必需 | — | — |
| [`network-proxy`](../../packages/features/network-proxy/src/) | [网络代理](desktop-workbench.md#network-proxy) | 必需 | — | 必需 | 有 |
| [`notifications`](../../packages/features/notifications/src/) | [系统通知](notifications.md) | — | 可选 | 可选 | 有 |
| [`plugin-management`](../../packages/features/plugin-management/src/) | [插件安装、信任与卸载](tools-and-content.md#plugin-management) | 必需 | 必需 | 必需 | 有 |
| [`pull-requests`](../../packages/features/pull-requests/src/) | [GitHub 拉取请求](pull-requests.md) | 可选 | 可选 | — | — |
| [`review`](../../packages/features/review/src/) | [Git 变更与审查](desktop-workbench.md#review) | 必需 | 必需 | 必需 | 有 |
| [`runtime-activity`](../../packages/features/runtime-activity/src/) | [运行任务与后台服务](operations-and-environment.md#runtime-activity) | 必需 | 必需 | 可选 | 有 |
| [`side-conversation`](../../packages/features/side-conversation/src/) | [侧边对话](agent-state.md#side-conversation) | 可选 | 可选 | — | — |
| [`skills`](../../packages/features/skills/src/) | [Skill 发现与加载](tools-and-content.md#skills) | 必需 | 必需 | — | — |
| [`terminal`](../../packages/features/terminal/src/) | [终端会话](desktop-workbench.md#terminal) | 必需 | — | 必需 | 有 |
| [`thread-title-generation`](../../packages/features/thread-title-generation/src/) | [对话标题生成](agent-state.md#thread-title-generation) | 可选 | 可选 | — | — |
| [`ui-card`](../../packages/features/ui-card/src/) | [对话卡片](tools-and-content.md#ui-card) | 必需 | — | — | — |
| [`updater`](../../packages/features/updater/src/) | [应用更新](desktop-workbench.md#updater) | 必需 | — | 必需 | 有 |
| [`usage`](../../packages/features/usage/src/) | [模型用量](operations-and-environment.md#usage) | 可选 | 可选 | — | — |
| [`vision-recognition`](../../packages/features/vision-recognition/src/) | [图像识别](tools-and-content.md#vision-recognition) | 可选 | 可选 | — | — |
| [`windows-sandbox`](../../packages/features/windows-sandbox/src/) | [Windows 沙箱](desktop-workbench.md#windows-sandbox) | 必需 | 必需 | 必需 | 有 |
| [`workspace-apps`](../../packages/features/workspace-apps/src/) | [用本机应用打开文件](desktop-workbench.md#workspace-apps) | 必需 | — | 必需 | 有 |
| [`workspace-dependencies`](../../packages/features/workspace-dependencies/src/) | [本地工具链管理](operations-and-environment.md#workspace-dependencies) | 可选 | 可选 | — | — |

例如，排查通知点击后没有跳转时，先查 Notifications 的 main 和 preload，再看宿主如何接收导航事件。排查终端没有启动时，从 Terminal 的 main 找 PTY。Agent 调用 shell 另走[运行时工具链路](../core/runtime/tools-and-capabilities.md#shell-与-network)。

## 各执行环境如何装配

每次增加或移除入口，都要对照包的 `package.json` 导出和以下登记。程序以这些源码为准，表格供查阅。

| 执行环境 | 装配入口 | 核对内容 |
| --- | --- | --- |
| Renderer | [renderer-feature-composition.ts](../../apps/desktop/renderer/src/composition/renderer-feature-composition.ts) | 界面服务、请求与事件通道、文案和插槽注册 |
| Runtime | [runtime-feature-composition.ts](../../packages/desktop-runtime/src/composition/runtime-feature-composition.ts) | 路由、设置、存储、事件读取与 Agent 能力绑定 |
| Main | [builtin-main-features.ts](../../apps/desktop/main/src/composition/builtin-main-features.ts) | 窗口、凭据、代理、本机资源和服务生命周期 |
| Preload | [builtin-preload-features.ts](../../apps/desktop/preload/src/composition/builtin-preload-features.ts) | 桥接方法的白名单、重复键检查和组合 |

## Feature 的标准形态

```text
packages/features/<feature>/
├── package.json
├── tsconfig.build.json
├── src/
│   ├── contracts/   # identity、DTO、Capability、operation、settings、event
│   ├── runtime/     # use case、typed route、projection、Tool/Model service
│   ├── main/        # Electron/Node 原生资源与 IPC
│   ├── preload/     # 固定 bridge contribution
│   └── renderer/    # typed controller、messages、view contribution、scoped CSS
└── test/            # 按实际进程镜像 src
```

除 `/contracts` 外的目录都按需存在。没有行为就不创建占位入口；package 也不提供 `.` 根导出。

## 常见数据与调用模式

### Typed operation

查询或修改业务数据时，沿所属包的操作契约追踪。以「用量分析」为例。

1. [操作声明](../../packages/features/usage/src/contracts/operations.ts)定义 `queryUsage` 的方法、路径、输入输出、幂等性与错误。业务专用方法保留在本包。
2. [界面客户端](../../packages/features/usage/src/renderer/client.ts)通过 `FeatureOperationTransport` 调用该操作，主进程代理认证请求。
3. [运行时路由注册表](../../packages/desktop-runtime/src/features/routes/runtime-route-registry.ts)匹配已注册的操作，[用量模块](../../packages/features/usage/src/runtime/feature.ts)把请求交给服务。对照[筛选和分页规则](operations-and-environment.md#usage)核对结果。

### Native bridge

调用操作系统时，宿主只向功能注入所需子桥。例如打开终端，从[终端桥契约](../../packages/features/terminal/src/contracts/bridge.ts)查入参，再看 [preload 注册](../../packages/features/terminal/src/preload/feature.ts)如何把 `terminal.open` 转成固定 IPC。最后由[主进程处理器](../../packages/features/terminal/src/main/ipc.ts)管理会话，校验窗口归属。[窗口关闭时的清理](../desktop/main/runtime-and-ipc.md#feature-自己注册的能力)

### Feature event 与 projection

Goal、Collaboration 等业务包用 `feature.event` 封装持久事件。以目标为例，[事件定义](../../packages/features/goal/src/contracts/events.ts)与[运行时投影](../../packages/features/goal/src/runtime/feature.ts)共同决定状态怎样恢复。重放以查询开始时的持久序号为上限。界面收到失效信号后重新取快照，线程序号和 SSE 订阅由宿主统一管理。[事件与恢复](../core/contracts/threads-and-events.md)

### Renderer contribution

Feature 在初始化时通过 `context.ui` 登记视图。对照[用量设置页](../../packages/features/usage/src/renderer/feature.tsx)、[目标状态行](../../packages/features/goal/src/renderer/feature.tsx)和[子任务工具结果](../../packages/features/collaboration/src/renderer/feature.tsx)，可以看到设置页、输入框和消息区域如何接入不同内容。

[插槽契约](../../packages/renderer-contracts/src/)规定输入和组合方式。宿主管理布局、主题、导航与注册生命周期，业务包持有状态、文案和局部样式。注册随作用域统一提交和释放，React 组件、Hook 和 effect 只消费注册结果。[界面装配](../designs/current/renderer-plugin-runtime.md)

## Required 与 Optional 的判断

缺少模块就不能安全提供基础能力时，标记为 `required`，初始化失败会阻止该进程就绪。允许局部不可用且有明确回退行为时，可标记为 `optional`。同一个包在不同环境可以有不同要求，例如 Runtime Activity 在 main 可选，在 runtime 和 renderer 必需。缺少凭据、远端暂不可用等可恢复情况通常报告 `degraded`，保留设置和修复入口。[失败处理](../architecture/feature-composition.md#失败语义)

## 新增、迁移和删除

- **新增**时按[接入一个 Feature](adding-a-feature.md)完成一次真实调用，按实际参与的环境登记。
- **迁移**时先确认业务归属，再一起迁移契约、操作、设置和视图，移除旧门面与双写路径。
- **删除**前先决定已保存的设置、历史事件、工具结果及用户安装的内容如何保留和读取，再按[移除步骤](../architecture/feature-composition.md#最短改动路径)清理登记、依赖、构建引用和界面适配。

[文档首页](../README.md) · [功能装配](../architecture/feature-composition.md) · [组合内核](../core/feature-core/README.md)
