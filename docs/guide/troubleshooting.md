# 按现象排查问题

先确认问题在哪一步出现。启动就失败，从[数据目录与启动](#数据目录与启动)开始。已经能打开对话，按[模型连接](#模型连接)、[消息与文件](#消息与文件)或[工具和扩展](#工具和扩展)排查。需要反馈时，文末有[日志位置和反馈清单](#收集诊断信息)。

## 数据目录与启动

| 看到的现象 | 先做什么 | 进一步核对 |
| --- | --- | --- |
| 「自定义数据目录不可用」 | 重新接入原磁盘，确认路径和读写权限，点击「重新检测」。保留了迁移前的目录时，核对路径后才考虑「恢复旧目录」。 | 应用会暂停启动本地运行时。不要在原路径手工创建空目录或改写位置记录。[启动模式](../desktop/main/data-root.md#启动模式) |
| 重启后仍在迁移或恢复 | 核对页面上的源目录、目标目录和进度。保留现场的源目录、暂存目录及目标目录，按恢复页提示处理。 | [中断恢复](../desktop/main/data-root.md#pending-与崩溃恢复)会核对迁移阶段和目录身份。 |
| 提示旧版恢复事务需要离线处理 | 保留数据根和回滚副本，记录提示中的位置。先确认旧恢复过程是否移动了原始文件，避免删除日志或在该目录上重做迁移。 | [旧版事务保护](../../apps/desktop/main/src/data-root/legacy-restore-guard.ts)遇到未处理的日志或无法安全检查时会停止打开数据。 |
| 「本地运行时启动失败」 | 记录错误和时间，点重试。仍失败时查看同一次启动的[诊断日志](#收集诊断信息)。 | [桌面进程与运行时](../desktop/main/runtime-and-ipc.md) · [启动时序](../architecture/runtime-flows.md#应用启动) |
| 开发版里找不到正式版的对话 | 先核对打开的是安装包还是从源码启动的应用。两者有独立的数据目录、设置和日志。 | [实例目录选择](../../apps/desktop/main/src/data-root/instance-profile.ts) |
| 只运行界面服务器，打开后空白 | 从仓库根运行完整的 `pnpm dev`。单独的界面地址没有 Electron 提供的桌面桥。 | [开发准备](../development/README.md) · [界面入口](../../apps/desktop/renderer/src/app/App.tsx) |

## 模型连接

「刷新目录」「测试连接」和发送对话分别访问不同的数据。先记下失败的动作，再调整对应配置。配置入口在「设置 → 模型服务」。

| 现象 | 核对顺序 |
| --- | --- |
| 只有内置测试应答，或下拉菜单没有目标模型 | 确认服务已启用、服务下已添加模型、输入框选中了实际要用的模型。复制服务后需重新填写密钥和自定义请求头，再启用副本。 |
| 刷新厂商目录失败 | 页面可继续使用已有目录。若已知道模型 ID，可以检查「自定义模型」入口。目录更新和账号能否调用模型要分别验证。 |
| 「测试连接」超时 | 它会请求可用模型列表，超时上限为 10 秒。核对 API Base URL、该服务选择的代理路由、凭据和请求头。 |
| 「测试连接」报 404 或没有可用模型 | 检查厂商是否提供兼容的模型列表接口、地址前缀和所选协议。列表响应还必须能解析出可用模型。 |
| 列表可读取，发消息仍然失败 | 确认服务的接入方案、聊天协议、模型 ID 和账号权限。先发一条纯文本问题，再单独验证文件工具或图片输入，记录第一个失败步骤。 |
| 输入框留空后旧密钥仍在使用 | 已保存的密钥会保留。确定要删除时使用「清除 API Key」，再核对服务状态。 |

[连接测试实现](../../packages/features/model-provider/src/renderer/useProviderConnectionTest.ts) · [模型列表请求](../../packages/features/model-provider/src/runtime/model-discovery.ts) · [配置与凭据](../features/model-provider.md#配置与-secret) · [代理路由](../features/desktop-workbench.md#network-proxy)

## 消息与文件

| 现象 | 怎么处理 |
| --- | --- |
| 读不到项目文件，或改动出现在另一份代码里 | 检查会话所属项目、源文件夹、工作树和实际路径。项目名相同或分支名相同都不能确定目录。[选择工作位置](README.md#先选对工作位置) |
| 消息停在待发送列表 | 查看当前轮是否在运行或等待审批。取消和错误会暂停队列。检查旧队首，再决定是否继续发送、取回编辑或删除。[队列操作](README.md#执行过程中补充要求) |
| 看不到刚才的对话 | 展开项目和置顶分组，尝试全局搜索。已归档时在「设置 → 归档对话」恢复。子智能体对话从所属主对话进入。[侧栏筛选](../desktop/renderer/app-and-runtime-state.md#sidebar) |
| 关闭页面再打开才看到答复 | 记录发生时间、是否切换过窗口或对话。开发时对照已保存快照和事件序号，检查订阅是否断开或收到过期回包。[事件恢复](../architecture/runtime-flows.md#顺序和恢复) |
| 导出的 PNG 失败或附件只显示名称 | PNG 渲染限制为 30 秒和 32,000 像素高度，尝试导出 Markdown、HTML 或减少选中消息。受管附件和生成图片需另存。[导出边界](../desktop/preload/README.md#截图和对话导出) |
| 截图无响应、选区消失或图片过大 | 先检查是否已有截图在进行、显示配置是否刚改变、输入框能否继续添加附件。[截图常见问题](../desktop/screenshots.md#常见问题) |
| 无法移除工作树 | 检查未提交文件、未跟踪文件、关联终端和后台命令，以及尚未结束的 Git 操作。先保留需要的文件，再处理占用。[工作树保护](../features/desktop-workbench.md#工作树) |

## 工具和扩展

| 现象 | 检查位置 |
| --- | --- |
| MCP 已连接但看不到某个工具 | 打开服务详情，确认服务已启用并重新获取工具，检查工具权限。若能列出工具却在调用时要求额外授权，回到该服务点「连接」。[MCP 配置](../features/mcp.md) |
| 本地插件已导入但工具未加载 | 打开插件详情，区分安装状态、扩展信任、Hook 信任和外部服务登录。包内容变化后重新核对来源和本次权限。[安装与调试](../extensions/plugins/extensions.md#安装状态与调试) |
| Pull Request 页没有仓库 | 检查项目是否关联 GitHub.com 远端、本机 GitHub CLI 的当前账号是否可访问仓库，再点「重新检查」。该页使用 CLI 登录状态。[PR 连接](../features/pull-requests.md#打开一个仓库的-pr) |
| 自动化没有按时执行 | 确认应用是否在运行、电脑是否唤醒、任务是否暂停、所选项目是否可用。打开「运行记录」区分未触发、执行失败和中断。[调度与补跑](../features/automation.md#暂停睡眠和删除会怎样) |
| 消息结束却没有系统通知 | 检查系统通知授权。macOS 开发版还需确认已完成开发应用准备并用它重新启动。[系统通知](../features/notifications.md) |
| 应用里的 Node.js、Python 或 uv 不可用 | 在高级设置中查看本地工具链的来源、版本和诊断结果，确认包源和网络连通性后再修复。[托管工具链](../features/operations-and-environment.md#workspace-dependencies) |
| 下载更新失败或提示安装包变化 | 在「设置 → 关于」核对下载源和版本，再点「检查更新」。应用会重新校验已有文件，只复用摘要匹配的安装包。[更新流程](../features/desktop-workbench.md#updater) |

## 存储清理与迁移

**只想释放空间**时，打开「设置 → 存储空间」，刷新占用后按类别查看。

- **浏览器缓存和运行日志**可分开清理。缓存清理保留 Cookie、站点存储和草稿。运行日志和下方的启动诊断日志位于不同目录。
- **历史对话及附件**会永久删除所选对话及相应子对话，并回收没有其他引用的受管资源。本地原文件保留。数据库会复用释放的页，文件大小可能暂时不变。
- **设计资源**可分别选择本地稿件、未引用素材和导入字体。删除字体可能改变稿件的显示。核对选择后再确认。

**想把数据移到另一块磁盘**时，打开「设置 → 高级设置 → 本地存储」，在「数据目录」旁点「更改位置」。

1. 保存编辑内容，等当前任务结束。选择可读写、空间足够且与现有目录互不包含的本机空目录。
2. 核对扫描出的源目录、目标目录、所需空间和风险提示。确认后点「重启并开始迁移」。
3. 等待复制、校验和重启。抽查原有对话、模型配置和附件能否正常打开。暂时保留旧目录不会影响使用。
4. 确认不再需要旧数据后，从应用提供的旧目录管理入口处理。永久删除旧目录后不能再用它恢复。

[空间管理实现](../desktop/main/data-root.md#磁盘空间管理) · [迁移与验证](../desktop/main/data-root.md#正常迁移) · [数据位置设置](../../apps/desktop/renderer/src/features/settings/data-root/DataLocationSettings.tsx)

## 收集诊断信息

应用能打开时，进入「设置 → 系统 → 日志」，点「打开日志目录」。不能进入工作台时，可以按下表查找。路径以系统默认的应用数据目录为例。

| 版本 | macOS | Windows |
| --- | --- | --- |
| 安装版 | `~/Library/Application Support/Setsuna Desktop Bootstrap/logs/` | `%APPDATA%\Setsuna Desktop Bootstrap\logs\` |
| 源码开发版 | `~/Library/Application Support/Setsuna Desktop Development/Setsuna Desktop Bootstrap/logs/` | `%APPDATA%\Setsuna Desktop Development\Setsuna Desktop Bootstrap\logs\` |

Windows 路径可粘贴到资源管理器地址栏。使用 PowerShell 时用 `$env:APPDATA` 读取目录。诊断记录独立于可迁移的数据目录。[目录规则](../../apps/desktop/main/src/data-root/layout.ts) · [日志格式与保留范围](../features/diagnostics.md)

打开 `desktop-diagnostics.jsonl`，按 UTC 时间 `timestamp` 和启动会话 `sessionId` 找到相关记录，再看 `event` 和 `details`。较早的记录可能在轮转文件中。该日志侧重进程启动、异常退出与恢复。只排查某轮模型或工具调用时，可在「高级设置」启用「对话调试」，再打开对应对话的[调试面板](../desktop/renderer/workspace-and-debug.md#conversation-debug)。

提交[问题反馈](https://github.com/Setsuna-Agent/setsuna-desktop/issues)时，附上应用版本、系统与架构、发生时间和时区、最短复现步骤、预期结果与实际结果。只附与问题相关且已脱敏的片段。不要上传整个数据目录、密钥、请求头或私人对话。涉及安全漏洞时请按[安全报告流程](../../SECURITY.md)私下反馈。

[使用指南](README.md) · [文档首页](../README.md)
