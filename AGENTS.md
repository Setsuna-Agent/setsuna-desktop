# Setsuna Desktop 仓库工作约定

在这个仓库改代码或文档，先执行 `git status --short`，保留已有改动。只处理用户指定的范围。第一次接手项目，可以[跟一次对话从界面到运行时的过程](docs/architecture/README.md)。已经知道要改的行为，直接看[按功能找实现](docs/features/README.md)。

## 开工与验证

- 开发、运行和发布仅支持 macOS、Windows。处理目录、终端、runtime 启动或打包时，在这两个平台的语义下核对。用 `path.join`、`path.resolve`、`path.relative` 处理路径，规范化后比较。
- 仓库使用 Node.js `>=22.19.0` 和 pnpm `7.33.7`。首次 build、test、lint 或 typecheck 前查根 [package.json](package.json) 声明的脚本，从仓库根运行。PATH 上的版本不符时使用 `corepack pnpm@7.33.7 <script>`。定向检查沿用原脚本的 runner 与配置，禁止用 npm、npx 或直接调用测试 runner 试探命令。
- 开始修改前，沿实际调用方读到状态或副作用的持有者。优先复用同一层已有的组件、样式、hook、helper、adapter 或 port。对跨进程调用、并发、取消、权限或数据恢复等需要解释的约束加简短注释。
- 新增、修改或重写测试前，**完整阅读[测试编写规范](docs/development/writing-tests.md)**。只为有显著收益的业务行为、状态流转、权限边界和实际功能交互写测试。禁止新增 UI 展示和样式单测，包括布局、颜色、字体、图标、类名、DOM 排列和动画。
- 先运行最相关的定向检查，再按影响面扩大到 `pnpm typecheck`、`pnpm test`、`pnpm lint`。确实涉及构建或交付时再运行 `pnpm build`。测试在同模块的 `test/` 下镜像 `src/` 的目录结构。遵守 `pnpm check:architecture` 的分层、体积与目录密度约束。[验证命令](docs/development/testing.md)
- 纯文档改动核对用到的命令、源码入口和本地链接，至少运行 `git diff --check`。仓库读者从[文档首页](docs/README.md)按任务找入口，改动导航时一起检查这条路径。
- 创建 Git 提交、发起或更新 PR 前，**完整阅读并遵守[贡献指南](CONTRIBUTING.md)**。提交标题和 PR 标题用英文，采用 `type(scope): summary` 格式（可省略 `scope`），摘要以祈使动词开头。每个 PR 面向 `master`，只解决一个问题或交付一项能力。按最终差异核对标题和正文，说明改动、实际验证结果和重要的未验证场景。

## 界面和协作

- 仅在用户明确要求时使用子代理，或使用 computer-use、打开浏览器、截图做视觉确认。
- 未经用户明确要求，禁止给界面增加解释、引导、辅助说明或状态摘要。按钮和图标的含义用 tooltip 和 aria-label；补充字段放在所属表单或详情面板。用户要求移除的文案不要移到别处。
- 普通操作失败使用现有 Toast；主动取消保持静默。字段校验、执行结果和故障恢复页面保留必要上下文，避免同时弹 Toast 和显示行内错误。[界面设计规范](docs/design.md)
- 页面编排和跨组件状态放在所属 hook，展示组件接收明确的 props。全局 token、Shell 布局和功能样式分别由对应目录维护。[共享 UI 与样式](docs/desktop/renderer/shared-ui-and-styles.md)

## 按改动找到负责的代码

| 改什么 | 从哪里追踪 |
| --- | --- |
| 窗口、IPC、本机能力或数据目录 | 从 [Electron main](apps/desktop/main/src/index.ts) 和 [preload](apps/desktop/preload/src/index.ts) 找到对应的 handler、固定桥方法和调用者。[桌面宿主](docs/desktop/README.md) |
| Runtime API 或模型服务 | 通用 API 查 [Core HTTP 契约](packages/contracts/src/http.ts)、runtime 路由与 [renderer client](apps/desktop/renderer/src/services/runtime-client/client.ts)。功能专用 API 查该包的 `src/contracts/`、`src/runtime/` 和 `src/renderer/`。例如[模型服务](docs/features/model-provider.md)同时拥有供应商配置、Pi 协议适配和设置页面。 |
| 线程、消息、工具执行 | 先读[线程与事件](docs/core/contracts/threads-and-events.md)，沿事件写入、SQLite/旧 JSON 恢复、投影、renderer 订阅走一遍。记忆的提取、召回与设置查 [Memory Feature](packages/features/memory/src/)，执行或取消从 [Agent loop](packages/desktop-runtime/src/loop/core/agent-loop.ts) 开始，本地工具沿 [ToolHost](docs/core/runtime/tools-and-capabilities.md) 查审批、预览和实际执行。 |
| 聊天、工作区和设置 | [聊天](docs/desktop/renderer/chat.md)找输入框、消息和工具结果；[工作区](docs/desktop/renderer/workspace-and-debug.md)找文件、Review 和终端面板的宿主编排，[Terminal Feature](packages/features/terminal/src/)持有终端业务；[设置与能力管理](docs/desktop/renderer/settings-and-capabilities.md)找宿主导航、功能页面和刷新。业务行为由对应的 `packages/features/<name>/` 持有。 |
| 插件、Skill 或发布 | [扩展指南](docs/extensions/README.md)区分随应用发布的内置功能和用户可安装的能力。[构建与发布](docs/development/build-and-release.md)串起根配置、打包脚本和 GitHub Actions。 |

## 跨进程和持久化边界

- 通用跨进程契约放 `packages/contracts`。功能专用 DTO、操作、设置和事件放所属 Feature 的 `src/contracts/`。功能装配由 `packages/feature-core` 提供。仅 renderer 共用的插槽和控件分别在 `packages/renderer-contracts` 和 `packages/renderer-ui`。[共享包职责](docs/core/README.md)
- 线程的真源是已持久化的 `StoredThreadEvent`，包括 Core 事件和 Feature 封装的事件。先落盘再发布，快照和检查点可以重建。新增事件要有归属领域的 codec、reducer 和行为验证；同时检查旧数据恢复、事件顺序和界面投影。[事件与恢复](docs/architecture/runtime-flows.md)
- Renderer 通过窄 preload 桥或受控 runtime client 访问本机能力。主进程持有 runtime 端口和 token。Renderer 不得直连文件系统、模型供应商或 runtime 端口。运行时通过 ports 和 adapters 调用存储、模型、工具及扩展，并在实际执行边界检查权限和路径。工作区范围的文件访问须限制在已注册目录内，shell 和文件写入遵循执行策略，MCP 调用受服务启用状态和工具授权范围约束。[数据与安全边界](docs/architecture/data-and-security.md)

## 启动性能是硬性约束

冷启动关键路径只做必要的本机安全隔离、核心服务和数据恢复。扩展恢复、目录扫描、预热、自动检查与网络请求放到后台或按需执行。外围功能慢、失败或挂起时，只影响该功能。后台初始化须限制同步工作和并发，支持取消，并在关闭时清理迟到结果。

外围工作不得阻塞 **runtime ready、`desktop.whenReady()` 放行、renderer 首帧或 splash 揭示**。改动启动链路或增加初始化步骤时，比较相关阶段的耗时，并验证外围任务缓慢、失败或一直挂起时核心服务仍可用，多个外围任务的等待不会串行累积。只验证正常启动或把同步工作放进 Promise，不能证明满足约束。[启动时序与验收](docs/architecture/runtime-flows.md#启动性能约束硬性)
