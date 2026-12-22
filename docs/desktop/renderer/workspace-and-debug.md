# Workspace 与 Conversation Debug

源码：

- `apps/desktop/renderer/src/features/workspace/`
- `packages/features/review/src/renderer/`
- `packages/features/workspace-apps/src/renderer/`
- `apps/desktop/renderer/src/composition/review-feature-adapter.tsx`
- `apps/desktop/renderer/src/composition/review-feature-panel-adapter.ts`
- `packages/features/conversation-debug/`
- `apps/desktop/renderer/src/composition/conversation-debug-feature-panel.tsx`

Workspace host 管理右侧/底部工作区 surface 和项目文件；Review、Terminal、Browser、Workspace Apps、Conversation Debug 的 presentation 由各自 Feature package 拥有。Conversation Debug 的启用状态和 trace 查询也由其 Feature settings 与 typed operations 管理。

## Workspace 面板

### 根组件

- `WorkspacePanel.tsx`：右侧文件/overview/review 等主面板。
- `WorkspaceOverviewPanel.tsx`：初始汇总目录，保留工作区快捷入口并组合 Browser Feature 的历史、书签和固定网址。
- `BottomToolsPanel.tsx`：terminal/browser 等底部工具面板。
- `PanelChrome.tsx` / `DesktopPanelHeader.tsx`：共享 panel 外壳。
- `WorkspaceTopbar.tsx`：项目级工具栏。
- `WorkspaceResizeHandle.tsx`：面板 resize 交互。

非浮动右侧面板的宽度拖柄由 `SideWorkspacePanelSlot.tsx` 持有，位于 Feature 内容插槽之外。
终端等 Feature 替换默认内容时仍保留拖拽与方向键调宽能力；底部面板的高度拖柄仍由 `BottomToolsPanel` 持有。
对话、PR、插件和自动化都使用左侧栏和内容区组成的一级布局，四个入口常驻侧栏底部。左上角切换对话与设计，也可展开或收起侧栏。底栏右侧显示 GitHub 账号头像，头像不可用时显示 Setsuna 图标。「更多」菜单在头像按钮上方展开，左边缘与按钮左边缘对齐，提供创建内置应用、切换主题和系统工具。应用和系统工具可通过行尾的图钉固定到底栏。固定偏好跨窗口同步，侧栏展开后按保存的顺序排列。侧栏折叠时，设计和内置应用页在标题栏保留 home 返回入口。对话和自动化的右侧面板从内容区内部展开，默认与对话平分内容区宽度。工作区标签和操作位于面板正上方的顶栏。窄窗口仍保留对话和工作区并排。常规主区 520px、工作区 410px 的下限在空间不足时分别收缩至不超过可分配宽度的 40%，分隔条可以继续拖动。
左侧栏的最小展开宽度为 252px，可并排容纳 5 个底栏入口和右侧头像。固定更多入口且空间不足时，底栏显示左右滚动箭头。左栏和右侧工作区用浅色细线标记与内容区的边界。macOS 左栏从顶部导航到列表区共用同一条边线。
侧栏收起时，在标题栏的侧栏按钮上短暂停留，列表和底栏会浮在内容区上方。切换对话、移开鼠标或按 Esc 可收起预览，点击标题栏按钮可固定展开。预览动画跟随系统的减少动态效果设置。
点击最大化后，右侧工作区占满左侧栏以外的内容区。此时仍可独立开关左侧栏，再次点击最大化按钮即可恢复原来的并排布局。用户偏好尺寸与受窗口限制的实际宽度分开保存，窗口缩小不覆盖偏好，扩大后恢复；窗口和密度变化通过工作台 ResizeObserver 重新计算实际宽度。手动调宽后不再自动恢复等分。
折叠或展开左侧栏时，未手动调宽的内容区继续等分，已有自定义宽度按内容区可用空间收紧。`useDesktopWorkbenchLayout` 统一协调侧栏偏好和面板尺寸。对话、PR、插件和自动化共用手动折叠或展开状态。在对话和自动化页面，聊天区达到最小宽度后，继续向左拖动右侧分隔条会自动收起左侧栏。向右拖回到三栏都能放下时，自动收起的左栏会重新展开。用方向键调整分隔条时也遵循这条规则。

工作区最大化后，右下角的气泡可展开当前对话。新对话小窗默认显示单行输入，换行或添加附件后随内容增高。点击标题右侧的项目名称可展开项目、工作位置和分支选项。发出第一条消息后，小窗展开消息列表。拖动气泡或标题栏，松手会吸附到最近的工作区边缘。拖动四边或四角可调整小窗大小。气泡和标题栏在对话运行时显示加载指示。收起、重新展开或恢复并排布局时，主对话保留草稿和正在发送的消息。对话查找和聚焦输入框的快捷键也可直接展开小窗。

Panel 选择和 session 生命周期在 hooks，不应由各 tab 各自维护一份打开状态。

### 标签打开、恢复与快捷键

对话关联的 PR 通过 `pull-request` workspace 插槽展示，由 Pull Requests Feature 复用现有详情组件。宿主按目标对话打开右侧标签，仓库与编号作为稳定身份，支持同一对话的多个 PR 并存和恢复；状态跟踪与关联来源见 [Pull Request 工作台](../../features/pull-requests.md#对话中的-pr)。

`useDesktopWorkspacePanelSession` 使用与聊天草稿相同的窗口/会话恢复键，`workspaceSessionRecovery.ts` 只保存文件路径和目录 ID、网页 URL、PR 仓库与编号、终端目录选择、标签顺序、选中项及侧栏/底部槽位的展开状态。`useWorkspaceRecoveryKey` 等待 shell 绘制后再读取当前会话，退出会取消等待；期间用户已打开或关闭的标签优先于保存状态。其他会话第一次访问时才恢复，所以未访问的网页不会创建 webview。已访问的后台网页继续沿用原有挂载生命周期。终端在对应标签被选中后通过原桥接新建工作区目录下的 shell，不保存 PID、输出或重放命令。提交消息编辑等临时操作不恢复；文件读取继续经过现有 runtime 路径校验。首版不恢复手动尺寸、网页导航栈、表单和滚动位置。

目录就绪后，当前会话的标签在交给预览和终端生命周期前校验目录绑定；窗口恢复键延迟启用、会话切换或目录移除均使用同一校验。已有文件标签的预览加载只恢复文档，不改变侧栏或底部面板的展开状态；用户主动打开文件时才展开目标面板。

右侧标签栏的「+」直接打开汇总目录作为导航标签，复用已存在的导航页；与其他页面共存时保留标签栏，方便切回。底部标签栏的「+」只新建终端，不再显示面板类型菜单。主目录是 Git 仓库或项目包含多个目录时，汇总目录保留「变更」入口；多目录项目可在变更面板内选择附加仓库，不受主目录 Git 状态限制。

`Cmd/Ctrl+W` 关闭焦点所在区域的当前标签页，终端输入区同样生效；焦点在工作区外时沿用右侧当前标签页。`Cmd/Ctrl+Shift+T` 与该区域的「+」行为一致，右侧打开导航页，底部新建终端。两者沿用统一快捷键设置和 tooltip；文件关闭继续经过未保存修改确认，终端关闭继续释放所属 session。

汇总目录顶部常显 Browser Feature 的地址／搜索框，网址直接访问与搜索结果均沿用工作区的浏览器打开回调。下方以紧凑卡片组织快捷入口、固定网址、收藏夹和最近访问，快捷键留在悬浮提示中。页面使用主题画布背景，不再提供时钟、日期、顶部显隐开关或自定义背景；不读取旧的顶部显隐和背景偏好，也不再初始化背景图片存储或时钟计时器。

### 多目录项目

项目编辑器支持添加、移除和指定主要源文件夹。宽弹窗左侧放项目名称和源文件夹，右侧直接展示新对话默认配置；默认技能使用可搜索的多选下拉，收起后显示第一个已选技能和其余数量 `+N`。空间不足时自动改为单栏。多目录时，文件、审查、变更和终端使用共享 `WorkspaceRootPicker`；每个面板分别记录 `rootId`，对话的 Git 控件仍使用主目录。`WorkspaceReviewScope` 为子目录注入对应的审查状态与 Git 操作上下文，审查偏好按目录隔离。

打开项目编辑器或窗口重新获得焦点时，按需检查已绑定的源文件夹。不可用的文件夹在对应行显示警告图标，提示中给出完整路径。绑定保留，可继续编辑项目的其他字段或移除绑定。

项目名称左侧的图标可打开精选图标与配色选择器，也可恢复默认文件夹图标。图案默认继承所在控件的文字颜色，可单独选用与应用头像共用的红、橙、黄、绿、蓝、紫、粉色板。旧色值在渲染时映射至现有色板。选择保存在表单草稿，保存后通过 `WorkspaceProject.icon` 写入项目清单，并同步用于侧栏、悬浮卡片和聊天标题。取消会丢弃表单草稿。

各目录的审查控制器并列挂载，通过独立 registry 向面板提供状态；目录增删、排序及项目切换不改变缓存面板的组件层级。文件重命名、移动和删除绑定发起操作时的目录，在同项目内切换目录后仍更新原目录的草稿、预览缓存和标签。

“最新变更”使用记录中的实际目标路径分组，再投影为所选目录的相对路径；目录排序不会合并不同目录的同名文件或改变定位目标。终端初始化时记录实际选中的目录，后台退出回调更新其所属聊天的缓存布局，并选中仍存活的目录会话。

文件接口使用 `WorkspaceProjectTarget` 同时传递项目与目录 ID；文件标签、草稿、保存、目录监听和异步响应都包含目录身份。同名文件互不覆盖，切换目录保留未保存草稿，关闭及离开项目仍执行既有确认。`@` 展示绑定目录，支持以目录名加 `/` 筛选；多目录引用使用实际路径序列化，含空格路径使用引号。搜索按需限流，一个不可用目录不会隐藏其他目录的结果。

### 新对话默认配置

「新对话默认配置」有两种来源。自行配置可指定模型、思考强度与技能，使用全局模型时也能选择它支持的思考强度。跟随其他项目时，只保存 `sourceProjectId`，新建对话时解析最新的来源链。表单和存储层都会拒绝自引用或循环。来源缺失、归档或已删除时使用全局设置。

- **模型与思考强度**。新对话优先使用项目指定的模型。项目未指定模型、模型已删除或服务已禁用时，沿用上次在对话里手动选择的全局模型。手动切换立即生效，无需先发送消息。打开历史对话或载入项目默认模型不会改变这项选择。模型条目上的 `enabled` 表示该服务选中的模型。载入项目默认值会按模型能力调整思考强度，保留全局偏好。
- **侧边对话**。新建时继承主对话的模型绑定。首条消息沿用这份绑定，除非用户在侧边输入框里另选了模型。之后两个对话各自保留自己的模型。
- **技能**。runtime 在新建时把默认技能 ID 写入 `thread.created` 和会话快照，每轮与用户显式引用的技能合并去重，跳过缺失或禁用项。后续更改只影响新对话。草稿、已有对话、fork 和自动化任务沿用各自已保存的绑定或输入。
- **存储**。设置保存在 `WorkspaceProject.conversationDefaults`。更新项目时省略字段会保留配置，传 `null` 则清除。凭据和权限策略由各自的设置管理。

### 终端标签与底栏

底栏右上角的向下箭头只隐藏底栏。显隐状态按对话保存在 panel layout 中，与标签及终端 session 生命周期分开；顶部入口和快捷键重新展开时恢复原来的选中标签，空底栏才创建终端。单个标签上的关闭按钮仍移除该标签并释放对应资源。

聊天环境卡片的操作菜单与自定义图标入口组合 Terminal Feature 的项目快捷脚本，新对话页面同样可用。`runTerminalAction` 使用当前对话的主工作目录，尚未创建对话时使用所选项目目录，为每次显式运行新建底部终端标签；命令只随这一次打开请求传递，不进入 panel layout 或会话恢复数据。配置和原生执行规则见 [Terminal](../../features/desktop-workbench.md#terminal)。

终端 session 按标签、项目和源目录保存，切换目录复用已启动的 shell。未选择项目的新对话使用主目录终端；项目目录处于加载、缺失或错误状态时不会回退到主目录。移除源目录时关闭对应 session，并取消尚未完成的创建请求；迟到的创建结果也会立即关闭。Shell 退出时，`useTerminalPanelExit` 只释放该 session；同一标签仍有其他目录的 shell 时保留标签，否则移除标签，关闭最后一个标签时收起所在面板。监听跟随 session 生命周期，底栏隐藏、标签未选中或切到其他对话时仍生效，不依赖终端内容是否挂载。

## Workspace hooks

Ctrl+F（macOS 为 ⌘F）按最近点击或聚焦的区域搜索内容。文件、变更和审查通过 `WorkspaceContentFind` 复用 `shared/find/` 的搜索栏，右侧与底部面板各自维护查询、结果和高亮；关闭一处搜索不会清除另一处。切换文件标签会释放原搜索状态，目录树的文件名筛选仍沿用自己的入口。

代码搜索读取当前已加载的文件或展开的差异数据，包含虚拟滚动尚未渲染的行；通过 Pierre 的行定位进入视口后再解析 Shadow DOM 高亮。分栏差异中的上下文按一项结果计数，同时高亮两侧。Markdown 等预览搜索当前渲染的正文；截断文件和差异仅搜索已加载的内容。索引与观察器按搜索交互启用，不新增启动扫描或文件读取。

| Hook/helper | 职责 |
| --- | --- |
| `useDesktopWorkspacePanels.ts` | Side/bottom panel 选择与跨 feature 动作 |
| `useDesktopWorkspacePanelSession.ts` | Panel 对当前 thread/project 的 session |
| `useDesktopPanelResize.ts` | Sidebar/workspace/bottom 尺寸与边界 |
| `useProjectWorkspace.ts` | 项目目录、搜索、文件读取 |
| `useWorkspaceFilePanelLifecycle.ts` | 文件标签切换、关闭确认和当前文档订阅 |
| `useWorkspaceEntriesSync.ts` | 目录与文档共用的变动通知合并及订阅清理 |
| `useThreadWorkspace.ts` | Thread 与 project/workspace 关系 |
| `usePanelTabCloseTransition.ts` | Tab 关闭动画/状态收敛 |
| `startThreadReview.ts` | 从 UI 目标创建 review turn |
| `useDesktopImageAction.ts` | 生成图片复制/reveal 等 main 动作 |

异步文件/search/review 请求必须绑定 project/thread identity。

## 文件树、搜索与预览

Runtime client 提供：

- Project list。
- Directory entries。
- File-name search。
- Content search。
- File read。
- Workspace status。

Renderer：

- 只展示 runtime 已做边界检查的结果。
- 对目录数量、搜索结果和文件预览保持 UI 上限。
- 使用 `model.ts` 等纯 helper 规范化展示。
- 不直接读取本地路径。

Workspace file context menu 的“打开、复制路径、Reveal、预览”走 preload/main；runtime 的文件读取与 Agent 工具走 runtime workspace store，两条链路都要独立校验 workspace。

### 文件树和预览器

文件详情与「打开文件」标签共用工作区层的 `useWorkspaceFileTree`：目录加载结果、展开状态、筛选、宽度、显隐和滚动位置不随标签重建。切换工作区时重置目录，并丢弃旧工作区或旧筛选条件下的异步响应。

文件页与变更页的路径头部共用 `renderer-ui` 的 `FilePathBreadcrumb`：目录分段可展开文件列表，文件名展开所在目录，选择文件沿用原有打开流程。文件页的目录读取仅在弹层打开或展开子目录时触发，由 `useWorkspaceBreadcrumbDirectory` 独立持有，不修改侧栏筛选或展开状态；关闭弹层或切换工作区后丢弃迟到响应。

文件面板、审查导航和 PR Diff 共用 `renderer-ui` 的 `FileTreeSurface` / `FileTreeRow`，样式参考 [beUI File Tree](https://beui.dev/components/motion/file-tree)。树行尺寸、展开箭头和动效由共享层管理，各自的选择、目录加载和文件操作保持在原 owner。目录行默认省略文件夹图标及其占位，只显示展开箭头；文件行保留文件类型图标。文件面板、审查导航及其路径菜单用 `FileTreeChildren` 绘制连续引导线，只有鼠标位于展开目录或其子项时才显示该目录的线。

工作区目录侧栏以固定内容宽度随外层 grid 轨道整体展开，搜索框和文件树共用一段动画；拖拽调宽和减少动态效果时跳过过渡。`FileTreeSurface.layoutDependency` 只跟随目录内容、展开路径和筛选变化，避免侧栏显隐触发树行的第二次位移动画；根目录快照不单独播放入场动画，展开子目录仍保留树行动效。

文件目录通过 `desktop.watchWorkspaceEntries` 订阅 Main 的目录变更；`entry-watcher.ts` 在 macOS 上非递归监听根目录及已加载的目录，筛选时包含结果的祖先目录，不依赖 Git。Windows 使用单个原生递归根目录句柄，避免子目录句柄阻止父目录重命名；事件只接受已订阅目录、直接子项及祖先变化，忽略未展开子树。每次通知前会校验订阅路径；macOS 同时检查目录 inode，为后来创建或重建的目录补建监听。工具、终端或外部编辑器的写入会触发后台重新读取，监听就绪及窗口重新聚焦时也会校正缓存。`useWorkspaceEntriesSync` 合并读取期间的重复通知，操作对话框提交期间暂停同步。目录快照按父子顺序替换，清理已删除/重命名的旧节点及后代，保留现存目录的展开状态、宽度和滚动位置；刷新失败保留最后可用的目录，不清空文件树或覆盖编辑草稿。切换工作区、窗口导航或 renderer 退出会释放旧监听。

可编辑的文本文件打开后自动进入编辑状态；预览内容被截断时，`useWorkspaceFileDraft` 先读取完整内容。文件源码默认按面板宽度自动换行。只读和编辑视图共用工具栏的换行开关，关闭后可横向滚动。文件面板按项目记住选择，切换时保留原始行号、选区和撤销记录。`Ctrl+S` / `⌘S` 保存当前草稿，保存后继续编辑，保存期间新增的输入仍保留为未保存内容。对应侧栏或底栏标签在关闭按钮旁显示未保存小点；保存失败保留草稿与错误提示。Runtime 与文件工具、撤销和重做共用目标路径的写入队列，取得队列后再次校验草稿对应的 revision，避免覆盖排队期间写入的新内容。文件页不再提供进入编辑、取消或保存按钮。

Runtime 的 `workspace-file-preview-reader.ts` 先通过文件句柄读取最多 64 KiB 文件头判断格式，不支持的二进制和超限图片直接返回，不读取正文或计算全文件哈希。Office 的完整字节留到预览组件按需读取；图片最多读取 8 MiB，文本最多读取编辑预算 8 MiB，超过预算的文本只返回请求范围内的前缀。可编辑文本仍使用完整内容哈希保证保存冲突检查；未完整读取的预览使用文件元数据版本供外部修改刷新。

图片预览和文件树中图片文件的右键菜单支持“复制图片”，经已有 preload 图片接口写入系统剪贴板。预览固定使用右键时的内容；文件树按扩展名显示入口，在点击复制时通过 runtime client 读取右键时绑定的项目、目录和路径，并确认内容为可预览图片，不切换当前文件。PNG/JPEG 直接复制，其他预览格式仅在点击复制时转为保留原尺寸与透明度的 PNG；读取或解码失败沿用图片操作错误反馈，不写入剪贴板。

文件、变更和审查的文本内容区通过 `data-text-context-menu` 声明文本操作，即使没有选区，也在原文件菜单中保留剪切、复制、粘贴。共用的 `TextEditingPointMenu` 统一决定可用状态：没有选区时禁用剪切和复制，只读区域禁用剪切和粘贴，可编辑区域的粘贴作用于原光标；文件打开、路径复制、定位和加入对话等操作始终保留。文件菜单与全局 `AppTextContextMenu` 共用选区恢复逻辑，在菜单关闭后执行原生复制或编辑命令，空选区的只读菜单和文件操作不会抢回其他输入框、新对话或弹窗的焦点。Pierre 编辑器的选区位于 Shadow DOM 内，通过 `getComposedRanges` 读取真实端点，避免普通文档选区被重映射到宿主后误禁用复制、剪切或丢失粘贴替换范围。变更和审查共用的 Review diff 通过宿主注入的 `captureTextContextMenuTarget` 捕获文本目标并传给文件菜单，同时保留右键命中的文件路径和行号；选区恢复契约由 `renderer-contracts/workspace` 共享。文件树仍按右键命中的条目操作，已处理事件的链接等专用菜单不会被文件菜单覆盖。

Markdown 文件在路径栏的目录按钮旁提供“查看源码 / 查看预览”。默认打开预览；预览使用当前编辑草稿，切换时保留编辑器实例、尺寸和撤销记录。带行号的定位请求自动回到源码。`WorkspaceMarkdownPreview` 复用 Markdown 排版和代码块，支持 GFM、标题锚点和经过清理的 HTML；相对链接按当前文档目录解析，本地图片经 runtime client 的工作区文件读取接口加载。脚本、事件属性及越界路径不会进入预览。

`documents/` 持有 DOCX、PPTX、XLSX、CSV 和 PDF 预览。CSV 默认展示表格，并沿用源码切换与文本草稿；其他格式只读。`DocumentPreview` 首次挂载才加载预览组件，组件再按格式动态导入 `@silurus/ooxml`，以本地 Worker/WASM 解析；PDF 使用本地 Blob 和 Electron 内置阅读器，不加载 Office 引擎。关闭或切换时销毁实例并释放 Blob URL；这些操作不参与 runtime ready、窗口就绪或首屏初始化，也不加载远程字体。原始字节通过 preload 的 `desktop.readWorkspaceDocument` 读取，Main 校验工作区边界、文件类型和 32 MiB 上限，renderer 不直接读取文件系统。

Office 画布所在 surface 抵消全局 CSS `zoom`，使画布像素密度和指针坐标一致。表格通过引擎的 `cellScale` / `setScale` 跟随界面比例，DOCX / PPTX 沿用容器尺寸变化后的重新适配；切换比例不重新读取文件或重建解析器，表格比例监听随 viewer 销毁。

DOCX 连续分节的浮点边界误判通过固定版本的依赖补丁修正，说明见 [`patches/README.md`](../../../patches/README.md)。渐进排版在首屏之后报错时也会立即销毁解析器，避免只展示错误而留下 Worker。

`media/` 持有按需加载的 MP4 预览，复用 Chromium 原生播放控件。Runtime 只识别文件头，renderer 通过 `desktop.createWorkspaceFilePreview` 获取受工作区边界约束的临时 URL，由 Main 的文件服务按 HTTP Range 流式读取，完整视频不经过 IPC 或 Base64。切换文件或关闭预览会停止播放器、取消旧请求并调用 `releaseWorkspaceFilePreview` 撤销 URL；Main 在请求断开时关闭文件流。编码支持取决于 Electron 内置解码器，不引入转码器或启动预热。

产物卡片提供“在文件中显示”，通过当前项目的文件打开链路选中文件，再由 `useWorkspaceFileTree` 清除筛选、展开父目录并滚动到对应行。定位请求绑定工作区身份；取消打开、读取失败或切换项目时不会应用旧定位。Markdown 产物不提供内置浏览器入口，保留文件定位和系统默认应用打开。

`patches/@pierre__diffs@1.3.3.patch` 修正 Pierre 纯文本编辑时的缓存更新：编辑会话内复用实时行缓存，不能在重绘时用初始 `file.contents` 覆盖它，否则无扩展名文件或 `.txt` 会丢失刚输入的内容，换行后还会触发 `Line doesnt exist`。补丁通过 pnpm 的 `patchedDependencies` 安装；升级 Pierre 时需验证连续输入、换行、重绘和保存后的焦点与撤销记录，再判断是否移除。

HTML/HTM 沿用文件工具栏的预览/源码切换，默认预览；编辑草稿只覆盖预览入口，不写入磁盘。共享 `HtmlFilePreview` 在 `sandbox="allow-scripts"` 的 iframe 中展示原生桥注册的临时 URL，不开放同源身份、宿主权限或顶层导航。相对样式、脚本、图片和字体在该 URL 的工作区范围内解析；Main 检查真实路径及符号链接，HTML 响应也附带 sandbox CSP。切换文件、版本或关闭时撤销注册，迟到的注册结果直接释放。

### 编辑、外部修改与文件操作

`useWorkspaceFilePanelLifecycle` 按当前文件标签的路径同步共享文档，覆盖点击、关闭后的回退和会话恢复。文件树和标签切换按项目、根目录和路径保留未保存内容及原始版本。标签提示、关闭按钮的可访问名称与单文件确认使用同一路径，根目录同名时显示完整根路径。关闭按钮、快捷键与关闭整个槽位共用未保存确认。批量关闭只确认一次，取消时保留全部标签和草稿。标签切换会使旧读取失效，文件页在路径匹配前不会展示上一份内容，因此连续关闭也不会让延迟响应重新打开已关闭的文件。

打开的文件单独监听其父目录，即使目录树折叠也能接收外部修改。无本地改动时，后台刷新同时更新预览、编辑内容和保存 revision；revision 未变化时保持编辑状态。`useWorkspaceEditorDocument` 只为外部内容替换递增 CodeView item version，普通输入和保存回传继续复用当前编辑文档，保留光标与撤销记录。原生输入可能先于 React 提交；尚未回传的编辑内容按顺序保留并在收到回传后释放，避免把快速输入时较早的草稿误判为外部替换，清空选区。存在未保存修改或正在保存时暂停同步，恢复后重新校正磁盘内容；已经发出的读取也不能覆盖期间新增的本地编辑。文件临时不可读时保留最后可用内容，等待下一次通知或窗口聚焦重试。

Main 按 `subscriptionId` 独立管理文件树和编辑器的监听。替换或取消订阅只释放对应消费者；窗口导航、renderer 退出则释放全部监听，并清理异步初始化期间失效的订阅。

文件树右键菜单支持新建、重命名和删除文件及文件夹；空白处在工作区根目录新建，文件夹上在其内部新建，文件上在同级目录新建。`WorkspaceEntryDialog` 复用共享对话框与名称校验，失败保留输入。`useProjectWorkspace` 经 runtime client 的 `POST/PATCH/DELETE /v1/projects/:id/entries` 调用 workspace store；runtime 检查路径边界和名称，并拒绝覆盖同名条目。同一工作区的条目操作完成前不接受重复操作，避免磁盘操作成功后丢失界面更新。成功后文件树更新缓存、展开路径及未完成的目录读取；侧栏与底栏标签同步重命名路径，当前草稿保留内容和 revision，继续在新路径保存。

`useWorkspaceEntryDrag` 处理文件/文件夹拖拽：文件夹行接收移入，目录空白处接收移回根目录，文件行接收移至同级目录。仅接收当前工作区目录项；目标使用淡灰背景和边框提示，覆盖文件夹及其展开的子项，移回根目录时提示整个文件列表，不额外显示根目录行。同级移动不执行，文件夹移入自身/后代会提示。有效移动由 `useProjectWorkspace.moveEntry` 弹出二次确认，显示源路径和目标目录；等待确认时沿用目录操作锁，取消或切换工作区后不执行移动。确认后通过 `POST /v1/projects/:id/entries/move`，与重命名共享 runtime 路径迁移实现，校验目标目录与同名冲突。成功后复用目录、标签和草稿路径迁移；失败保留原状态并显示错误。

删除前确认具体路径，并明确提示永久删除及文件夹内的全部内容，当前文件有未保存修改时额外提醒。取消或失败保留文件树、标签和草稿；成功才移除目录项及后代标签，删除当前文件时返回目录标签。Runtime 禁止删除工作区根目录、越界路径和直接符号链接；递归删除目录不跟随内部符号链接。

## Review

Workspace 与聊天概览共用 Review 状态。宿主通过 `composition/review-feature-adapter.tsx` 注入 preload bridge、通知、文件菜单和预览组件，`runtimeReviewSummary.ts` 将聊天工具结果转换成 Review 契约。活动工作区只用一份 Git 变更订阅；即使关闭审查面板，概览和提交控件也能收到更新。刷新沿用该工作区保存的比较基准。

### 变更

变更页与审查面板使用同一套[文件版本读取规则](../../../packages/features/review/src/main/file-version.ts)。预览读取所选工作区、暂存区或固定提交的完整文件。删除或重命名读取旧版本、旧路径，相对图片和 HTML 资源也跟随该版本。切换或关闭预览要释放临时资源。Main 校验读取范围，renderer 只持有返回的预览句柄或内容。

Workspace 提供单例面板、文件打开动作与提交消息编辑器。Review 负责 Git 查询、文件选择、提交草稿与恢复。切换项目后丢弃旧的异步结果，关闭整个工作区不会触发 amend。提交、变基和异常恢复见 [Review 功能](../../features/desktop-workbench.md#review)，实现位于 [Review renderer](../../../packages/features/review/src/renderer)。

## Terminal

Terminal presentation 位于 `packages/features/terminal/src/renderer/`。Renderer Feature 通过 `TerminalWorkspacePanel.tsx` 注册 `renderer.workspace.panel/terminal`；宿主 `apps/desktop/renderer/src/composition/TerminalWorkspaceFeatureBoundary.tsx` 提供 panel 与 session 的映射、preload bridge、链接动作和外观变更。Workspace hook 继续拥有 panel/project 对 session 的编排：

1. 通过 preload 打开 main `node-pty` session。
2. 订阅有 sequence 的 terminal event。
3. 写入、resize、read/recover 都走固定 bridge。
4. Panel/thread 关闭时释放 session/listener。

UI resize 要与 pty cols/rows 同步，但不能在每个像素变化中无节制 invoke。

终端 HTTP(S) 链接（包括 OSC 8 超链接）与聊天链接共用浏览器打开设置 `desktopSettings.markdownLinkOpenMode`。右键菜单复用宿主 `shared/ui/webLinkMenuItems.tsx`，提供复制链接、在内置浏览器打开和在外部浏览器打开；明确选择不受默认打开设置影响。`terminalLinks.ts` 负责链接识别与点击位置映射，按真实 buffer cell 处理宽字符、自动换行和滚动。链接回调通过 ref 读取最新宿主动作，修改打开设置不会重建终端或重放输出。

## 内置浏览器

`BrowserWorkspaceFeatureBoundary` 向浏览器面板提供 panel binding、preload bridge、通知、外链和截图附件动作。隐藏的会话保留已挂载的 guest，每个实例从自己的 `targetIdentity` 解析工作区，React 与插槽以 `targetIdentity + panelId` 区分实例。切换当前会话只改变可见性，后台页继续使用原来的项目与会话。[浏览器的 guest 生命周期与 CDP](../../features/browser.md)

## 外部 Workspace apps

`packages/features/workspace-apps/src/renderer/` 拥有「打开方式」子菜单、glyph、应用图标、用户偏好和作用域样式。对话标题旁的三个点菜单、文件右键菜单与变更 Dock 通过 `composition/workspace-apps-feature-adapter.ts` 共用该子菜单。文件顶部的 `WorkspaceFileOpenWith` 是独立的圆角分段按钮，放在搜索与文件树按钮之间：左侧显示当前应用图标并直接打开当前文件，右侧箭头展开同一应用列表，两侧点击区域和分隔线独立；按钮尺寸和菜单沿用共享样式，切换文件时关闭旧文件的下拉菜单。Workspace hook 继续拥有 project/panel 状态和打开动作编排；从任一「打开方式」菜单选择应用，都会同步更新并保存应用偏好，再打开对应工作区或文件，后续默认打开操作沿用该选择。

打开 workspace/file 时只传结构化 app ID、workspace root、relative path 和可选 line；平台命令由 main 构造。`useWorkspaceFileActions` 将 UI 中的绝对引用拆成所属目录和相对路径，供外部打开、复制路径和在文件夹中显示等本机操作使用。

## Conversation Debug

Conversation Debug Feature 开启后，`packages/features/conversation-debug/src/renderer/` 提供：

- `ConversationDebugFlow.tsx`：事件/工具/模型关系图。
- `flow/ConversationDebugCanvasToolbar.tsx`：画布图例与缩放操作；底部单独保留轮次导航。
- `ConversationDebugActivityList.tsx`：面向人的语义化活动列表；复用 graph 节点，不直接展示 event type 和序号。
- `ConversationDebugDiagnostics.tsx` / `conversationDebugInspectorModel.ts` / `conversationDebugNotices.ts`：把节点 payload 自动投影为结构化字段，并提升 runtime、模型、工具、Hook、审批、压缩和重放异常。
- `ConversationDebugRecordPicker.tsx`：Inspector 高级详情中的可展开、无损压缩底层记录选择器。
- `ConversationDebugInspector.tsx`：语义化节点详情；运行标识、模型/上下文/工具字段和异常摘要直接可见，完整脱敏 payload 仍收进折叠的底层调试数据。
- `ConversationDebugTurnNavigator.tsx`：轮次过滤。
- `useConversationDebugEvents.ts`：按固定 E# 水位分页读取正式 thread event，完成后从水位接入 SSE。
- `useConversationDebugTraces.ts`：轮询独立 debug trace。
- `conversationDebugGraph.ts`：图投影。
- `conversationDebugTraceBuffer.ts`：D# 有界缓存和 dropped watermark。
- `useConversationDebugVirtualWindow.ts`：长列表/图窗口化。

面板顶部负责视图切换和轮次范围，切换时关闭当前节点详情。内容区按面板宽度适配：宽面板让画布/活动列表与详情并排，窄面板打开详情后专注显示节点内容，关闭后返回原视图。详情使用独立滚动区域，面板较矮时允许整体滚动，避免记录选择器和 payload 被截断。

### E# 与 D#

- `E#` 是正式、持久化的 `RuntimeEvent.seq`。
- `D#` 是 runtime 进程内 debug trace sequence。
- D# 用 `afterEventSeq` 插入最近 E# 之后。
- 不能直接比较 E# 与 D# 数值或毫秒时间戳。
- 收到 `droppedBeforeSeq` 后必须清理本地更旧 D#。

### 投影边界

Debug 回放还要用当前 `RuntimeThread.messages/turns` 限制：

- 已删除、截断或 model-only 的记录不能重新出现在“全部轮次”。
- Provider 复用 tool/item ID 时，用 turn + model transaction + provider 形成实例身份。
- 历史记录每页到达即增量提交；活动列表只展示语义节点，连续 delta 和 replay 明细在 Inspector 的底层调试数据中可逆折叠。
- 同一 turn 的 provider replay trace 投影为一个节点，原始 D# 仍完整保留。
- 节点、连线、背景和活动记录按固定行高/viewport 窗口化。

关闭 developer features 时：

- Runtime route 返回不可用。
- Overview 和 panel launcher 隐藏。
- Debug panel 卸载并停止 polling。

### 调试轮询与导出

调试 traces 在活动时保持快速读取，空页和错误逐步退避至 10 秒；文档隐藏或面板隐藏时暂停，重新显示或收到线程事件立即唤醒，继续使用原游标。关闭面板取消后续轮询，单个请求未结束时不并发发起下一次读取。

调试工具栏支持指定轮次，并将当前范围导出为 JSON。导出采用白名单，只包含线程/项目标识、轮次状态、阶段类型、序号、起止时间和已完成阶段的耗时；不导出输入文本、节点摘要、工具参数或供应商请求体。文件名固定由项目标识、线程标识、UTC 时间组成，并清理 Windows/macOS 不可用字符。

## 样式

工作区提供面板外壳，文件、变更、审查与浏览器共用[面板工具栏](../../../packages/renderer-ui/src/styles/panel-toolbar.css)。Conversation Debug 在自己的 CSS 入口接收窗口化布局给出的行高和节点尺寸，使图位置与滚动坐标一致。[样式分层](shared-ui-and-styles.md#样式分层)

## 测试

[Workspace 测试](../../../apps/desktop/renderer/test/unit/features/workspace)验证面板恢复、项目切换和文件操作。涉及 Git、PTY 或浏览器时，还要在对应 Feature 验证真实读取的文件版本、会话或 guest。调试面板的[投影与导出测试](../../../packages/features/conversation-debug/test)覆盖翻页与 SSE 交接、事件身份和导出脱敏。
