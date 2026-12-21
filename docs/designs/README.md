# 现行设计与历史决策

排查功能行为时，先找仍在约束实现的设计。例如，用户在上一轮还没结束时又发了一条消息，入队、立即发送和恢复三种情况在同一份队列设计里说明。

修改产品控件、布局或反馈时，查[界面设计规范](../design.md)。使用画布制作设计稿时，查[设计画布](../features/design.md)和[命令参考](../features/design-commands.md)。

## 当前设计

| 想弄清的问题 | 设计文档 |
| --- | --- |
| 对话接近上下文窗口时，保留哪些信息？何时采用后台压缩结果？ | [上下文压缩](current/context-compaction.md) |
| 正在执行时再发一条消息，会排队还是进入当前轮次？ | [发送队列与即时指引](current/queued-turn-inputs.md) |
| 目标怎样自动续轮，遇到停止、恢复或验收失败会怎样？ | [持久化目标](current/persistent-goals.md) · [程序化工具与目标验收](current/harness-execution.md) |
| 设置、聊天和侧栏的扩展界面在哪里注册，适用哪些隔离边界？ | [Renderer Plugin Runtime](current/renderer-plugin-runtime.md) · [React 自定义应用](../extensions/plugins/react-apps.md) |
| 模型生成的控件如何在回答中运行、保存参数和请求操作？ | [对话内可编程界面](current/interactive-answers.md) · [聊天接入](../desktop/renderer/chat.md#可编程回答) |
| Windows 的本地命令如何限制文件和网络访问？ | [Windows 原生沙箱](current/windows-native-sandbox.md) |

跨模块共有的装配规则与事件去向分别见[功能装配](../architecture/feature-composition.md)和[运行时协议边界](../architecture/runtime-boundary-matrix.md)。

## 历史记录

这里的评审记录回答“当时为什么这样选”。核对今天的行为时，请使用上面的现行设计和对应[功能文档](../features/README.md)。

- [上下文压缩验收记录](history/context-compaction-evaluation-2026-10-30.md)保存供应商实测、失败复测和后台启用的依据。
- [Feature Composition 历史评审](history/feature-composition-architecture.md)记录业务拆分时考虑并放弃的装配方案。
- [模型供应商迁移](history/model-provider-pi-migration.md)说明改用 Pi 协议栈的取舍。
- [架构复杂度评审](history/architecture-complexity-review.md)说明协议、事件和模块边界的调整原因。

同一状态机涉及多个模块时，在 `current/` 说明触发条件、状态转移、失败与恢复、持久数据、代码位置和验证方式。单个功能内的行为由对应功能页面维护。已结束的设计记录归入 `history/`，并链接到接替它的实现说明。
