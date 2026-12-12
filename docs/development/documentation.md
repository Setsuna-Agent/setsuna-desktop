# 维护项目文档

读者通常从[文档首页](../README.md)按任务进入。修改前，沿首页找到现有说明，对照实现和调用方，再决定补到哪一页。相同规则尽量在一处完整解释，其他页面给出使用场景并链接过去。

## 一项改动应该写在哪里

| 变化 | 主要更新位置 | 还要核对 |
| --- | --- | --- |
| 安装、配置模型或首次发送 | [第一次项目对话](../first-conversation.md) | 发布包名称、当前设置入口、连接测试能验证到哪一步 |
| 工作位置、权限、队列、导出和快捷键 | [使用指南](../guide/README.md) · [快捷键](../guide/shortcuts.md) | 默认键与自定义范围、Windows 和 macOS 差异、撤销和恢复条件 |
| 用户遇到新错误或恢复方式变了 | [按现象排查](../guide/troubleshooting.md) | 实际提示、保留现场的做法、[日志采集范围](../features/diagnostics.md) |
| 新增、删除或改变业务包参与的进程 | [功能索引和进程对照](../features/README.md#包与进程对照)与对应功能页 | [四个装配入口](../features/README.md#各执行环境如何装配)、包导出、失败时能否降级 |
| 跨窗口、IPC、原生接口或数据目录 | [桌面宿主](../desktop/README.md)下的 main、preload、renderer 说明 | 请求方向、身份校验、取消、窗口销毁和[数据迁移](../desktop/main/data-root.md) |
| 事件、配置、持久化或公共 API | [契约](../core/contracts/README.md)与[运行时](../core/runtime/README.md) | [协议边界](../architecture/runtime-boundary-matrix.md)、旧数据重放、错误响应和消费者 |
| Skill、插件或独立应用 | [扩展指南](../extensions/README.md)下对应的创建与验证步骤 | 安装、升级、信任、卸载、宿主接口和真实示例 |
| 开发、检查、打包与发布 | [脚本索引](repository-scripts.md)及[开发指南](README.md)下的具体步骤 | [根脚本](../../package.json)、[工作流](../../.github/workflows/)、环境变量、输出位置和副作用 |
| 多个模块共同遵守的状态机或协议 | [现行设计](../designs/README.md#当前设计) | 触发条件、数据归属、状态变化、失败与恢复、验证方法 |
| 已结束的迁移、评审或某次实测 | [历史决策](../designs/README.md#历史记录) | 保留原日期、条件、取舍和结果。指向当前实现，避免把历史参数写成现行默认值。 |

名称相近的三类页面各有读者。[界面设计规范](../design.md)给修改 Setsuna 界面的开发者使用，[设计画布](../features/design.md)说明怎样创作和导出稿件，[设计记录](../designs/README.md)解释工程方案的选择。

## 从源码核对说明

- **界面操作**从当前入口读到按钮或菜单，再读提交、取消和失败分支。文案表里保留旧词条时，以实际挂载的界面为准。例如[设置页](../desktop/renderer/settings-and-capabilities.md)由宿主和各 Feature 一起注册。
- **接口**从调用者追到类型定义、输入解析、路由注册和状态持有者。说明必填项、缺省值、单位、返回值、错误和重试条件。把示例放在实际允许调用的环境里，例如[扩展中的事件分页](../core/runtime/runtime-api.md#分页读取线程事件)。
- **命令**先看根 `package.json`，再核对脚本怎样解析参数、使用哪些工作目录和依赖。涉及下载、改写文件、真实模型用量或发布时，在命令前说明影响。区分只核对过定义的命令和实际运行结果。
- **操作系统**共用步骤写一次。涉及路径、引号、快捷键、环境变量或原生工具时分别说明 macOS 与 Windows PowerShell。可参考[进程配置](environment.md)。
- **敏感数据**用字段名和占位值说明结构。示例和问题记录中不要放真实密钥、授权头、私人消息、内网地址或整份用户配置。

## 与源码相邻的说明

这些文件随所属实现或资源一起维护。需要在手册里引用时，直接链接到相应说明，避免再复制一份安装、许可或生成步骤。

| 主题 | 就近维护的位置 |
| --- | --- |
| 仓库简介、贡献和安全反馈 | [中文首页](../../README.zh-CN.md) · [英文首页](../../README.md) · [贡献指南](../../CONTRIBUTING.md) · [安全反馈](../../SECURITY.md) · [仓库工作约定](../../AGENTS.md) |
| 原生助手 | [macOS 电脑控制](../../native/computer-use-macos/README.md) · [Windows 电脑控制](../../native/computer-use-windows/README.md) · [Windows 沙箱](../../native/windows-sandbox/README.md) |
| 依赖与许可 | [依赖补丁](../../patches/README.md) · [第三方声明](../../THIRD_PARTY_NOTICES.md) · [插件声明](../../plugins/THIRD_PARTY_NOTICES.md) |
| 图标与字体资源 | [供应商品牌图标](../../apps/desktop/renderer/src/shared/assets/provider-logos/README.md) · [外部应用图标](../../packages/features/workspace-apps/src/renderer/assets/README.md) · [共享字体](../../packages/renderer-ui/src/assets/fonts/README.md) |
| 测试样本 | [媒体样本](../../apps/desktop/renderer/test/fixtures/media/README.md) · [Office 样本](../../apps/desktop/renderer/test/fixtures/office/README.md) |
| 会被应用加载的内容 | [内置 Skill](../../skills/)与[插件目录](../../plugins/)里的 `SKILL.md`、语言版本和参考文件会随功能分发。修改前先核对[内置 Skill 语言](../extensions/skills/README.md#内置内容的语言)与[插件语言](../extensions/plugins/bundles.md#内置插件语言)。 |

## 提交前核对

在仓库根目录运行下列只读命令。macOS 终端和 Windows PowerShell 都可以使用。

```sh
git status --short --untracked-files=all
git ls-files --cached --others --exclude-standard -- docs
node -p "Object.keys(require('./package.json').scripts).sort().join('\n')"
git diff --check
git diff --cached --check
```

1. 从[文档首页](../README.md)点到目标页。新页面至少接到一个相关索引。新增长页可在开头用任务表直达关键小节。
2. 路径从当前 Markdown 文件所在目录计算，用 `/` 分隔，大小写与 Git 记录一致。核对文件、源码目录、图片、同页和跨页标题锚点。标题改名后，用 `git grep -n -F "旧锚点" -- "*.md"` 查已跟踪文件，另查尚未加入 Git 的新页。
3. 检查命令中引用的脚本名、参数、配置文件、执行平台和前置条件。检查代码围栏的语言标识、表格列数、示例中的占位值及路径。中文文件保存为 UTF-8。
4. 检查工作区和暂存区差异。`git diff --check` 检查空白等问题，未跟踪的新文件需单独查看。结合[验证范围](testing.md#文档验证)决定是否还需要其他检查。

[本地开发](README.md) · [文档首页](../README.md)
