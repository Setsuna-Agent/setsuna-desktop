# 怎样给 Setsuna 增加能力

先看你希望别人怎样使用这项能力。让 AI 学会一套发版流程、连接已有服务、安装一整个工具包，分别有不同的入口。

| 我想做什么 | 选哪种方式 | 接下来读 |
| --- | --- | --- |
| 教 Agent 按团队惯例做事，例如按固定顺序写发布说明 | **Skill**。把步骤、输入和约束写入 `SKILL.md`，Agent 在相应任务中读取它。 | [Skill 的来源、选择和加载](skills/README.md) |
| 接入已有的工具或数据服务 | **MCP 服务**。配置现有服务的连接和认证，让 Agent 发现它公开的工具或资源。 | [MCP 连接与认证](../features/mcp.md) |
| 把工具、Skill 或 MCP 配置一起分发，允许用户安装、升级和卸载 | **Plugin Bundle**。用清单声明内容。要实现自己的工具或 Hook，可以提供受信任的可执行扩展。 | [创建与安装 Bundle](plugins/bundles.md) · [可执行扩展 API](plugins/extensions.md) |
| 给侧栏增加独立的 React 应用 | 在 **Plugin Bundle** 中声明页面和项目入口，通过受限的应用桥调用宿主。 | [React 自定义应用](plugins/react-apps.md) |
| 为桌面产品增加随版本发布的功能，例如管理原生窗口和系统权限 | **内置 Feature**。在仓库中实现业务功能，并在实际参与的进程注册。 | [新增内置功能](../features/adding-a-feature.md) |

## 安装以后在哪里运行

Skill 正文是给 Agent 阅读的说明。MCP 服务在自己的进程或远程服务器运行。Plugin 可以同时包含 Skill 和 MCP 配置；本地导入之后，可执行扩展仍需建立信任，才能通过隔离的 Node worker 和指定的宿主 API 执行工具。[插件的类型与信任模型](plugins/README.md)

插件贡献的界面使用受限的视图结构。React 自定义应用在独立的沙箱页面挂载，通过声明的动作与宿主通信。工具写入仍要经过对应的权限、审批和路径检查，读取到的网页、工具结果和说明文件也受这些边界约束。[应用运行边界](plugins/react-apps.md#边界) · [工具权限与审批](../architecture/data-and-security.md#工具权限与审批)
