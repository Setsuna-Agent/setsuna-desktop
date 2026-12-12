# App 编排与 Runtime 状态

工作台的页面和导航由 [app](../../../apps/desktop/renderer/src/app/) 组织。请求、快照和事件由 [runtime client](../../../apps/desktop/renderer/src/services/runtime-client/) 接收。先按故障发生的时机定位。

| 现象 | 入口 |
| --- | --- |
| 工作台还没出现 | [应用入口](#应用入口) · [初始数据](#bootstrap) · [启动时序](../../architecture/runtime-flows.md#应用启动) |
| 切换对话后出现错误的项目、草稿或面板 | [导航](#usedesktopnavigationts) · [请求过期判断](#request-guards) |
| 归档、分叉、导出操作不对 | [对话菜单与导出](#对话菜单与导出) |
| 页面隐藏再打开后丢状态 | [布局](#layout) · [独立应用](#独立应用的生命周期) |
| 置顶、排序或搜索结果不对 | [侧栏分组与排序](#侧栏分组与排序) · [搜索](#搜索与文件定位) |
| 运行中丢增量，或已结束的任务再次出现 | [当前线程的状态](#useruntimethreadstatets) · [订阅与轮询](#sse-与-polling) |

## 应用入口

### `src/main.tsx`

[bootstrapRenderer](../../../apps/desktop/renderer/src/main.tsx) 等待 `desktop.whenReady()`，应用平台、语言与外观偏好，再激活 Renderer Feature。成功后才创建 React 根节点，注入文案、插件、事件、服务和快捷键等上下文。激活失败由 [启动故障页](../../../apps/desktop/renderer/src/app/RendererBootstrapFatalSurface.ts) 接管。窗口确认离开并触发 `unload` 时释放装配资源，避免在用户取消关闭时提前清理。

### `app/App.tsx`

[App](../../../apps/desktop/renderer/src/app/App.tsx) 在没有桌面 runtime 桥时只渲染空白背景。桌面环境先挂载错误边界、Toast 和数据目录检查。正常模式的 `AppContent` 才创建控制器。加载失败时可重试，成功后经 `appReadySlot` 进入 `AppReadyLayout`。

### `app/layout/DesktopDataRootGate.tsx`

在创建正常 runtime controller 前读取 `window.setsunaDesktop.dataRoot`：

- 正常模式渲染工作台。
- 迁移、恢复、legacy import、cleanup 渲染维护页面。

这个 gate 不能下移到 Settings；异常数据根时 runtime 可能根本不应启动。

## App controller

### `useDesktopAppController.ts`

顶层 facade，组合：

- `useRuntimeClientState`
- Desktop navigation
- Chat composer/session/actions
- Workspace panels、review、terminal、browser
- Panel resize
- Sidebar 与 overlays

它可以做跨 feature 编排，但复杂业务状态应留在各自 hook。返回值应按 surface 分组，避免形成没有边界的巨大 props bag。

### `useDesktopNavigation.ts`

管理 view、active project、active thread 和切换动作。切换线程时需要同步：

- Runtime current thread。
- Project selection。
- Chat draft/editor identity。
- Workspace panel state。
- Conversation debug visibility。

迟到请求必须通过 identity guard 丢弃。

侧栏项目标题只切换会话列表的展开/收起，不改变当前项目、会话或工作区；打开会话由会话条目触发，在项目中新建会话使用项目菜单入口。

### 对话菜单与导出

顶部对话菜单和侧栏右键菜单共用 `thread-menu/threadMenuItems.tsx`，以分隔线划分会话管理、分叉和打开操作；分叉与打开方式使用二级菜单。`AppChatToolbarTitle` 使用 `Dropdown`，`SidebarThreadMenu` 使用 `PointMenu`，两者沿用同一套共享菜单样式。`AppReadyLayout` 持有一份 `useThreadMenu` 状态，仅在菜单打开时读取目标会话的末条消息边界、工作区和可用应用，关闭或切换目标后忽略旧请求，跨两个入口共用分叉防重入状态。未创建的对话禁用依赖会话的操作，但仍可打开已选工作区。分叉复用 `forkThreadFromId` 和现有 runtime fork 链路；空会话、运行或压缩中的会话不可分叉，新工作树分叉还要求 Git 目录。打开方式使用目标会话的实际目录（含工作树与临时工作区），不借用当前会话的目录。运行中的会话不可归档。

新窗口初始化优先采用 main 指定的会话，再回退到该窗口槽位上次使用的会话或未发送的新对话；旧版本保存的会话 ID 仅作迁移回退。恢复新对话时校验项目仍存在，并恢复独立预填草稿 ID；不切换来源窗口的当前会话。工作台 ready 后才启用当前会话的草稿/面板恢复，后续 runtime 刷新保留同一个恢复 owner。置顶状态通过浏览器 storage 事件同步到其他桌面窗口。

会话管理菜单提供「彻底删除」，与归档一样在运行中禁用。共享 `useThreadMenu` 在菜单关闭后继续持有二次确认，只有确认后才调用删除，并防止重复提交。删除复用 runtime 的永久删除链路；当前会话删除后优先切换到同项目的其他会话，没有剩余会话时回到空白对话。异步删除完成不会覆盖用户期间发起的新导航。

两个菜单的「导出」子菜单支持 Markdown、HTML 和 PNG，默认导出整段对话。点击时按需加载 `features/chat/export/`，通过 `getThread(id, { fullHistory: true })` 一次读取完整持久快照，普通 UI 读取仍默认限制为最近 160 条消息。导出只保留可见提问和最终答复，排除执行过程、工具日志、生命周期摘要和供应商元数据。HTML 内置阅读样式，保留导出时的明暗主题，过滤原始 HTML 与危险链接；Mermaid 代码通过共享 `renderMermaidDiagram` 按需渲染成内嵌 SVG 图片，语法错误保留源码。OpenUI 保留带样式的静态组件与 SVG 图表，展开分页和面板内容，具体边界见 [Chat 的 OpenUI 展示块](chat.md#openui-展示块)。这些内容离线打开不依赖脚本或组件运行库；Markdown 保留 Mermaid 和 OpenUI 源码。附件保留已有链接或文件名，不打包受管资产。菜单与消息分享共用 `useConversationExportPreview` 和按需加载的预览弹窗：先准备真实文件，再提供另存为、复制、打开文件与定位目录。菜单关闭或切换后继续使用已捕获的目标，对同一会话防止重复生成；主动关闭预览后忽略迟到结果。运行中可导出当前快照，无需等待 turn 完成，生成与写入不进入启动链路。

侧栏菜单打开时，`SidebarMenuOpenContext` 暂停整个侧栏的走马灯与悬浮预览，侧栏背景不再接受鼠标命中。会话菜单使用 `PointMenu` 的 modal 模式隔离背景交互；点击菜单外或按 Esc 关闭后恢复，二级菜单继续由共享菜单管理。

### 工作位置与导航历史

新对话的 [ChatStarterWorkspace](../../../apps/desktop/renderer/src/features/chat/conversation/ChatStarterWorkspace.tsx) 提供项目搜索、创建和切换入口。`selectNewThreadProject` 沿用未保存文件确认，只更换这条草稿的工作区。`useChatComposerSession.claimForProject` 保留输入内容与附件。Review 的 `ConversationGitControls` 负责查询、切换和创建 Git 分支，项目变化或控件卸载后忽略旧请求。

「工作位置」区分本地、新建工作树和已有检出。已有工作树以 ID 选中，显示分支名或游离 HEAD 的七位提交前缀。同名项附加足以区分它们的目录后缀，悬停可核对路径。[工作树规则](../../features/desktop-workbench.md#工作树)

`Alt+↑` / `Alt+↓` 在侧栏展开或悬浮预览时，按侧栏顺序切换当前已显示的会话，跳过折叠分组和“展开显示”后隐藏的会话，到首尾停止。未选中可见会话时，`Alt+↓` 打开第一项。`SidebarThreadRow` 通过 `data-sidebar-thread-id` 标记导航目标，`useSidebarThreadNavigation` 在按键时读取已挂载行，避免复制侧栏的排序、置顶、折叠和分页状态。切换沿用 `selectThread` 的未保存文件确认，并阻止并发切换叠加弹窗。快捷键通过统一注册表配置，可在设置中修改；沿用弹窗、输入法组合输入和终端的快捷键保护规则。

保留这两个 Alt 快捷键时，按住 Alt 会在当前会话右侧显示上下箭头；松开、窗口失焦或页面隐藏后清除。`useSidebarNavigationHint` 在侧栏统一监听按键，行组件只渲染提示，不各自注册全局监听。

顶栏前进、后退按钮在所有主页面常驻，`useAppNavigationHistory` 记录已提交的页面、会话、项目新对话槽位和设置位置。设置位置的分区与 Feature 子页路径由 `AppReadyLayout` 单点持有，设置侧栏、页内管理入口、跨分区入口和历史恢复共用这一状态；从浏览器设置进入代理服务器或导入数据后，后退先回到浏览器设置，前进可恢复对应子页。后退返回上一个访问位置，前进恢复刚离开的位置；主动打开其他位置会替换前进分支。按钮与键盘快捷键共用动作，导航仍经过未保存文件确认和异步请求守卫；取消或加载失败不推进历史游标。

### 其他 controller

手动截图从[应用快捷键](../../../apps/desktop/renderer/src/app/controller/chatScreenshotShortcuts.ts)交给活动输入框。转发自内置浏览器的按键没有页面内的目标元素，会交给活动工作区的草稿。[截图的归属与取消](../screenshots.md#代码与进程边界)

- `useDesktopSidebarAutoCollapse.ts`：窗口/布局条件下的 sidebar 自动收起。
- `useGlobalEscapeMenus.ts`：全局 Esc 收敛浮层。

Updater 不进入 App controller。Renderer composition 注入宿主 capability，Feature setup 持有状态服务并注册顶栏与设置 Slot contribution；状态、操作与视图实现在 `packages/features/updater/src/renderer/`。

## Layout

| 文件 | 职责 |
| --- | --- |
| `AppReadyLayout.tsx` | Ready 工作台总装 |
| `ShellFrame.tsx` | macOS / Windows 共用的桌面外壳与顶部标题栏，仅系统窗口按钮保留平台差异 |
| `AppRouteSurface.tsx` | 主路由插槽与打开过的独立应用页面生命周期 |
| `AppRouteContent.tsx` | Chat、设置、能力和自动任务等普通 view 选择 |
| `AppChatSurface.tsx` | Chat surface 组合 |
| `AppSidebarSurface.tsx` | 仅在聊天页组合项目、置顶和会话列表；插件页由能力模块持有侧栏，PR 与独立插件页面不挂载聊天侧栏 |
| `AppNavigation.tsx` | 左上角对话与设计切换、左栏底部的常用应用与主题切换、更多菜单 |
| `AboutDialog.tsx` | 全局图标栏“更多操作”中的应用信息弹窗；复用正式图标，从根 package.json 读取版本、作者与许可证，外部链接经 preload 打开 |
| `AppWorkspaceToolbar.tsx` | Workspace toolbar |
| `AppChatToolbarTitle.tsx` | 项目内外的对话标题及重命名、归档菜单 |
| `AppTopbarActions.tsx` | Chat 顶部右侧动作 |
| `AppOverlays.tsx` | Dialog、toast、全局 overlay |
| `RuntimeErrorNotice.tsx` | 可恢复 runtime 错误接入共享 Toast，切换会话时清理，并避免与转录重复提示 |
| `RenameThreadDialog.tsx` | 线程重命名交互 |

Layout 只组合已经定义清楚的状态和 callback，不在 render 中发起 runtime 请求。

### 窗口状态

`useDesktopWindowState` 异步读取并订阅当前窗口的原生最大化、全屏状态。`ShellFrame` 投影全屏标记，macOS 标题栏随真实全屏状态收拢原生窗口按钮的占位；退出全屏时恢复，导航按钮与折叠标题栏的整体宽度一起更新。相关几何 token 在根元素上计算，图片预览等 portal 也沿用同一占位。

### 独立应用的生命周期

`AppRouteSurface` 在首次打开应用时挂载页面。`PluginRouteAdapter` 与 `usePluginPageSessions` 保留已访问页面及各自最后可见的上下文。切到聊天或另一应用时，旧页面的 DOM 隐藏，保留草稿、路由和浏览器实例。后台页面不继承新聊天的上下文，网页应用通过 `visible` 停用前台浏览器控制。全局数据只绑定全局作用域，再次进入时更新动作上下文不会清空草稿。

右键「刷新」仅影响所选应用。React、HTML 与声明式页面重新初始化，网站型应用调用 Browser 的普通刷新并保留当前 URL。页面被移除或失去信任时立即卸载，取消未完成的加载与桥接请求，释放文档、权限和本机标签页登记。页面只在当前窗口保留，不进入启动等待和持久化恢复。

### 侧栏分组与排序

`AppReadyLayout` 通过 [usePinnedThreads](../../../apps/desktop/renderer/src/app/sidebar/usePinnedThreads.ts) 和 [usePinnedProjects](../../../apps/desktop/renderer/src/app/sidebar/usePinnedProjects.ts) 向顶部菜单与 `AppSidebarSurface` 提供共享置顶状态。两者复用 [useStoredSidebarIds](../../../apps/desktop/renderer/src/app/sidebar/useStoredSidebarIds.ts) 保存 `setsuna-pinned-threads-v1`、`setsuna-pinned-projects-v1` 两项本机偏好，并同步其他窗口。

- 会话行的图钉和项目菜单的置顶操作将条目移入项目分组上方的 `PinnedSection`。置顶项目包含子对话，保留自定义图标、折叠和项目菜单。
- 项目与单独对话的置顶状态相互独立。单独置顶的对话不在项目内重复显示，取消后回到原列表。原始 `projectId`、项目会话总数和导航、归档使用的完整分组保持不变。
- 已归档、删除或不在当前快照中的条目不会出现在置顶列表。加载期间保留已存 ID，保存失败维持原状态并显示 Toast。

项目整组、项目内会话、全局会话和置顶条目均支持原生拖动排序，仅在所属分组内调整。置顶项目和单独置顶的对话共享 `pinned` 排序，使用 `project:<id>`、`thread:<id>` 区分身份，可以互相拖动换位，项目连同子对话整体移动；首次混合排序前保留已有 `threads:pinned` 顺序。`SidebarOrderProvider` 统一读取本机偏好 `setsuna-sidebar-order-v1`，按分组保存 ID 顺序并通过 storage 事件同步其他窗口；新条目保持默认顺序排在已排序条目前，暂时不可见的 ID 保留，分页在排序后执行。`useSidebarReorder` 复用共享拖动快照与让位动画，嵌套列表只测量自己的直接子项，松手才提交；取消、外部分组落点或拖动期间的顺序变更不会写入，保存失败保留原序并使用 Toast。对话拖动同时携带原有引用 payload，拖到输入框仍插入引用，不改变项目归属、置顶状态或当前导航。

全局导航命令见[默认快捷键](../../guide/shortcuts.md#导航和搜索)。命令面板和侧栏悬停提示读取当前绑定。返回主页保留当前对话，切换明暗主题复用图标按钮的逻辑和动画起点。

对话、设计、Pull Request、自动化、能力管理和设置入口由 `AppNavigationIcon` 统一使用线框图标。快捷栏用对比度更高的前景色标出当前页，插件应用继续使用自己的头像。

底栏头像菜单用分隔线区分导航、内置应用和系统，明暗主题在系统组单独显示，也可固定到底栏。菜单行右侧默认显示当前平台已绑定的快捷键，悬停时隐藏当前行的提示。对话入口固定在底栏首位，PR、插件和自动化默认固定，可通过菜单行的图钉取消或恢复固定。新版固定列表首次保存前沿用旧偏好，并补入旧底栏常驻的三个导航入口。保存后从 `setsuna-pinned-navigation-entries-v2` 恢复用户选择，拖动顺序仍使用 `navigation-shortcuts` 分组。

置顶分组标题与项目分组一样支持折叠。置顶会话复用普通会话行的悬停、键盘聚焦和选中效果；图钉只在悬停或键盘聚焦时显示，以实心表示已置顶，不因置顶而常亮或高亮整行。

聊天侧栏默认按项目分组。标题行的排序菜单可以切换到“按最近工作时间”，将项目内和无项目对话合并到一个“对话”列表。置顶对话排在最前面，置顶和普通对话各自按 `updatedAt` 倒序排列。向下滚动接近列表底部时自动显示下一批 20 个对话。排序方式保存在本机，并同步到其他窗口。时间视图的“新建对话”和新对话快捷键默认选中最近有对话活动的项目。如果项目都没有对话记录，则优先选当前项目，其次选最近更新的可用项目。

`packages/features/runtime-activity/src/renderer/` 同时实现全局运行中心和当前对话的后台服务列表。全局入口位于图标栏底部的“更多操作”菜单且不显示计数角标；两个视图都每两秒通过 typed Feature operation 拉取各自的投影。Feature 自己拥有 DTO、聚合/按对话查询、终止操作、轮询、乐观移除、文案和样式；Core 继续拥有 turn、approval、thread 与后台进程生命周期。宿主 `composition/RuntimeActivityFeatureBoundary.tsx` 只注入标准按钮、i18n、项目名称和线程导航，layout 只持有开关状态与入口位置。

## Sidebar

`app/sidebar/`：

- `AgentSidebar.tsx`：侧栏总装。
- `SidebarThreadList.tsx` / `SidebarThreadRow.tsx`：线程列表和操作。
- `SidebarThreadTitle.tsx`：溢出的长标题在整行 hover 时匀速循环滚动，副本间隔 100px；移开后恢复省略显示，仅悬停行测量宽度并监听尺寸变化，尊重减少动态效果偏好。
- `SidebarHoverCard.tsx`：统一侧栏预览的 350ms 悬停延迟、向右定位和导航时关闭行为，复用共享 Popover；点击或打开右键菜单会取消待显示的卡片，避免导航后残留。
- `SidebarThreadHoverCard.tsx`：展示完整标题、项目名与最近更新时间，只使用列表 summary 和父级项目名称，不额外加载消息。
- `SidebarProjectHoverCard.tsx`：展示项目名、侧栏对话数量和绑定目录，提供编辑项目入口；鼠标可移入卡片操作。
- [useThreadGroups.ts](../../../apps/desktop/renderer/src/app/sidebar/useThreadGroups.ts) 先筛出主对话，再区分无项目会话和各项目会话。侧栏列表排除已归档项。
- `SidebarSearchOverlay.tsx`：统一搜索入口，按全部、操作、对话、文件和文本分栏；操作目录复用 settings contribution 与内置应用名称，文件和文本可切换项目，文本支持多个文件后缀。文件侧栏工具栏的搜索按钮直接打开当前项目的文本分栏。
- [AppNavigation.tsx](../../../apps/desktop/renderer/src/app/layout/AppNavigation.tsx) 组合头像菜单与底栏快捷入口，[SidebarNavigationFooter.tsx](../../../apps/desktop/renderer/src/app/sidebar/SidebarNavigationFooter.tsx) 显示固定项。[SidebarFloatingMenu.tsx](../../../apps/desktop/renderer/src/app/sidebar/SidebarFloatingMenu.tsx) 用于项目菜单。

侧栏顶部命令、项目与设置入口共享 `sidebar.css` 的前导中心和文字起点变量。macOS 下前导中心使用页面缩放倒数锁定到原生关闭按钮的视觉圆心，避免 CSS zoom 改变后图标横向漂移。

聊天侧栏的命令、项目、会话和展开入口共用 14px / 20px 的基线。字体族、界面字号、字重与页面缩放都读取用户偏好。导航条目、会话标题和分组标题与 Markdown 正文使用相同字重，选中项加一档。列表行高为 30px、行间距为 1px。展开的项目内容末尾保留 8px 分组间隔，随折叠内容一起收起。项目名、会话标题和展开入口共用文字起点，分组标题与展开入口使用同一档次要文字色。

线程 summary 来自 runtime list API；当前 thread 的完整消息不应复制到 sidebar state。

### 搜索与文件定位

搜索面板挂载后才发起请求，输入防抖并按查询、分类、项目及后缀隔离迟到结果。对话搜索跨项目并包含归档及 Feature 主对话；子会话不进入列表。项目搜索对绑定目录限制并发，一个目录失败保留其他目录的结果，失败沿用 Toast。文件结果携带项目和目录身份，文本结果再携带行号；跨项目先完成导航及未保存确认，再由目标工作区打开文件，切目录保留匹配行。

文件名查询通过 `searchProjectEntries(..., { filesOnly: true })` 在结果限额前排除目录；正文通过 `searchProject(..., { fileExtensions })` 由 runtime 的 ripgrep / JavaScript 引擎在扫描和结果限额前筛选后缀。后缀按字面量处理，不允许用任意 glob 绕过工作区忽略规则。

## Runtime client

### `services/runtime-client/client.ts`

`createDesktopRuntimeClient()` 实现 contracts 的 `DesktopRuntimeClient`：

- 第一方 runtime 能力通过 `bridge.request()` 访问 REST。
- SSE 通过 `bridge.startSse()` 接收有序 `RuntimeEventBatch`。
- 对 path segment 使用 `encodeURIComponent`。
- 只暴露方法级 API。

新增通用 API 时同步[请求契约](../../../packages/contracts/src/http.ts)、运行时路由、[桌面客户端](../../../apps/desktop/renderer/src/services/runtime-client/client.ts)、状态 Hook 和对应测试。涉及 SWE 客户端时再核对 [App Server 协议](../../core/contracts/swe-app-server.md)。业务操作通过[所属 Feature 的客户端](../../architecture/runtime-boundary-matrix.md)调用。

### `runtimeThreadState.ts`

`applyCurrentThreadEventBatch` 统一处理当前线程的 batch、sequence gate 与 resync snapshot，内部复用 contracts 的 reducer。Activity 分类使用 contracts 的 `isRuntimeActivityEvent`；这里不另建事件分类表或不同投影。

### `useRuntimeClientState.ts`

Renderer 的薄 runtime facade，只持有：

- Bootstrap loading/error。
- Projects。
- Config 与 thread owner 的组合结果。
- Turn 完成后的窄 settlement 通知桥。

它组合 `useRuntimeConfigState.ts` 和 `useRuntimeThreadState.ts`，对上层提供稳定的宿主状态面。Feature 私有状态由 renderer contribution 自己持有，不再汇入该 facade。

### `useRuntimeThreadState.ts`

主对话 thread/SSE/active-turn 的唯一 owner，持有：

- Visible / archived thread summaries 与 current full thread。
- Current thread SSE subscription 和 last accepted sequence。
- Active turn、terminal turn IDs 与 polling recovery。
- Activity、context compaction、approval 和 thread mutation。

该 hook 通过 `RuntimeThreadClient` 只依赖必要的 Core thread/context/approval 方法；Review 使用独立 Feature service。一个 bridge batch 共用一次 thread + sequence 接受判定，驱动 SSE projection、activity、runtime error、turn transition 和跨域刷新。旧线程或不前进的事件不会产生任何副作用。REST snapshot 也必须同时匹配请求 owner 且不回退 sequence；流式视图提交可按动画帧合并，终态与删除立即收敛。

纯状态规则位于 `runtimeThreadState.ts`，覆盖 initial selection、SSE gate、snapshot adoption 和 active-turn inference。Turn settlement 通过窄 callback 通知 facade 刷新 capability；Usage Feature 根据 thread 终态刷新自己的持久化投影。

`thread.deleted` 通过同一 owner/sequence 判定后立即清空当前会话、摘要与运行状态，取消待提交的帧投影并失效化上下文请求。订阅释放后迟到的事件与快照不能恢复该会话；所有打开该会话的窗口独立消费删除事件。`onThreadDeleted` 通知 App controller 清理对应工作区面板、终端和文件状态。

`useThreadDeletionGuard` 向 main 提供当前会话的文件草稿和进行中的文件操作状态。检查与确认期间暂停窗口输入，不提前清空编辑器；取消或请求失败即可继续编辑、保存。删除成功后等 `thread.deleted` 投影切离旧会话再恢复输入，避免 HTTP 响应与事件之间产生新草稿；不另存草稿副本。

### `useRuntimeConfigState.ts`

Runtime config 的唯一 renderer state owner，持有共享配置文档并负责：

- Composer 模型选择。
- Runtime preferences。

该 hook 只依赖 Core `saveConfig`。Model Provider Feature 独立持有 provider CRUD、secret 安全投影与模型发现，并通过只读 projection 合入这份共享配置，使聊天和任务模型选择保持同步；它们不复制第二个 Core config owner。图片生成连接、secret 安全投影和连通性测试同样由 Image Generation renderer controller 与 typed Feature client 独立持有。

### Capability Feature state

Plugin catalog、extension 与 Hook 管理由 `packages/features/plugin-management/src/renderer/` 的外部 store service 持有；Skills catalog、extra roots、CRUD 与 MCP dependency 命令由 `packages/features/skills/src/renderer/` 持有；MCP server state 与命令由 `packages/features/mcp/src/renderer/` 持有。Plugin Management 的 Hook projection 使用 opaque management ID，不把 config key、source path 或 Plugin 绝对命令交给宿主 UI；Hook mutation 由 Feature service/runtime owner 串行并校验当前 hash。

宿主 composition 只在 Plugin mutation 或 turn settlement 后协调必要的跨域刷新，不把 Feature snapshot 合回 `useRuntimeClientState`。

### Usage renderer state

`packages/features/usage/src/renderer/` 持有 global query 与组件订阅期内存活的 thread controller。设置 contribution 按需读取全局统计；
turn settlement 只向 Feature 发送窄失效通知，使已打开的设置页和对应 thread controller 重读持久化记录。
会话概览同时用 thread token count 补齐运行中增量；最后一个订阅者卸载后 controller 会取消请求并释放，迟到查询由 request version gate 丢弃，状态不进入 `useRuntimeClientState`。

## Bootstrap

初始化分为：

### Core

- Config。
- 可见 threads。
- 包含 archived 的 threads。
- Projects。

Core 失败会进入 app error。Skills、MCP、Plugin 与其他纵向 Feature 在各自 renderer service 中加载，不进入 Core bootstrap result；Skills 在 Core ready 后由宿主触发首次 refresh，并在 turn 结算或 Plugin mutation 后按边界重读。

恢复选择时优先读取本地保存的 active thread ID；线程不存在或加载失败时回退到可用 project。

## SSE 与 polling

当前线程切换时：

1. 取消旧订阅。
2. 以 snapshot `lastSeq` 订阅新线程。
3. Event 到达后检查 thread ID 和 sequence。
4. 用 reducer 更新 full thread。
5. Activity event 进入有界列表。
6. 非运行期事件用短 debounce 刷新 thread summaries；终态事件强制做最后一次收敛。

运行中 turn 由每秒一次的 summaries polling 统一负责侧栏状态，不再为每条 SSE
事件重复请求列表；current thread snapshot 仍独立 polling，作为 SSE 边界的恢复保障。
Polling 不能覆盖已经看到终态的本地判断，因此 hook 记录 terminal turn IDs，避免延迟
snapshot 把完成 turn 恢复成 active。Snapshot、Feature projection、capability 等后台刷新失败时保留
最后一次有效状态并记录诊断，不提升为全局 turn 错误。

## Request guards

### `useIdentityRequestGuard`

适合 thread/project 切换会使结果失效的请求。请求完成时验证 identity 仍相同。

### `useLatestRequestGuard`

适合同一资源连续刷新，只接受最新一轮结果，例如 memory preview。Feature-owned service 可以使用等价的 request sequence，例如 Plugin Management 的 Hook projection。

不要用一个全局 boolean 处理所有请求；不同资源需要独立 guard。

## 状态写入原则

- Runtime 状态通过 client mutation + event/snapshot 收敛。
- Local-only UI 偏好写 `shared/preferences` 管理的 localStorage。
- Draft、menu、resize 等 ephemeral state 留在 feature hook。
- Main-owned 宿主状态（窗口、data root）通过 preload event/API；单一业务 owner 的 main 状态（如 updater）由对应 Feature bridge 和 renderer service 消费。
- 不用 React state 复制可以从 `currentThread` 纯计算的 timeline。

## 测试

线程切换后显示了旧结果，先查 [runtime client 测试](../../../apps/desktop/renderer/test/unit/services/runtime-client)中的迟到请求、SSE 去重和 polling 竞争。应用启动、导航或窗口关闭的问题查 [app 测试](../../../apps/desktop/renderer/test/unit/app)，重点确认局部失败能继续启动、页面离开后能解除订阅。[定向测试命令](../../development/testing.md#定向测试)
