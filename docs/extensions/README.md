# 怎样给 Setsuna 增加能力

先看你希望别人怎样使用这项能力。让 AI 学会一套发版流程、连接已有服务、安装一整个工具包，分别有不同的入口。

| 我想做什么 | 选哪种方式 | 接下来读 |
| --- | --- | --- |
| 教 Agent 按团队惯例做事，例如每次交接都按同样的格式整理待办 | **Skill**。在对话中描述这套步骤，保存后就可以在其他对话里选用。 | [创建并试用第一个 Skill](skills/README.md#把自己的工作流程保存为-skill) |
| 接入已有的工具或数据服务 | **MCP 服务**。配置现有服务的连接和认证，让 Agent 发现它公开的工具或资源。 | [MCP 连接与认证](../features/mcp.md) |
| 把工具、Skill 或 MCP 配置一起分发，允许用户安装、升级和卸载 | **Plugin Bundle**。用清单声明内容。自己的工具由可执行扩展注册，命令 Hook 则可直接在清单中声明。 | [创建与安装 Bundle](plugins/bundles.md) · [编写并验证第一个工具](plugins/extensions.md#最小-bundle) |
| 给侧栏增加独立的 React 应用 | 在 **Plugin Bundle** 中声明页面和项目入口，通过受限的应用桥调用宿主。 | [React 自定义应用](plugins/react-apps.md) |
| 为桌面产品增加随版本发布的功能，例如管理原生窗口和系统权限 | **内置 Feature**。在仓库中实现业务功能，并在实际参与的进程注册。 | [新增内置功能](../features/adding-a-feature.md) |

要把几种能力做成一个可安装的包，先看[插件开发指南](plugins/README.md)。已有仓库示例可以分别对照命令 Hook、可执行工具、对话卡片和独立页面。

## 安装以后在哪里运行

Skill 正文由 Agent 读取。MCP 服务在本机进程或远程服务器运行。本地导入的 Plugin 可以同时包含这两类内容。如果它还包含可执行扩展，用户确认信任后，扩展代码才会在独立的 Node worker 中运行。这个 worker 没有操作系统级沙箱。[插件的信任与安全约束](plugins/bundles.md#安全约束)

简单的插件表单由宿主控件绘制。自定义 React 应用在独立页面中运行，可以使用普通浏览器能力。访问 Setsuna 的数据或执行宿主操作时，要走获准的应用桥。[应用运行边界](plugins/react-apps.md#边界) · [工具权限与审批](../architecture/data-and-security.md#工具权限与审批)
