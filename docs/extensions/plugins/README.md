# 插件开发指南

插件的安装单位是一个 Bundle。先决定要交付什么，再决定清单里是否需要 `extension`。只想保存一段操作流程时，可以直接[创建 Skill](../skills/README.md)，已有工具服务也可以[直接接入 MCP](../../features/mcp.md)。

## 按交付内容选示例

| 需要的行为 | 从哪里开始 | 验证什么 |
| --- | --- | --- |
| 为团队分发 Skill、资源或 MCP 配置 | [目录和清单](bundles.md#目录示例) · [连接器配置](bundles.md#插件连接器配置) | 安装后检查能力归属。连接器另查凭据和工具发现。 |
| 在工具执行前后运行命令 | [Hook 清单示例](../../../plugins/protect-secret-paths/.setsuna-plugin/plugin.json) · [清单约束](bundles.md#manifest) | 核对事件、匹配器、平台命令和超时。仅使用命令 Hook 时无需启动扩展 worker。 |
| 注册新工具并保存对话级状态 | [最小可执行扩展](extensions.md#最小-bundle) · [任务清单的声明](../../../plugins/todo/.setsuna-plugin/plugin.json)和[实现](../../../plugins/todo/extension/entry.mjs) | 对照声明与注册名，在两个对话里分别调用，验证[状态作用域](extensions.md#状态)。 |
| 在插件详情里显示设置表单 | [宿主组件与数据绑定](bundles.md#renderer-ui宿主组件与沙箱页面) · [设置示例](../../../plugins/plugin-builder/skills/create-plugin-in-chat/references/plugin-settings.md) | 核对插槽、状态键、可执行动作和敏感字段。 |
| 在某次工具结果下面显示交互内容 | [对话卡片](bundles.md#对话-htmlcssjs-卡片) · [卡片写法](../../../plugins/plugin-builder/skills/create-plugin-in-chat/references/conversation-cards.md) | 分别测试插件详情的静态预览与工具真实返回的 `plugin.ui-card@1`，再重开对话。 |
| 在主内容区打开独立页面 | [React 自定义应用](react-apps.md) · [页面清单与加载](bundles.md#应用创建入口) | 验证安装构建、菜单入口、项目切换、允许的宿主调用和更新后重新打开。 |

## 从本地目录走到可用插件

1. 按[目录示例](bundles.md#目录示例)准备根目录和 `.setsuna-plugin/plugin.json`。新包参考 `schemaVersion: 2`。有可执行扩展时再按 [API v1](extensions.md#激活入口)设置入口、能力和注册函数。清单版本与扩展 API 版本分别检查。
2. 从「插件 → 创建 → 导入本地插件」选择**包含** `.setsuna-plugin` 的目录。已有 Codex 包先查[兼容范围](bundles.md#本地-codex-插件兼容)。从远端目录选择时，参考[从 OpenAI 仓库安装](bundles.md#从-openai-仓库安装)。
3. 检查来源和实际执行内容，再决定是否信任。Node worker 隔离了运行进程，受信代码仍有当前用户的文件系统和网络权限。命令 Hook 也会执行本机程序。[信任与进程边界](extensions.md#信任与进程边界) · [安全约束](bundles.md#安全约束)
4. [在对话中选择插件](bundles.md#在对话中选择插件)，用一组能核对结果的输入实际调用。检查参数、返回内容、来源标记和状态变化。安装阶段的加载检查只能覆盖其中一部分。[试用示例](extensions.md#在对话中试用)
5. 修改源目录后，按[安装事务](bundles.md#安装事务)更新已安装副本，再检查版本和信任状态。用 Agent 代建时，依次核对[草稿、审批和验证](bundles.md#agent-创建和更新)。

## 按故障阶段定位

- **导入就失败**。检查选中的根目录、清单字段、包内相对路径和入口脚本。React 页面还要检查类型与构建结果。[清单约束](extensions.md#清单约束)
- **已经安装，工具却没出现**。核对启用、信任、能力声明与实际注册。MCP 工具还要查连接器配置与认证。[安装状态与调试](extensions.md#安装状态与调试)
- **能显示内容，点按钮没有效果**。检查界面类型，独立页面的动作要同时匹配声明与 [`api.onUiAction`](extensions.md#apionuiactionactionid-handler)。对话卡片不提供这条宿主动作通道。[页面边界](react-apps.md#边界)
- **需要调用宿主数据**。对照[宿主后端 API](extensions.md#宿主后端-api)与[插件运行设计](../../designs/current/renderer-plugin-runtime.md)，区分 worker 能力、页面桥与第一方私有能力。需要逐页读取记录时，参考[历史事件与工具输出分页示例](../../core/runtime/runtime-api.md#分页读取线程事件)。

向随应用发布的目录贡献插件，见[维护精选插件市场](bundles.md#维护精选插件市场)和[内置插件语言](bundles.md#内置插件语言)。

[扩展方式对照](../README.md) · [文档首页](../../README.md)
