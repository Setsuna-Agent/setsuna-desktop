# Setsuna Desktop 文档

Setsuna Desktop 可以让 AI 在你的电脑上读项目、改文件、运行工具。第一次用它，可以从一个有 README 的本地项目开始。如果你准备改 Setsuna 自身，先在本机跑起来，再跟一次消息从输入框到模型、再回到界面的过程。

## 使用桌面应用

| 我想做什么 | 从哪里开始 |
| --- | --- |
| 安装应用，配置模型，让它读我的项目 | [完成第一次项目对话](first-conversation.md) |
| 和 AI 画一页设计稿，交付可编辑文件或预览 | [设计画布](features/design.md) |
| 让电脑定时执行任务，查看上一次的结果 | [自动化](features/automation.md) |
| 查看项目关联的 GitHub PR、变更和讨论 | [Pull Request 工作台](features/pull-requests.md) |
| 添加工具、接入 MCP 服务，或教 AI 一套固定流程 | [选择扩展方式](extensions/README.md) |

## 开发和排查问题

| 我遇到的问题 | 阅读路径 |
| --- | --- |
| 刚拉下仓库，怎样打开开发版？ | [开发环境与启动](development/README.md) |
| 点击发送后，哪些代码接手？界面重开后为什么还能恢复？ | [跟一次项目对话](architecture/README.md) → [请求、事件与恢复时序](architecture/runtime-flows.md) |
| 想修改某个功能，该去哪个包？ | [按功能找实现](features/README.md) → [检查这项改动会影响哪些层](architecture/change-map.md) |
| 涉及窗口、系统文件或原生权限，该走哪条接口？ | [桌面宿主](desktop/README.md) → [数据与安全边界](architecture/data-and-security.md) |
| 修改线程、事件、存储或工具调度会影响什么？ | [共享基础与本地运行时](core/README.md) |
| 要修改界面、写测试或发版，项目有哪些约定？ | [界面设计规范](design.md) · [测试与验证](development/testing.md) · [构建与发布](development/build-and-release.md) |
| 想弄清当前状态机为什么这样设计？ | [现行设计与历史决策](designs/README.md) |

## 维护这些文档

用户操作写在读者执行该任务的页面。业务规则由对应的功能文档说明，跨模块的协议或状态机放在 `designs/current/`。已经结束的迁移和取舍放在 `designs/history/`。同一条规则只在负责它的页面完整说明，其他入口链接过去。

仓库的开发约束和验证要求集中在 [AGENTS.md](../AGENTS.md)。修改公开接口、进程边界或持久格式时，同步更新对应文档。移动页面或改小标题时，检查指向它的链接和锚点。提交前运行 `git diff --check`。
