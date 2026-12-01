# Settings 与 Capabilities

源码：

- `apps/desktop/renderer/src/features/settings/`
- `apps/desktop/renderer/src/features/capabilities/`（宿主壳与共享布局样式）
- `packages/features/{plugin-management,skills,mcp}/src/renderer/`（能力页面与状态 owner）
- `packages/renderer-contracts/src/{settings,capabilities}.ts`（Slot 与刷新 contract）

Settings 管理用户与 runtime 配置；Capabilities 管理可安装或可调用的扩展能力。两者共享 runtime state，但承担不同产品语义。

普通 Plugin 的业务配置归属于该 Plugin 详情页，不进入“通用”“关于”等宿主 Settings section。manifest 中的受限声明式 UI 由 Plugin Management 在对应详情内挂载；Settings extension Slot 只供随 Desktop 编译、具有明确宿主信息架构归属的内部 Feature 使用。

## Settings

### 页面编排

二级管理页面使用 `SettingsViewUi.PageLayout`（宿主实现为 `shared/ui/SettingsPageLayout.tsx`），统一设置面包屑、返回动作、标题和 720px 内容宽度。面包屑与能力详情共用 `shared/ui/AppRouteBreadcrumb.tsx`，通过 `AppRouteTopbarPortal` 放入页面顶栏：macOS 位于窗口标题栏，Windows 位于菜单栏下方的内容顶栏。设置子页与能力详情均在面包屑最左侧提供返回按钮，内容区不再单独渲染导航栏。浏览器的管理页与「个性化 → 记忆预览」共用此布局。父页面标题置于 `SettingsSectionExtensionOutlet` 的默认内容内，进入扩展子页时一同替换，避免同时显示父、子两套标题。业务 Feature 继续持有列表、编辑表单与操作状态。

设置位置由 `AppReadyLayout` 持有，并以 `SettingsPageLocation` 的分区和子页路径一起纳入全局前进、后退历史。`SettingsPage` 通过受控属性切换位置，使用 `SettingsPageNavigationProvider` 向 Feature 提供当前分区内的路径和导航动作；路径含义由 Feature 解释，宿主不识别浏览器的 `import`、`extensions` 等页面。浏览器管理页和扩展详情使用这条链路，外部打开扩展管理时一次提交完整目标。普通进入设置恢复上次位置，显式选择分区则进入该分区首页。

`AppRouteSurface` 挂载窗口级 `PageSessionProvider`，保留扩展子页等轻量页面状态；分区、扩展子页和 `PageLayout` 按页面身份记录所属容器的滚动位置，首次进入从顶部开始，返回恢复。同一页面刷新不重置位置，不对内容节点调用 `scrollIntoView`。隐藏的设置与能力页面仍卸载，不因此增加启动加载。能力目录同样保留类别、详情选择、搜索和列表滚动；主动点击一级目录入口回到目录。

`SettingsPage.tsx` 负责宿主 section 导航和数据/回调分发，并消费 `renderer.settings.page` keyed Slot 与当前 page 拥有的 `renderer.settings.page.extensions` Slot。页面 metadata 和 renderer 来自同一 contribution，导航不再维护第二份 Feature catalog。具体宿主内容位于：

- `sections/`
- `data-root/`
- `storage/`
- `components/`
- `styles/`

页面根不应包含 provider normalize、calendar 聚合或数据根错误翻译等纯逻辑。Global prompt 由独立 hook 持有编辑版本，旧保存回包不能替换后续输入；离开时 flush，失败草稿在当前窗口内保留，通知可重试。共享 runtime 偏好写入串行执行。

设置侧栏按用途分组，组内顺序由各页面 contribution 的 `order` 决定。未注册页面的分组不显示，未知分组的页面仍进入“功能”。

“高级设置”的“允许 Agent 协作”控制自动委派。开启时，Agent 可根据任务需要和用户、项目指令直接委派。关闭时，同一次模型回复里的启动或恢复请求合并到“工作中”的一条授权记录。新请求展开该工具行，显示各 Agent 的头像和任务。允许、拒绝或取消后只收起工具行，外层工作记录保留当前展开状态。同批启动成功后，这一行显示已启动 Agent 的头像和启动次数。再次展开可查看本批决定，点击已启动的 Agent 名称可进入对应的子对话。后续回复提出的新任务单独授权。`multi_agent` 优先于旧配置 `multi_agent_v2`，两者均未配置时默认开启。设置保存时写入主开关并移除旧别名。

| 分组（`navigationGroupId`） | 页面顺序 |
| --- | --- |
| 应用偏好（`preferences`） | 通用、键盘快捷键、个性化 |
| 模型与用量（`models-and-usage`） | 模型服务、专用模型、用量分析 |
| 工作环境（`workspace`） | 环境、浏览器、电脑控制、代理服务器 |
| 数据管理（`data-management`） | 同步、归档对话、存储空间 |
| 系统（`system`） | 高级设置、实验性功能、日志、关于 |

“存储空间”是设置侧栏“数据管理”组中的独立页面，点击后直接进入管理视图。`StorageUsageOverview` 将实际占用、分段占用条、分类图例和数据路径收在容量卡片内；历史对话、缓存与日志使用分组导航入口及独立选择弹窗。历史对话可按最后更新时间、归档状态和标题筛选，切换筛选清空旧选择，避免删除不可见的目标。

`useStorageManagement` 独立加载磁盘占用和对话列表，任一完成即可使用对应入口。`storageUsageCache` 只持久化最近一次扫描的汇总大小和根目录身份；重新进入先读取匹配目录的统计，再后台更新，失败保留已有结果。扫描结束后即使页面已离开仍可保存统计，旧请求不能覆盖更新请求的缓存；切换根目录会重建页面，清空旧选择。首次扫描用共享 `Skeleton` 占位，不缓存对话内容或清理选择。扫描仅由进入页面、手动刷新或清理完成触发，不进入应用启动关键路径。清理前使用共享确认对话框，批量删除遇到跨窗口取消会停止后续操作，关联附件沿用原有 owner 清理。部分失败保留未完成选择；清理完成立即更新已删除的对话，重新统计占用在后台进行，不延长清理弹窗的忙碌状态。

### Sections

| 文件 | 内容 |
| --- | --- |
| `GeneralSettings.tsx` | 主题、字体、缩放、外观与 Windows 关闭窗口行为 |
| `PersonalizationSettings.tsx` | Global prompt、Setsuna style |
| `RuntimeSettings.tsx` | Approval、permission、developer features、runtime 行为 |
| `ExperimentalSettings.tsx` | 实验功能开关，以及触发时机、结果使用、用量与关闭行为说明 |
| `TaskModelSettings.tsx` | 宿主上下文压缩模型选择；其他专用模型由各 Feature 贡献 |
| `ArchivedThreadsSettings.tsx` | 归档线程管理 |
| `StorageSettings.tsx` | 分类磁盘占用、历史对话及附件、缓存和日志清理 |

“日志”由 [Diagnostics Feature](../../features/diagnostics.md) 通过 Settings page Slot 注册在系统组，页面和 `useDiagnosticLogs` 位于该 Feature 的 renderer 入口。进入分区时通过注入的窄 preload bridge 读取固定日志路径，打开失败统一通知 Toast；页面不直接访问文件系统，也不扫描或读取日志正文。

Memory 是独立 renderer Feature，但不单独占用设置导航。它在 setup 中通过 `registerSettingsPageExtension(context.ui, ...)` 注册两个 keyed extension，把启用/生成/外部上下文策略和记忆管理入口追加到“个性化”，把抽取/整理模型追加到“专用模型”；preview、delete、clear 和保存状态仍由 Feature 自己持有，`SettingsPage` 不接收任何 Memory 专用 prop。标准 Section/Group/Row、Switch、Select 和 Button 由宿主通过 Slot props 中的 `ui` 注入，因此业务所有权独立不等于信息架构或视觉系统独立。

Updater 也是独立 renderer Feature。它通过 Settings extension Slot 填充宿主保留的“关于”分区，并由 `UpdaterRendererStateService` 单点订阅 preload 状态；设置页和 App controller 不传递 updater 专用 props。顶栏铃铛由 Feature 自己注册到 `renderer.shell.topbar.action`，状态、动作、文案和样式均由 `packages/features/updater/src/renderer` 持有。

完整设置页 contribution 可用 `navigationGroupId` 声明宿主导航分组；没有已知宿主归属的 contribution 才进入独立“功能”分组。宿主设置页只消费 Slot descriptor，业务状态和 bridge 调用由对应 Feature 持有。

Network Proxy 同样通过 Settings page Slot 提供完整“代理服务器”页面，状态订阅、编辑动作、文案与 scoped CSS 位于 `packages/features/network-proxy/src/renderer`。Model Provider Feature 通过宿主 capability 读取代理服务器公开投影；宿主设置页不直接调用代理 bridge，也不拥有代理 section。preload 子桥类型由 Feature contract 贡献，renderer 不接触端口、凭据或本地文件。

`shared/ui/SettingsViewUi.tsx` 是 Settings View 的宿主设计系统入口。它把 `@setsuna-desktop/renderer-ui` 的基础控件和宿主设置页布局样式注入 Feature，统一 focus、disabled、danger/primary、密度与可访问性；Feature 只为预览卡片、业务结果等特有 presentation 写 scoped CSS，并使用 `tokens.css` 公开的 `--sd-*` 语义 token。完整页面默认由宿主渲染标题；需要把 Feature 状态动作放进标题栏时，contribution 声明 `pageHeading: 'view'`，再使用注入的 `ui.PageHeading`，不能用正文定位或负 margin 模拟标题 action。

“实验性功能”是设置侧栏“系统”组中的独立页面，其中“后台上下文压缩”开关保存 `features.backgroundContextCompaction`，默认关闭。简短说明后提供主题色“查看详情”按钮，点击共享 Dialog 展示触发时机、结果使用、用量与限制、关闭行为四部分，明确后台任务在自动压缩阈值的约 80% 开始尝试、结果需校验后使用、原始聊天记录保留、无效结果仍可能产生模型用量，以及关闭后仍会按需自动压缩。沿用共享 runtime 偏好保存链路，保留其他 feature flags；保存完成后生效，失败使用 Toast 且保持已确认状态。关闭会通过 ConfigStore 订阅取消后台候选。专用模型页只负责选择压缩模型。

### Provider settings

模型服务由 `packages/features/model-provider/` 独立拥有，并通过 Settings page Slot 挂载到宿主设置页。renderer service 负责读取、暂存和串行保存，宿主只注入 Settings UI、品牌图标和网络代理能力。

模型服务使用铺满设置内容区的 `wide` 布局。左栏承载标题、添加、搜索和服务选择，右栏承载服务开关、连接配置及单列模型列表；两栏独立滚动，窄内容区按容器宽度收缩。设置仍自动保存。防抖与离页 flush 由常驻 service 管理；失败保留草稿，由全局 Toast 提供重试，其他页面只读取已确认保存的投影。

Feature 管理：

- Pi 内置厂商/方案、API key 与模型目录。
- 自定义兼容服务的协议、base URL 和模型同步。
- Thinking effort、max output、vision 等能力。
- Provider/model 品牌图标。
- 模型批量选择与删除。

规则：

- API key 留空不能覆盖已保存 secret。
- Renderer 只看到 `apiKeySet`/preview。
- 厂商或方案变更保留已有模型、密钥及自定义配置，只更新所选连接的目录身份、协议与地址；显式选择自定义服务不能被旧配置迁移再次识别成预设厂商。
- Provider capabilities 来自 Pi catalog 或 discovery，不在 UI 写死厂商私有 payload。
- Base URL normalize 和 provider validation 最终仍由 runtime store 执行。
- 模型列表没有厂商级“默认模型”概念；聊天和宿主任务各自保存 provider/model 引用。
- 同步结果必须确认后应用，并在连接配置变化时丢弃旧请求结果。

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

数据根不通过 `saveConfig()` 热更新；所有动作调用 `window.setsunaDesktop.dataRoot` 并预期 relaunch。详细状态机见 [main 数据根](../main/data-root.md)。

### Usage

Usage 是独立纵向 Feature，源码位于 `packages/features/usage/`。renderer setup 通过
Usage 的 Renderer Feature 注册完整的“用量分析” Settings page entry，并归入宿主“模型与服务”导航组。
`SettingsPage` 只渲染当前 Slot winner，不接收 usage 数据或 query callback。
Usage 声明 view-owned page heading，把「时段 / 厂商 / 模型」三个 `ui.SelectField` 筛选框作为 `ui.PageHeading` 的 action 渲染在标题右侧。

Feature 自己负责：

- 总览主视觉：当前时段 Token 主数字、Token 构成条，以及近 30 天每日走势。
- Provider/model 分布：前 5 项加“其他”合并，堆叠条分段之和等于时段总量。
- 年度 Activity calendar 及活跃天数、最长连续、活跃日均等年度统计。
- 调用明细。
- Provider/model branding 的语义输入；宿主通过 `usage.renderer-host` 注入实际图标与 Tooltip。
- 全部时间、今天、滚动 4h/24h/7d/30d 时段，可与厂商、模型筛选组合；厂商/模型选项取自未筛选快照的分桶 key。
- 最近调用明细按 10 条分页，翻页通过 usage query 的 `limit`/`offset` 按需读取。

用量页在 lazy chunk 和首次查询期间展示与内容区块对应的骨架。基线查询完成后先绘制概览，再按绘制帧逐块挂载模型/厂商分布、年度热力图与调用明细，避免全年 Tooltip 和表格一起阻塞首屏；刷新和筛选不重置已展示区块。`useUsageSettingsData` 持有基线查询、取消与重试，迟到结果不覆盖新快照，筛选/分页查询只返回结果；首次失败保留重试入口，后台刷新失败保留已有内容并通过 Toast 通知。

筛选通过 Feature contract 中的 `RuntimeUsageQuery.from/to/provider/model` 传给 runtime：时间按 `[from, to)`，
厂商/模型按与 `byProvider`/`byModel` 相同的分桶 key（含旧记录修正后的厂商名）过滤后再统一聚合；
renderer 只负责范围选择与展示，不重新计算计费真源。近 30 天走势与年度 Activity calendar 始终使用未筛选的
全局数据，避免短区间筛选把长期趋势图压缩成少量格子。所有图表只用强调色的明度梯度，跟随用户强调色与深浅主题。

会话概览中的 Token/调用数也由 Usage Feature 的线程 controller 投影。它以持久化记录为基线，
在 turn 运行或结算交接期间只补齐 thread 事件中的实时 token count，不再经过 App 级 `threadUsage` prop 链。
宿主在确有用量的 turn 结算后发送 Feature 失效通知；已打开的全部时间统计和对应线程投影会重读，controller 在最后一个订阅者离开时释放。

### Workspace dependencies

Workspace Dependencies 是独立纵向 Feature，源码位于 `packages/features/workspace-dependencies/`。renderer setup 通过 Settings extension Slot 把设置追加到“运行时”区域；设置视图、controller、文案和 scoped CSS 都由 Feature 自己持有，宿主页不读取包源或工具链状态。

Windows Sandbox 同样由 `packages/features/windows-sandbox/` 纵向拥有。renderer setup 仅在 Windows 注册“运行时”设置扩展；状态 controller、安装/修复/卸载动作、文案和 scoped CSS 均留在 Feature 内，宿主 Runtime Settings 不再读取平台或 sandbox bridge。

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

Plugin 管理的跨层所有权位于 `packages/features/plugin-management/`：contracts 声明聚合 snapshot、Hook projection 与安装、更新、卸载、详情、扩展信任、Renderer UI data/action/document、Hook 状态 typed operations；runtime 只通过 Plugin Store、Marketplace、Extension Manager 和 `RuntimeHookManagement` 窄 host 能力实现；renderer service 持有 Plugin/Hook snapshot、并发 refresh 与 mutation 后收敛。`PluginCapabilitiesPage`、`PluginDetail`、`PluginItemDialog` 和展示 helper 同样位于 Feature 包内，宿主不再保存或适配 Plugin/Hook 状态。

默认市场来自随应用打包的 `plugins/`，renderer 只接收无路径摘要。市场首页展示市场目录，卡片直接表达安装、更新和打开状态；已安装插件统一从左侧列表进入详情，包含本地导入项和已离开市场目录的安装项。详情页展示声明的 Tool/Skill/MCP/Hook/resource 元数据，并负责 install/update/uninstall 动作。

目录页的安装、导入和手动刷新失败通过宿主 `ui.Toast` 反馈，保留重试入口；页面进入时的后台仓库刷新失败不弹通知，也不插入常驻警告区域。

Capabilities 的分类导航在 macOS、Windows 上共用左侧插件侧栏，详情面包屑继续通过 `AppRouteTopbarPortal` 挂载到顶部。各 Feature page 自己持有标题、搜索、刷新、创建/导入和详情返回动作，但复用宿主注入的 controls 与共享能力页布局样式。

页面标题栏分别提供“用对话创建插件”和“导入本地插件”；存在旧版独立 Hook 时，目录页保留其清理入口。

图片生成和视觉识别第一方 Plugin 的配置不在 Plugin Management 页面中硬编码。各自的 renderer Feature 在 setup 中通过 `context.ui` 向对应 Plugin 详情的 typed Slot 注册设置与测试视图：

- `packages/features/image-generation/src/renderer/`
- `packages/features/vision-recognition/src/renderer/`

两个插件都默认不安装，只有用户从市场安装后详情页才显示 contribution。图片生成 Feature 维护自己的 Images API 服务配置；视觉识别 Feature 只列出“模型服务”中已启用服务下标记为支持图片的模型（不要求该模型是当前对话模型，因为 `model.enabled` 会随聊天模型切换被改写），在自己的 `model-selection` document 保存 provider/model 引用，并复用 provider 的服务地址、API key、协议和代理设置。组件只调用各自 typed Feature client，不读取根 Config，也不调用统一 `DesktopRuntimeClient` 的业务方法；输入框、文本域、选择器和按钮统一使用宿主注入的 `SettingsViewUi`，测试结果和图片预览仍由 Feature 自己布局。

Bundle 规则见 [Plugin Bundle](../../extensions/plugins/bundles.md)。

### MCP

`packages/features/mcp/src/renderer/McpCapabilitiesPage.tsx` 管理目录、详情和编辑状态：

- `stdio` / `streamable_http` transport。
- Command/args 或 URL。
- Env/header 的 key/value 编辑。
- Enabled、required、approval policy。
- Allowed/disabled tools。
- Fetch tools、OAuth login/logout。

保存时保持结构化字段，不把 command/args 拼成 shell 文本。List/status 不显示 secret 值。

目录按来源分为个人、插件、工作区、旧版配置和内置，仅显示非空分组。runtime 从插件索引的 `mcpServers[].owned` 投影 `pluginId`，仅由插件创建的服务归入插件分组；插件复用已有 MCP 配置时保留其原来源。Skill 与 MCP 目录共用分组样式，来源分类不改变服务的启停或编辑权限。

MCP 的 renderer 状态与命令由 `packages/features/mcp/src/renderer` 持有。Feature service 通过 typed operations 管理 server snapshot、工具发现、保存、启停、删除和 OAuth 登录/登出，并用统一请求序列阻止迟到 refresh 回退 mutation 结果；旧 `/v1/mcp/*` REST 与 App Server 仍作为兼容 adapter 调用同一个 `McpControl`。

### Skills

- `SkillsCapabilitiesPage.tsx`：目录、详情、启用、默认选择和 MCP dependency 状态。
- 同一 Feature 页面持有用户 Skill 创建/编辑状态；内置和 Plugin Skill 只读。

内置和 Plugin Skill 只读；用户 Skill 才能修改正文。MCP dependency 的安装与认证通过 runtime coordinator。

Skills 的 renderer snapshot 与命令由 `packages/features/skills/src/renderer/` 持有。Feature service 通过 `/v1/features/skills/*` typed operations 管理 catalog、extra roots、CRUD 和 MCP dependency，并串行化 mutation、阻止迟到 refresh 回退最新结果。额外 Skill 根目录也由 Skills Feature 通过 Settings extension Slot 挂到“运行时”，宿主 Settings 不再接收 Skills 专用 props。该设置扫描用户级的 `.agents`、Codex、Claude、Grok 和 Pi Skill 目录，由宿主把相对主目录约定解析为跨平台绝对路径；未继承且没有可发现 Skill 的目录不展示，其他目录显示 Skill 数量并支持一键继承，用户仍可通过系统目录选择器添加自定义根目录。

“用对话创建 Skill”发出面向下一次主聊天 composer 的待消费请求，不绑定短生命周期 `composerKey`；切换到聊天或 composer 重建后，请求仍会插入对应 Skill slot 并聚焦输入框。

### Hooks

能力页不提供独立 Hooks 标签、目录或手动编辑器。用户通过“用对话创建插件”让 AI 生成包含 Hook 的 Plugin Bundle，或导入已有 Bundle；插件详情继续展示 Hook 的声明和运行状态。renderer 只读取 Plugin Management 提供的无路径投影：管理动作使用 opaque ID + 当前 command hash，Plugin Hook 的绝对命令也不会跨过 Feature boundary；旧版独立用户 Hook 只保留管理所需的命令预览。

随应用发布的内置插件由应用控制的可信来源规则启用 Hook；Agent 创建插件时，Hook 内容和信任包含在同一次 `configure_plugin` 审批中。开发者本地导入仍按侧载边界处理，不因选中目录而自动取得信任。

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

Settings：

- `packages/features/model-provider/test/renderer/`
- `packages/features/network-proxy/test/renderer/`
- `packages/features/workspace-dependencies/test/renderer/`
- `packages/features/usage/test/renderer/`
- Data-root issue/backup UI。
- Task model settings。

Capabilities：

- `apps/desktop/renderer/test/unit/composition/capabilities-refresh-coordinator.test.ts`
- `apps/desktop/renderer/test/unit/composition/renderer-feature-composition.test.ts`
- `packages/features/{plugin-management,skills,mcp}/test/renderer/` 的 service/presentation 测试。
- Plugin Management Hook runtime/service。

跨层修改还需要 runtime config/MCP/Skill/Plugin store 与 server integration tests。

Git 的提交生成与冲突解决模型同时出现在“专用模型”设置和变更记录的“设置”弹窗中，均默认跟随当前对话模型。两处读取同一个 `desktop-review/git-settings` 文档；选定冲突解决模型不会自动打开解决冲突开关，开关和两种提示词在 Git 弹窗中配置。


头像菜单的「键盘快捷键」按需加载 `KeyboardShortcutsDialog`，以可搜索的分组列表展示当前平台的有效绑定；自定义或取消绑定后，总览直接使用 `KeyboardShortcutsProvider` 的结果。总览与设置编辑页共用快捷键目录和搜索逻辑，支持操作名称、描述、按键符号及 macOS 修饰键名称；总览不提供编辑控件。

快捷键录制中的 Tab/Shift+Tab 退出录制并保留浏览器焦点导航；IME 组合输入和按键重复不会写入绑定。设置开关标题关联真实 switch，点击标题可以切换；通用设置组按容器宽度折行，不依赖整个窗口尺寸。`Disclosure` 统一局部展开语义并保留折叠表单状态。设置分区由 App 导航层持有，滚动位置继续由 `PageSessionProvider` 维护，不保活隐藏设置页面。

沿用原有宽度规则：普通表单上限 720px，用量分析上限 1040px，模型服务保留原来的全宽工作区。滚动恢复直接使用 SettingsPage 的 viewport ref，不插入 DOM 包装层，避免破坏原有直接子节点选择器。
