# React renderer

[桌面工作台](../../../apps/desktop/renderer/src/)通过宿主桥和受控客户端访问本机能力，不直接访问 Node、Electron、runtime 端口、模型供应商或文件系统。表中的 `src/` 相对 `apps/desktop/renderer/`，`packages/` 相对仓库根。

| 要排查的场景 | 直接定位 |
| --- | --- |
| 工作台启动、切换项目或恢复旧窗口 | [应用入口](app-and-runtime-state.md#应用入口) · [导航与工作位置](app-and-runtime-state.md#工作位置与导航历史) · [当前线程](app-and-runtime-state.md#useruntimethreadstatets) |
| 输入框、队列、历史消息、长回复 | [草稿](chat.md#草稿与附件的生命周期) · [队列](chat.md#队列展示与取回) · [编辑与重新生成](chat.md#编辑历史消息) · [历史分页](chat.md#历史分页与文件变更) |
| 在多个面板中打开、搜索和修改文件 | [标签恢复](workspace-and-debug.md#标签打开恢复与快捷键) · [预览](workspace-and-debug.md#文件树搜索与预览) · [编辑与外部修改](workspace-and-debug.md#编辑外部修改与文件操作) |
| 查看 Git、终端、浏览器与调试数据 | [Review](workspace-and-debug.md#review) · [终端](workspace-and-debug.md#终端标签与底栏) · [浏览器](workspace-and-debug.md#内置浏览器) · [事件与追踪](workspace-and-debug.md#e-与-d) |
| 接入设置与扩展 | [设置分区](settings-and-capabilities.md#sections) · [访问模式](settings-and-capabilities.md#访问模式与审批审查) · [能力管理](settings-and-capabilities.md#capabilities) |

## 目录结构

| 目录 | 职责 | 文档 |
| --- | --- | --- |
| `src/app/` | 入口、顶层 controller、layout、providers、sidebar | [App 与 runtime 状态](app-and-runtime-state.md) |
| `src/features/chat/` | 对话、composer、tool run、Markdown、附件 | [Chat](chat.md) |
| `src/features/workspace/` | 项目文件、面板 session 与 Feature surface 编排 | [Workspace 与 debug](workspace-and-debug.md) |
| `src/composition/` | 唯一 Renderer Feature composition root、内置 Renderer Plugin 与 host capability 投影 | [Feature Composition](../../architecture/feature-composition.md) |
| `src/kernel/renderer-plugins/` | Slot registry、transaction、selection、layout preference、outlet 与 inspection | [Renderer Plugin Runtime](../../designs/current/renderer-plugin-runtime.md) |
| `src/kernel/declarative-plugin-ui/` | 普通 Plugin host tree 与 sandbox page 到白名单 Slot 的安全 gateway | [Plugin Bundles](../../extensions/plugins/bundles.md) |
| `src/kernel/sandboxed-plugin-ui/` | 独立页面与对话卡片共用的独立 origin 页面宿主 | [Plugin Bundles](../../extensions/plugins/bundles.md) |
| `packages/features/ui-card/src/renderer/` | 校验 Plugin 来源并展示 typed card result，沙箱组件由宿主注入 | [UI Card](../../features/tools-and-content.md#ui-card) |
| `packages/features/review/src/renderer/` | Review panel、Git 控件、状态、文案与样式 | [Workspace 与 debug](workspace-and-debug.md) |
| `packages/features/conversation-debug/src/renderer/` | 事件/trace 图、列表、inspector 与 Feature settings | [Workspace 与 debug](workspace-and-debug.md) |
| `packages/features/runtime-activity/src/renderer/` | 跨线程运行任务、后台服务管理与全局 Overlay | [App 与 runtime 状态](app-and-runtime-state.md) |
| `packages/features/plugin-management/src/renderer/` | Plugin catalog、Hook projection、安装与 extension 状态 | [Settings 与 capabilities](settings-and-capabilities.md) |
| `packages/features/mcp/src/renderer/` | MCP server snapshot、管理动作与迟到请求收敛 | [Settings 与 capabilities](settings-and-capabilities.md) |
| `src/features/settings/` | 外观、Core runtime、数据根与 Feature 设置宿主；模型供应商设置归 Model Provider Feature | [Settings 与 capabilities](settings-and-capabilities.md) |
| `packages/features/usage/src/renderer/` | Usage 设置、会话投影、状态服务与样式 | [Settings 与 capabilities](settings-and-capabilities.md) |
| `src/features/capabilities/` | Plugin/MCP/Skill 的宿主 presentation 与 Hook view adapter | [Settings 与 capabilities](settings-and-capabilities.md) |
| `src/services/runtime-client/` | 类型化 client、snapshot + SSE 状态 | [App 与 runtime 状态](app-and-runtime-state.md) |
| [`src/screenshot/`](../../../apps/desktop/renderer/src/screenshot/) | 独立选区、标注与贴图页面 | [截图与贴图](../screenshots.md) |
| `src/shared/` | UI primitive、i18n、偏好、branding、通用 helper | [Shared UI 与样式](shared-ui-and-styles.md) |
| `apps/desktop/renderer/test/unit/` | 镜像 `src/` 的单元/组件测试 | [测试与验证](../../development/testing.md) |

## 顶层数据流

1. [启动入口](../../../apps/desktop/renderer/src/main.tsx)等待桌面桥就绪。Renderer Feature 组装提供业务服务，按作用域注册界面贡献。`RendererKernelProvider` 向组件提供插槽快照。
2. 通过数据目录检查后，[应用控制器](../../../apps/desktop/renderer/src/app/controller/useDesktopAppController.ts)组合导航、工作区、聊天与业务服务。`createDesktopRuntimeClient` 封装桌面桥，`useRuntimeClientState` 组织配置与当前线程状态。
3. [工作台布局](../../../apps/desktop/renderer/src/app/layout/AppReadyLayout.tsx)把状态和动作交给具体插槽，业务组件按契约渲染。状态更新后，订阅相关数据的区域重新绘制。

### 状态归属

按状态的生命周期查找维护它的模块。

| 状态 | 维护位置 |
| --- | --- |
| 初始化、配置和跨域刷新 | [useRuntimeClientState](../../../apps/desktop/renderer/src/services/runtime-client/useRuntimeClientState.ts) |
| 当前对话、SSE 序号与活动轮次 | [useRuntimeThreadState](../../../apps/desktop/renderer/src/services/runtime-client/useRuntimeThreadState.ts) |
| 当前页面、项目和对话的切换 | [useDesktopNavigation](../../../apps/desktop/renderer/src/app/controller/useDesktopNavigation.ts) |
| 外层工作台与各功能组合 | [useDesktopAppController](../../../apps/desktop/renderer/src/app/controller/useDesktopAppController.ts) |
| 工作区面板与会话 | [工作区 hooks](../../../apps/desktop/renderer/src/features/workspace/hooks/) |
| 聊天输入与轮次操作 | [聊天 hooks](../../../apps/desktop/renderer/src/features/chat/hooks/) |
| 外观和主题 | [本地偏好](../../../apps/desktop/renderer/src/shared/preferences/) |
| 独立业务功能的设置与管理 | 由对应 `packages/features/*/src/renderer/` 模块持有。例如[记忆](../../../packages/features/memory/src/renderer/)自行管理业务状态。 |

不要把所有状态重新汇总到 `App.tsx`，也不要让展示组件直接调用 runtime。

## 路由不是 URL Router

工作台主要视图由应用控制器和布局选择。常见入口包括以下几类。

- Chat / new task。
- Settings。
- Capabilities。
- Conversation debug。
- Workspace side/bottom surfaces。

`AppReadyLayout.tsx` 保留 controller 状态和默认 JSX，但 shell、sidebar、topbar、route、workspace 和 overlay 都经过 owner-bound Slot outlet 组合。Chat route 声明 conversation/composer/details/workspace 子 Slot，Settings route 声明 page/extensions 子 Slot；替换父 contribution 会让它所有的子树一起失活。插件导航入口由 app shell 直接持有，随全局图标栏常驻，不依赖会话侧栏的展开状态。

新增可替换 UI 时，先确认是否有真实的第二个组合者，再在 `@setsuna-desktop/renderer-contracts` 中定义最小 typed Slot，由 Feature setup 或 host Plugin activate 注册。不在 React component/hook/effect 中创建 contribution。完整所有权、事务和安全边界见 [Renderer Plugin Runtime 设计](../../designs/current/renderer-plugin-runtime.md)。

## Feature 边界

一个 feature 应尽量形成闭环：

- 根组件做页面编排。
- `hooks/` 持有异步交互与跨组件状态。
- 纯 `.ts` helper 负责 projection、format、parser、model。
- `styles/` 有稳定入口。
- 宿主功能测试在 `apps/desktop/renderer/test/unit/features/<feature>/`，独立 Feature 的测试跟随本包的 `test/` 目录。

只有多个 feature 都需要且无业务归属的代码才进入 `shared/`。Runtime client 属于跨 feature service，不属于 shared。

## 异步状态规则

- 依赖当前 thread/project 的请求使用 identity guard，迟到结果不能写入新身份。
- 同一资源 latest-wins 的请求使用 latest request guard。
- SSE event 必须检查 thread ID 和 sequence。
- REST snapshot 是恢复边界，局部 optimistic state 只是事件到达前的过渡。
- Component 卸载时释放 main listener、SSE、terminal 和编辑会话。
- 可选功能失败应局部降级，不能把整个工作台都切到 error。

## Renderer 不应做的事

- 直接 `fetch('http://127.0.0.1:...')`。
- 读取 runtime token 或 provider key。
- 拼 shell command 打开文件。
- 在 UI 复制 event reducer 逻辑。
- 用 display item ID 代替持久化 message ID。
- 把 runtime 未持久化的临时状态伪装成 transcript。
- 把业务 CSS 继续堆进全局 `base.css`。

## 修改入口

- 顶层 loading/error/ready 或导航：[app-and-runtime-state.md](app-and-runtime-state.md)
- 消息与输入：[chat.md](chat.md)
- 文件与 Review/Terminal/Browser Feature 编排：[workspace-and-debug.md](workspace-and-debug.md)
- Provider/MCP/Skill/Plugin/数据根：[settings-and-capabilities.md](settings-and-capabilities.md)
- 主题、i18n、primitive：[shared-ui-and-styles.md](shared-ui-and-styles.md)
