# Setsuna Desktop 文档

第一次使用，从[安装应用、连接模型和读项目](first-conversation.md)开始。准备修改 Setsuna 源码，先[启动开发版](development/README.md)，再[跟一次消息从输入框到模型、再回到界面的过程](architecture/README.md)。

## 使用桌面应用

先看[功能全览](guide/capabilities.md)，按要解决的问题选择操作指南和原理说明。

| 我想做什么 | 阅读入口 |
| --- | --- |
| 选安装包、升级应用，或接入自己的模型服务 | [下载、安装与更新](guide/installation.md) · [连接模型服务](guide/models.md) |
| 确认哪些数据会离开电脑、谁能执行操作 | [数据去向与操作权限](guide/permissions.md) |
| 让 AI 在正确的目录里修改文件，检查变更，再分享结果 | [在项目里完成一次修改](guide/README.md) · [选择工作位置](guide/README.md#先选对工作位置) · [权限与审批](guide/README.md#核对权限和执行方式) |
| 在回复中途补充要求，或让任务持续推进 | [排队、立即发送与目标](guide/README.md#执行过程中补充要求) · [助理与 QQ](features/assistants.md) |
| 拆分任务并收回调查结果，或从消息尝试另一种方案 | [子代理与角色配置](guide/subagents.md) · [侧边对话、聊天分支与持续目标](guide/conversation-modes.md) |
| 管理长期偏好和长对话 | [记忆、上下文与压缩](guide/memory-and-context.md) |
| 编辑、审查、运行命令或管理工作树 | [文件、Git 与终端](guide/workbench.md) |
| 找资料、读图、生成图片或交付文件 | [网络搜索、图片与文件交付](guide/images-and-artifacts.md) |
| 检查资源、模型用量、环境和任务进度 | [运行中心、用量分析与对话调试](guide/operations.md) |
| 搜索、切换面板，给问题配一张标注图 | [键盘快捷键](guide/shortcuts.md) · [截图与贴图](desktop/screenshots.md) |
| 和 AI 画设计稿，交付可编辑文件或预览 | [设计画布](features/design.md) · [画布命令](features/design-commands.md) |
| 打开网页，或允许 Agent 操作其他应用 | [内置浏览器](features/browser.md) · [电脑控制与授权](features/computer-use.md) |
| 让电脑定时执行任务，查看结果 | [自动化](features/automation.md) · [系统通知](features/notifications.md) |
| 查看项目关联的 GitHub PR、变更和讨论 | [Pull Request 工作台](features/pull-requests.md) |
| 打不开应用、模型不回复、找不到文件或需要清理数据 | [按现象排查问题](guide/troubleshooting.md) · [收集诊断信息](guide/troubleshooting.md#收集诊断信息) |

## 扩展能力

先[选择扩展方式](extensions/README.md)。要复用一套流程，写 [Skill](extensions/skills/README.md)。已有工具服务，可以[配置 MCP](features/mcp.md)。要分发工具、卡片或独立应用，从[插件开发指南](extensions/plugins/README.md)选择示例。要随桌面版本发布业务功能，参考[新增内置 Feature](features/adding-a-feature.md)。

## 开发和排查问题

| 当前任务 | 阅读路径 |
| --- | --- |
| 配环境、查命令、排查开发启动 | [本地开发](development/README.md) · [仓库脚本](development/repository-scripts.md) · [环境变量](development/environment.md) |
| 根据界面行为定位代码 | [按功能找实现](features/README.md) → [包与进程对照](features/README.md#包与进程对照) → [检查影响范围](architecture/change-map.md) |
| 理解启动、请求、事件与恢复 | [架构导读](architecture/README.md) · [关键时序](architecture/runtime-flows.md) · [数据与安全边界](architecture/data-and-security.md) |
| 理解一次提问怎样调用工具，委派工作并收尾 | [Agent Loop](core/runtime/agent-loop.md) · [子代理协作原理](architecture/subagents.md) · [跨功能执行](architecture/feature-flows.md) |
| 修改窗口、本机能力、进程通信或界面 | [桌面宿主](desktop/README.md) · [Main](desktop/main/README.md) · [Preload](desktop/preload/README.md) · [Renderer](desktop/renderer/README.md) |
| 修改协议、模型执行、工具调度或存储 | [共享包职责](core/README.md) · [跨进程契约](core/contracts/README.md) · [本地运行时](core/runtime/README.md) · [边界对照](architecture/runtime-boundary-matrix.md) |
| 判断业务由哪个包持有，在哪些进程注册 | [Feature 组装](architecture/feature-composition.md) · [Feature Core](core/feature-core/README.md) |
| 修改产品界面，或追溯状态机的设计依据 | [界面设计规范](design.md) · [共享 UI 与样式](desktop/renderer/shared-ui-and-styles.md) · [现行设计与历史决策](designs/README.md) |
| 验证修改、打包或发布 | [测试与验证](development/testing.md) · [测试编写规范](development/writing-tests.md) · [构建与发布](development/build-and-release.md) |

## 维护这些文档

同一条规则在负责它的页面完整说明，其他入口链接过去。修改公开接口、进程边界或持久格式时，同步更新对应页面。[文档维护指南](development/documentation.md)列出内容放在哪里、如何核对源码和链接，以及仓库其他目录里有哪些随代码维护的说明。

[仓库工作约定](../AGENTS.md) · [贡献指南](../CONTRIBUTING.md) · [报告安全问题](../SECURITY.md)
