# 设置与能力管理

[设置](../../../apps/desktop/renderer/src/features/settings/)管理应用和运行时偏好。[能力管理](../../../apps/desktop/renderer/src/features/capabilities/)提供插件、Skill 和 MCP 的导航与共享布局，各功能包负责业务数据和操作。

| 想查什么 | 从哪里开始 |
| --- | --- |
| 页面注册、子页、自动保存 | [页面编排](#页面编排) · [宿主设置页清单](../../../apps/desktop/renderer/src/composition/builtin-renderer-plugins.tsx) · [设置插槽](../../../packages/renderer-contracts/src/settings.ts) |
| 模型、审批、数据迁移、工具链 | [模型服务](#provider-settings) · [访问模式](#访问模式与审批审查) · [数据目录](#data-root) · [工具链](#workspace-dependencies) |
| 插件、Skill 和 MCP 的页面与状态 | [能力入口](#capabilities) · [刷新流程](#state-与-refresh) · [能力契约](../../../packages/renderer-contracts/src/capabilities.ts) |

普通 Plugin 的业务配置归属于该 Plugin 详情页，不进入“通用”“关于”等宿主 Settings section。manifest 中的受限声明式 UI 由 Plugin Management 在对应详情内挂载；Settings extension Slot 只供随 Desktop 编译、具有明确宿主信息架构归属的内部 Feature 使用。

## Settings

### 页面编排

二级管理页面使用 `SettingsViewUi.PageLayout`（宿主实现为 `shared/ui/SettingsPageLayout.tsx`），统一设置面包屑、返回动作、标题和 720px 内容宽度。面包屑与能力详情共用 `shared/ui/AppRouteBreadcrumb.tsx`，通过 `AppRouteTopbarPortal` 放入窗口标题栏。设置子页与能力详情均在面包屑最左侧提供返回按钮，内容区不再单独渲染导航栏。浏览器的管理页与「个性化 → 记忆预览」共用此布局。父页面标题置于 `SettingsSectionExtensionOutlet` 的默认内容内，进入扩展子页时一同替换，避免同时显示父、子两套标题。业务 Feature 继续持有列表、编辑表单与操作状态。

设置位置由 `AppReadyLayout` 持有，并以 `SettingsPageLocation` 的分区和子页路径一起纳入全局前进、后退历史。`SettingsPage` 通过受控属性切换位置，使用 `SettingsPageNavigationProvider` 向 Feature 提供当前分区内的路径和导航动作；路径含义由 Feature 解释，宿主不识别浏览器的 `import`、`extensions` 等页面。浏览器管理页和扩展详情使用这条链路，外部打开扩展管理时一次提交完整目标。普通进入设置恢复上次位置，显式选择分区则进入该分区首页。

`AppRouteSurface` 挂载窗口级 `PageSessionProvider`，保留扩展子页等轻量页面状态；分区、扩展子页和 `PageLayout` 按页面身份记录所属容器的滚动位置，首次进入从顶部开始，返回恢复。同一页面刷新不重置位置，不对内容节点调用 `scrollIntoView`。隐藏的设置与能力页面仍卸载，不因此增加启动加载。能力目录同样保留类别、详情选择、搜索和列表滚动；主动点击一级目录入口回到目录。

沿用原有宽度规则：普通表单上限 720px，用量分析上限 1040px，模型服务保留原来的全宽工作区。滚动恢复直接使用 SettingsPage 的 viewport ref，不插入 DOM 包装层，避免破坏原有直接子节点选择器。

`SettingsPage.tsx` 负责宿主 section 导航和数据/回调分发，并消费 `renderer.settings.page` keyed Slot 与当前 page 拥有的 `renderer.settings.page.extensions` Slot。页面 metadata 和 renderer 来自同一 contribution，导航不再维护第二份 Feature catalog。具体宿主内容位于：

- `sections/`
- `data-root/`
- `storage/`
- `components/`
- `styles/`

页面根不应包含 provider normalize、calendar 聚合或数据根错误翻译等纯逻辑。

个性化提示词、工作树设置、模型服务和共享 runtime 偏好通过同一个 [SettingsAutosave](../../../packages/renderer-ui/src/settings/autosave.ts) 实现保存。每份配置独立排队，页面选择在输入停顿、操作完成或字段失焦时提交。队列按顺序写入，保留可重试的最新编辑。提示词和工作树表单通过 [useSettingsAutosave](../../../apps/desktop/renderer/src/features/settings/useSettingsAutosave.ts) 处理离页提交和失败通知。

设置侧栏按用途分组，组内顺序由各页面 contribution 的 `order` 决定。未注册页面的分组不显示，未知分组的页面仍进入“功能”。

“高级设置”的“允许 Agent 协作”控制自动委派。开启时，Agent 可根据任务需要和用户、项目指令直接委派。关闭时，同一次模型回复里的启动或恢复请求合并到“工作中”的一条授权记录。新请求展开该工具行，显示各 Agent 的头像和任务。允许、拒绝或取消后只收起工具行，外层工作记录保留当前展开状态。同批启动成功后，这一行显示已启动 Agent 的头像和启动次数。再次展开可查看本批决定，点击已启动的 Agent 名称可进入对应的子对话。后续回复提出的新任务单独授权。`multi_agent` 优先于旧配置 `multi_agent_v2`，两者均未配置时默认开启。设置保存时写入主开关并移除旧别名。

| 分组（`navigationGroupId`） | 宿主与已注册 Feature 提供的页面 |
| --- | --- |
| 应用偏好（`preferences`） | 通用、键盘快捷键、个性化 |
| 模型与用量（`models-and-usage`） | 模型服务、专用模型、[子智能体](../../../packages/features/collaboration/src/renderer/feature.tsx)、用量分析 |
| 工作环境（`workspace`） | [工作树](../../features/desktop-workbench.md#工作树)、浏览器、电脑控制、代理服务器 |
| 数据管理（`data-management`） | 归档对话、存储空间 |
| 系统（`system`） | 高级设置、实验性功能、日志、关于 |

“存储空间”是设置侧栏“数据管理”组中的独立页面，点击后直接进入管理视图。`StorageUsageOverview` 将实际占用、分段占用条、分类图例和数据路径收在容量卡片内；历史对话、缓存与日志使用分组导航入口及独立选择弹窗。历史对话可按最后更新时间、归档状态和标题筛选，切换筛选清空旧选择，避免删除不可见的目标。

`useStorageManagement` 独立加载磁盘占用和对话列表，任一完成即可使用对应入口。`storageUsageCache` 只持久化最近一次扫描的汇总大小和根目录身份；重新进入先读取匹配目录的统计，再后台更新，失败保留已有结果。扫描结束后即使页面已离开仍可保存统计，旧请求不能覆盖更新请求的缓存；切换根目录会重建页面，清空旧选择。首次扫描用共享 `Skeleton` 占位，不缓存对话内容或清理选择。扫描仅由进入页面、手动刷新或清理完成触发，不进入应用启动关键路径。清理前使用共享确认对话框，批量删除遇到跨窗口取消会停止后续操作，关联附件沿用原有 owner 清理。部分失败保留未完成选择；清理完成立即更新已删除的对话，重新统计占用在后台进行，不延长清理弹窗的忙碌状态。

### 键盘快捷键

各平台默认组合和修改步骤见[快捷键速查](../../guide/shortcuts.md)。录制与冲突处理由 [KeyboardShortcutsSettings](../../../apps/desktop/renderer/src/features/settings/shortcuts/KeyboardShortcutsSettings.tsx) 负责。

头像菜单的「键盘快捷键」按需加载 `KeyboardShortcutsDialog`，以可搜索的分组列表展示当前平台的有效绑定；自定义或取消绑定后，总览直接使用 `KeyboardShortcutsProvider` 的结果。总览与设置编辑页共用快捷键目录和搜索逻辑，支持操作名称、描述、按键符号及 macOS 修饰键名称；总览不提供编辑控件。

快捷键录制中的 Tab/Shift+Tab 退出录制并保留浏览器焦点导航；IME 组合输入和按键重复不会写入绑定。

### Sections

| 文件 | 内容 |
| --- | --- |
| `GeneralSettings.tsx` | 主题、字体偏好（含独立的界面字号和 Markdown 字号）、缩放、外观与 Windows 关闭窗口行为 |
| `PersonalizationSettings.tsx` | Global prompt、Setsuna style |
| `RuntimeSettings.tsx` | Approval、permission、developer features、runtime 行为 |
| `ExperimentalSettings.tsx` | 实验功能开关，以及触发时机、结果使用、用量与关闭行为说明 |
| `TaskModelSettings.tsx` | 宿主提供上下文压缩和追问预输入的模型选择，其他专用模型由各 Feature 贡献 |
| `ArchivedThreadsSettings.tsx` | 归档线程管理 |
| [WorktreeSettings.tsx](../../../apps/desktop/renderer/src/features/settings/worktrees/WorktreeSettings.tsx) | 项目工作树、环境脚本、仓库规则与归档恢复 |
| [StorageSettings.tsx](../../../apps/desktop/renderer/src/features/settings/storage/StorageSettings.tsx) | 分类磁盘占用、历史对话及附件、设计资源、缓存和日志清理 |

“日志”由 [Diagnostics Feature](../../features/diagnostics.md) 通过 Settings page Slot 注册在系统组，页面和 `useDiagnosticLogs` 位于该 Feature 的 renderer 入口。进入分区时通过注入的窄 preload bridge 读取固定日志路径，打开失败统一通知 Toast；页面不直接访问文件系统，也不扫描或读取日志正文。

Memory 是独立 renderer Feature，设置入口集成到现有分区。它在 setup 中通过 `registerSettingsPageExtension(context.ui, ...)` 注册两个 keyed extension，把启用、生成、外部上下文策略和记忆管理入口追加到“个性化”，把提取和整理模型追加到“专用模型”。预览、删除、清空和保存状态由 Feature 持有。宿主通过 Slot props 中的 `ui` 注入标准 Section、Group、Row、Switch、ModelPicker 和 Button，记忆设置接口提供可用的模型选项。

Updater 通过 Settings extension Slot 填充宿主保留的“关于”分区，由 `UpdaterRendererStateService` 单点订阅 preload 状态。更新下载完成后，Feature 通过 `renderer.shell.topbar.action` 在工作台顶栏显示对应的安装按钮。点击按钮会先确认，选择“稍后”后仍可从顶栏继续安装。

完整设置页 contribution 可用 `navigationGroupId` 声明宿主导航分组；没有已知宿主归属的 contribution 才进入独立“功能”分组。宿主设置页只消费 Slot descriptor，业务状态和 bridge 调用由对应 Feature 持有。

Network Proxy 同样通过 Settings page Slot 提供完整“代理服务器”页面，状态订阅、编辑动作、文案与 scoped CSS 位于 `packages/features/network-proxy/src/renderer`。Model Provider Feature 通过宿主 capability 读取代理服务器公开投影；宿主设置页不直接调用代理 bridge，也不拥有代理 section。preload 子桥类型由 Feature contract 贡献，renderer 不接触端口、凭据或本地文件。

`shared/ui/SettingsViewUi.tsx` 是 Settings View 的宿主设计系统入口。它把 `@setsuna-desktop/renderer-ui` 的基础控件和宿主设置页布局样式注入 Feature，统一 focus、disabled、danger/primary、密度与可访问性；Feature 只为预览卡片、业务结果等特有 presentation 写 scoped CSS，并使用 `tokens.css` 公开的 `--sd-*` 语义 token。完整页面默认由宿主渲染标题；需要把 Feature 状态动作放进标题栏时，contribution 声明 `pageHeading: 'view'`，再使用注入的 `ui.PageHeading`，不能用正文定位或负 margin 模拟标题 action。

“实验性功能”是设置侧栏“系统”组中的独立页面，其中“后台上下文压缩”开关保存 `features.backgroundContextCompaction`，默认关闭。简短说明后提供主题色“查看详情”按钮，点击共享 Dialog 展示触发时机、结果使用、用量与限制、关闭行为四部分，明确后台任务在自动压缩阈值的约 80% 开始尝试、结果需校验后使用、原始聊天记录保留、无效结果仍可能产生模型用量，以及关闭后仍会按需自动压缩。沿用共享 runtime 偏好保存链路，保留其他 feature flags；保存完成后生效，失败使用 Toast 且保持已确认状态。关闭会通过 ConfigStore 订阅取消后台候选。

“追问预输入”开关保存 `features.promptSuggestions`，默认关闭。开启时，专用模型页显示追问预输入的模型选择器，配置保存在 `taskModels.promptSuggestions`。未设置或引用失效时跟随当前对话模型。关闭功能会保留选择并取消待处理的预测。

### Provider settings

模型服务通过 Settings page Slot 注册页面，宿主提供设置控件、品牌图标和代理能力。其他页面只读取已确认保存的模型配置。防抖保存、离页时提交草稿和失败重试由常驻的 [Model Provider renderer service](../../features/model-provider.md#renderer) 管理。

Git 的提交生成与冲突解决模型同时出现在“专用模型”设置和变更记录的“设置”弹窗中，均默认跟随当前对话模型。两处读取同一个 `desktop-review/git-settings` 文档；选定冲突解决模型不会自动打开解决冲突开关，开关和两种提示词在 Git 弹窗中配置。

### 访问模式与审批审查

聊天输入区的三个访问模式会原子保存审批策略、审批主体和权限配置：

- “请求批准”：`on-request + user + workspace-write`，工作区内的读取、编辑和常规命令无需审批；越过沙箱边界时由用户决定。
- “替我审批”：`on-request + automatic + workspace-write`，只把 policy 检出的交互审批交给独立审查模型。
- “完全访问”：`full + user + danger-full-access`，不运行 OS sandbox 或审批审查。文件删除包含在该模式的授权范围内，
  `rm -f`、`rm -rf`、Windows 强制删除命令等不再仅因命中删除启发式规则而拒绝；用户配置的显式 exec deny 规则仍在执行前生效。
  `full` 审批策略搭配受限权限配置时仍保留强制删除拒绝规则。Windows Shell 即使处于完全访问，也会将 `TEMP` / `TMP` / `TMPDIR` 指向系统临时
  目录下的独立会话目录，并在进程结束后清理；临时文件不应回落到当前项目工作区。

Approval Review Feature 通过目标为 `taskModels` 的 Settings extension Slot 贡献独立 provider/model 选择；值保存在 Feature settings，未配置或引用失效时跟随当前对话模型。自动审查的等待、允许、拒绝和人工降级状态仍由 Core tool run 投影展示，renderer 不持有未截断工具参数，也不能回答标记为 `automatic` 的审批请求。

Review Feature 在“专用模型”中分别贡献“代码审查”和“提交消息生成”，复用相同模型选择控件，配置保存在独立 Feature settings document。提交消息生成默认跟随当前对话模型；AI 按钮与提交时留空自动生成共用此配置。

### Data root

`data-root/` 展示 main 的迁移/恢复状态：

- `DataLocationSettings`
- `DataMigrationProgressPage`
- `DataRootRecoveryPage`
- `DataMigrationCleanupPage`
- `RetainedDataRootBackupList`
- Issue/format/message helpers

「高级设置 → 本地存储」通过 `window.setsunaDesktop.dataRoot` 访问主进程。查询状态和扫描目标时应用继续运行，确认迁移后才重启进入维护流程。「存储空间」另行负责按需统计与清理。[迁移与恢复流程](../main/data-root.md)

### Usage

用量页从 Settings page Slot 挂载，自行读取统计。宿主在产生用量的轮次结算后通知 Feature 重新读取，使设置页和会话概览收敛到持久化数据。最后一个订阅者离开时释放 controller。[统计与事件来源](../../features/operations-and-environment.md#usage)

### Workspace dependencies

「高级设置」（`runtime`）通过扩展插槽接入 [Workspace Dependencies](../../../packages/features/workspace-dependencies/src/renderer/feature.tsx)。设置视图、控制器、文案和样式由该包持有，宿主页不读取包源或工具链状态。

[Windows Sandbox](../../../packages/features/windows-sandbox/src/renderer/feature.tsx) 只在 Windows 向「高级设置」注册扩展，负责沙箱状态、安装、修复、卸载和界面。宿主设置页无需直接访问平台和沙箱桥。

Feature 的 typed operations 读取 Node.js/Python/uv 状态、更新 npm/Python 包源，并执行诊断或修复。修复会复用健康的本机或托管工具，只补齐缺失、损坏或版本过低的环境；实际下载、校验和安装在 Feature runtime，不在 renderer 执行进程。旧 `config.json.desktopSettings` 包源字段只作为一次性迁移输入，迁移成功后退役，不再通过统一 `DesktopRuntimeClient` 或根 Config 修改。

## Capabilities

`CapabilitiesShell.tsx` 是薄宿主：它从 `renderer.settings.page` keyed Slot 的 metadata 生成一级导航，交给独立的 `CapabilitiesSidebar` 展示，并把当前 key 对应的页面 contribution 挂到 outlet。它不读取 Plugin、Skill、MCP snapshot，也不执行业务 mutation。

插件侧栏替代聊天的项目与会话列表，分类入口下方通过 `renderer.capabilities.sidebar` Slot 展示已安装插件。Plugin Management 的 `InstalledPluginsSidebar` 直接订阅自己的 service，负责搜索过滤、安装状态更新和安装 ID 到市场详情 ID 的映射；宿主只提供导航回调。侧栏折叠状态与聊天独立，分类入口会返回所属目录并清理详情或编辑模式。

三个一级页面由各自 Renderer Feature 在 setup 中注册，`navigationGroupId = capabilities.catalog` 只表达共同的信息架构：

- `packages/features/plugin-management/src/renderer/PluginCapabilitiesPage.tsx`
- `packages/features/skills/src/renderer/SkillsCapabilitiesPage.tsx`
- `packages/features/mcp/src/renderer/McpCapabilitiesPage.tsx`

宿主只通过 Slot props 提供设计系统、当前 workspace、创建对话入口和选中的 Plugin ID。业务页面直接消费自己 setup 创建的 service；缺失 contribution 时由 composition root 的 `FeatureRecoveryShell` 提供诊断与恢复入口。

Hook 不再作为一级目录或独立表单暴露；它是 Plugin Bundle 内的一项能力，由插件创建、导入和安装流程统一管理。

### Plugin market

插件详情由 Plugin Management 挂载。图片生成等第一方功能通过详情插槽注入自己的设置和测试视图，未安装时不展示。市场只向 renderer 返回无路径摘要，本地目录安装走[原生选择器](../main/native-capabilities.md#plugin-management)。安装、升级和扩展声明见 [Plugin Bundle](../../extensions/plugins/bundles.md)。

### MCP

宿主提供当前工作区和导航，MCP 页面负责服务状态、工具发现、OAuth 和写入后的刷新。列表隐藏凭据，运行时接收结构化参数。[MCP 管理接口](../../features/mcp.md)

### Skills

从能力页发起“用对话创建 Skill”时，创建请求由下一次主聊天输入框消费，切换页面或重建 composer 后仍有效。目录发现、额外根目录和编辑权限由 [Skills](../../extensions/skills/README.md) 管理。

### Hooks

Hook 随插件创建、安装并在该插件的详情中查看。宿主接收无路径投影，管理操作使用不透明的 Hook ID 与当前命令哈希。安装来源和信任状态由 Plugin Management 校验。[插件声明](../../extensions/plugins/bundles.md)

## State 与 refresh

宿主 Settings 通过 `useRuntimeClientState` facade 获取通用 Config；Skills、MCP，以及 Plugin 列表、市场、extension 与 Hook 状态由各自 renderer service 独立持有。composition root 只提供一个窄 `CapabilitiesRefreshCoordinator`：三个 Feature 在 setup 时登记自己的刷新动作，调用方按 owner 请求刷新；单个 owner 失败会记录后台错误，但不会阻止其他 owner 收敛。

刷新规则：

- Config save 后更新统一 config state。
- Image Generation、Vision Recognition 与 Workspace Dependencies 的设置更新不经过统一 config state，成功后只刷新所属 Feature controller。
- Skills、MCP 与 Plugin Management 分别维护独立 snapshot，迟到的旧 refresh 不覆盖新状态；Plugin Management 串行 Hook mutation，并让已开始的旧 refresh 无法覆盖 mutation 结果。
- Hook query 记录当前 project cwd；切换 project 或后台刷新失败时保留最后一次有效投影。
- Plugin install/update/remove 先由 Feature service 重读 Plugin snapshot，再通过 coordinator 刷新可能被 Bundle 改变的 Skill 与 MCP；Skill 的 Plugin/MCP dependency mutation 同样只请求相关 owner。runtime 初次 ready 与 turn 结算触发一次 best-effort `refreshAll()`，因此协作子线程的能力变更也能收敛。

## Developer features

全局开关默认关闭。关闭时需要同时：

- 隐藏 conversation debug 入口。
- 卸载已打开面板。
- 停止 trace polling。
- 让 runtime debug trace route 不可用。

不能只隐藏菜单而让数据继续在后台采集。

## 测试

宿主导航和插槽变更检验页面缺失时的恢复、前进后退与离页后的请求。修改某个功能的保存或刷新时，回到对应 Feature 的 renderer 测试，验证旧响应无法覆盖新设置。[定向命令](../../development/testing.md#定向测试)
