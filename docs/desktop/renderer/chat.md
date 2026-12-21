# 聊天界面

输入框里尚未发送的草稿由界面管理。发给模型以后，对话和工具状态由 runtime 保存，界面根据快照与后续事件更新。排查问题时，先确定它发生在发送之前还是之后。

| 用户看到什么 | 到哪里找 |
| --- | --- |
| 草稿、附件或当前模型不对 | [输入框状态](#composer-state) · [引用与附件](#mentions-与附件) |
| 提交、取消或立即发送后状态不对 | [发送与队列动作](#turn-actions) · [运行时执行过程](../../core/runtime/agent-loop.md) |
| 编辑旧消息、导出选中内容或撤销文件修改 | [历史编辑](#编辑历史消息) · [消息导出](#选择与导出消息) · [撤销与重做](#文件改动的撤销与重新应用) |
| 取回排队内容、粘贴长文、调用截图 | [队列展示与取回](#队列展示与取回) · [粘贴](#长文本粘贴) · [截图与贴图](../screenshots.md) |
| 历史翻页、查找或跳转到某条消息 | [历史分页](#历史分页与文件变更) · [在对话中查找](#在对话中查找) · [消息导航](#消息导航) |
| 模型菜单、思考强度或上下文用量不对 | [模型与模式](#模型与思考强度) · [模型设置](settings-and-capabilities.md#provider-settings) |
| 文件链接、代码块、图片或结构化内容异常 | [Markdown](#markdown) · [链接和图片](#链接和图片) · [OpenUI](#openui-展示块) |
| 消息有重复、顺序异常或滚动位置跳动 | [消息与时间线](#message-display-与-timeline) · [流式显示与滚动](#streaming-与滚动) |
| 模型在等审批，或工具结果展示异常 | [工具调用](#tool-runs) · [各功能提供的结果视图](#feature-tool-results-与-plugin-usage) |

聊天页面和各子区域的编排位于 [renderer 的 chat 目录](../../../apps/desktop/renderer/src/features/chat)。消息列表、输入框、详情和工作区都有自己的界面插槽，功能可以在规定位置展示结果。

## 根组件

### `ChatWorkspace.tsx`

在聊天页切换对话时，[useDesktopNavigation](../../../apps/desktop/renderer/src/app/controller/useDesktopNavigation.ts) 通过未保存文件检查后，先按目标 ID 更新侧栏和标题。加载期间隐藏原对话并暂停对它和工作区的操作，保留行内编辑和滚动位置。只有最后一次选择的快照读取成功，才切换草稿、事件订阅和导航历史。读取失败或点回原对话时恢复原页面，过期请求的结果和错误都会忽略。

组合：

- Thread transcript。
- Overview / Git controls；后台服务由 Runtime Activity Feature 通过宿主 boundary 组合进来。
- Scroll pin 与 timeline divider。
- Tool runs 和 `renderer.chat.tool-result.resolve` chain contribution。
- Composer。

它不直接实现 message folding、Markdown parser 或 queue state machine；这些分别在纯 helper、子组件和 hooks。

### `ChatComposer.tsx`

组合：

- 文本输入。
- 附件 tray。
- Model / Skill / thinking / Goal 等发送选项。
- Slash command 与命令菜单。
- Active turn 的 stop/queue 语义。
- `ChatSendQueue`。

会话 owner 可通过 `ChatRouteAdapter` 的 `composerHeader` 向输入框上方注入操作内容，与发送队列共用现有容器；宿主只负责摆放。助理的 QQ 来源授权由 Assistants Feature 提供组件与操作逻辑，不依赖环境信息面板或消息正文。

### 草稿与附件的生命周期

Composer state 由 `useChatComposerSession` 和专用 hooks 管理。应用运行期间，文字草稿、Skill ID 及其未裁剪文本引用范围、已选文件/目录的完整 entry 与引用范围、`chatAttachmentStore` 按 thread / new-thread-slot 独立保留，切换会话、新建会话或切换页面不会清空原草稿。选择空工作区、首次创建 runtime thread 时转移同一份草稿；目标已有文字或附件（包括上传中）时恢复目标草稿，并将来源草稿保留在原位置。恢复编辑器时按已保存的引用与范围重建槽位，未选择的 `@` 搜索文字保留为可编辑文本；发送时再把 Skill 范围换算到裁剪后的文本。附件上传和发送结果仍归原 session，成功发送只清理已提交附件，失败保留文字、Skill 引用和附件以便重试。`useChatAttachments` 只订阅附件状态，输入框卸载不再删除会话持有的附件；显式丢弃草稿或会话状态 owner 卸载时回收未发送资源。队列取回后的内容也按普通草稿保留。

主界面和全屏小窗共用发送状态。点「新对话」通常恢复目标项目的默认草稿。如果它的首条消息还在发送，应用会打开独立草稿，允许立即发送下一条需求。临时气泡先属于发起发送的草稿，确定目标线程后跟随该线程，并通过 `clientId` 与持久消息或排队输入对账。重新打开线程时，已删除或已进入更早分页的消息不会再以临时气泡出现在末尾。

Renderer Slot 的实例身份沿用这套 session 语义：Conversation/Details 跟随具体 thread surface，Composer 则使用 `variant + composerKey`。首次发送把 new-thread slot claim 为新 thread 时，Composer Slot 不会因 threadId 出现而中途 remount。空白 starter 的可替换 Conversation 内容与宿主 Composer 是同级所有权；Conversation winner 即使完全替换默认内容，也不能让发送入口消失。

主聊天的未发送文字、Skill 与文件/目录引用由 `session/chatDraftRecovery.ts` 跨重启保存，键包含 main 分配的窗口恢复槽位和 composer target。各窗口独立恢复，首次发送/工作区选择时迁移归属，发送清空或显式重置立即删除旧记录。共享 `shared/preferences/sessionStorage.ts` 合并 200 ms 内的写入，窗口隐藏、退出或 owner 卸载时刷新。打开已有会话时按键单条读取。首版不持久化附件上传资源、文件编辑内容或侧边对话草稿。

点击「新对话」且默认草稿为空时，才查找当前窗口和项目中未发送的独立草稿。应用构建器等入口的预填草稿只在打开对应入口或恢复原导航位置时显示，普通新对话跳过这些草稿。旧版存档通过独立草稿开头的构建器插件引用识别，不依赖模板文案。清空预填内容后，新输入按普通草稿保存。

侧边对话的创建事务、异常退出清理和 owner 竞争由 `packages/features/side-conversation/` 持有；宿主 `SideChatPanel -> ChatWorkspace -> ChatComposer` 只组合通用 thread surface 并传递可见性聚焦信号。只有面板从隐藏变为当前可见面板时才聚焦 Sender，并把光标放到草稿末尾；普通重渲染不会持续抢占焦点。发送入口在提交前把焦点交回编辑器，提交期间的 `contentEditable` 锁通过显式 `tabIndex` 保留可聚焦性；清空草稿只修复仍在编辑器内的光标，不在异步完成后重新抢焦点。

## Turn actions

### `useChatTurnActions.ts`

负责：

- 创建 thread 后首发。
- 普通 send。
- Stop / cancel。
- Message update/delete。
- Regenerate。
- Context clear/compact。
- Review turn。
- Goal mode。

### 选择与导出消息

消息操作栏的导出入口复用删除的勾选交互，由 `useChatMessageSelection` 持有选择、`useChatMessageOperations` 编排提交与编辑互斥。删除仍联动整轮问答；导出默认只选点击的消息，可逐条增减或全选，在底部选择 Markdown、HTML 或 PNG。选择以回复末段的持久消息 ID 保持身份，加载更早分页不会丢失已选回复。导出从完整快照恢复所选回复的全部片段，按原对话顺序输出，不因省略提问而合并不同回复。

选定格式后由 `useConversationExportPreview` 打开按需加载的预览弹窗，先生成真实临时文件，不先询问保存位置。准备与预览共用同一个弹窗实例，生成完成、失败或关闭预览都保留分享选择，可继续切换格式；关闭、切换会话和重复提交都有请求身份保护，迟到结果不能重新打开或覆盖新预览。`ConversationExportDialog` 组合内容预览、文件卡片与图标操作；图片沿用共享放大查看器，HTML 放在无脚本、无同源权限的 sandbox iframe，Markdown 使用共享阅读组件。`useConversationExportActions` 持有复制与另存为状态：PNG 复制图片，Markdown 复制源文本，HTML 复制富文本并提供 Markdown 纯文本回退。另存为只复制已生成文件，取消或失败保留预览；保存后文件卡片和打开/定位操作使用新路径。

### 编辑历史消息

[UserMessageEditor](../../../apps/desktop/renderer/src/features/chat/conversation/messages/UserMessageEditor.tsx) 挂载 [InlineChatInput](../../../apps/desktop/renderer/src/features/chat/composer/inline/InlineChatInput.tsx)，由 [useInlineChatInput](../../../apps/desktop/renderer/src/features/chat/composer/inline/useInlineChatInput.ts) 管理临时草稿和上传资源。编辑器复用底部 Composer 的 `ChatPromptInput`、引用槽位、附件栏、剪贴板和命令控制器。

1. 进入编辑时恢复消息中的应用、插件、Skill、文件、网页、对话引用及附件。`@` 继续选择引用，`/` 提供 Skill、插件和上传附件，`$` 直接筛选 Skill。
2. 提交时把裁剪后的文字、Skill ID 和范围、完整附件列表交给重新生成操作。省略附件字段表示保留，空数组表示移除。允许仅含附件的消息。
3. Runtime 先验证附件能力与归属，再更新消息、截断后续回复。`message.updated` 同步持久化附件变化。
4. 取消只回收未发送资源。提交期间离开页面的上传受发送租约保护，异步结果按对话身份隔离。

审查消息也使用这个编辑入口，保留原消息 ID 与审查类型。“审查模式”以灰色小字常显在气泡下方操作行的最右侧；时间与操作按钮由独立容器沿用悬停、焦点和操作反馈时的显示规则。重发由 runtime 恢复审查策略和专用模型，仍按只读审查执行；具体所有权见 [Review](../../features/desktop-workbench.md#review)。

历史 HTTP(S) 图片附件保留原 URL；仅将内联图片 data URL 转为受管资源。解码和上传失败均进入单个附件的错误状态，不阻断编辑器挂载或其他附件的恢复。

### `useQueuedTurnInputActions.ts`

输入框对运行中的对话默认排队。取回条目会原子移除原项，再把内容交给当前草稿；取回、排序、删除与立即发送都绑定当前输入框身份。队列与立即发送的状态转换见 [Active turn 发送队列](../../designs/current/queued-turn-inputs.md)。

## Composer state

`composer/` 把易变逻辑拆成独立单元：

- `chatComposerDraftSync.ts`：thread/project 身份与 draft 同步。
- `chatComposerSendOptions.ts`：附件、thinking、Skill 与 mode 的发送参数归一化。
- `chatComposerModeState.ts`：当前模型能力、Goal 和 thinking selection 的纯状态模型。
- `useChatComposerModeController.ts`：Goal、thinking、model/usage view state 与 send options。
- `ChatComposerFooter.tsx`：命令入口、审批策略、模式徽标、模型/思考强度选择与 send/stop/queue 主操作的纯展示组合。
- `ChatComposerOverlays.tsx`：`@`、`/`、`$` 候选菜单的展示组合；调用方显式选择 `composer` 或 `caret` 定位，只有消息编辑框通过 `editor/composerCaretRect.ts` 读取真实光标位置。
- `chatAttachments.ts` / `chatImageAttachments.ts`：本地文件引用、无路径图片托管与清理。
- `chatCommandUtils.ts`：`@`、`/`、`$` 光标位置命令解析。
- `chatComposerCommandState.ts`：mention/slash visibility、dismiss 和 cursor-local query 的纯状态模型。
- `useChatCommandController.ts`：菜单 focus、键盘导航、光标监听和 workspace 搜索生命周期。
- `chatProjectEntrySearch.ts`：可取消的 project entry 搜索，迟到结果不能覆盖最新 query。
- `chatSlashCommandItems.ts`：quick action 与可用 Skill 的纯列表映射。
- `chatComposerCursorOffset.ts`：菜单定位需要的光标偏移。编辑器在原子引用节点记录序列化值的长度，统一换算所有引用的偏移；不依赖标签显示名称、应用改名或 portal 挂载时机。
- `chatComposerSlots.tsx`：workspace、Skill、Plugin、浏览器标签页、会话引用和文本输入 slots。切换会话和重启时按草稿引用元数据重建词槽，保留文件根目录身份、引号、完整路径和周围空白。不扫描目录，也不把未选中的草稿搜索文字转换为词槽。
- `useChatComposerDrop.ts`：统一接收侧栏会话引用与系统文件拖拽，保留现有草稿和选区内的文字。文件在 drop 事件内读取为 `File` 并交给现有附件 store，沿用文件选择器的本地引用、托管上传、数量限制与错误处理；不递归导入目录。禁用或附件已满时仍拦截文件默认行为，避免导航或把文件 URL 插入草稿。进入 composer 区域后高亮输入卡片，移出、结束拖动或窗口失焦时清除接收状态。会话引用追加去重，采用 Core contract 的 `thread://` 格式，草稿、队列编辑和结构化复制粘贴共用同一解析器。
- `useQueuedTurnComposerEdit.ts`：把队列项取回到普通输入草稿，取回请求的 pending 状态由原 composer session 保留，切换后返回仍会阻止重复取回和提交；请求结束后释放。
- `useChatComposerHistory.ts`：光标折叠在首行开头时，用上下箭头遍历当前对话已加载的用户提问；消息来自 `ChatWorkspace` 合并后的分页历史，按消息 ID 保持浏览位置，分页新增的旧提问可继续向上取回。向下越过最新提问时恢复原草稿及结构化引用。输入法、修饰键和命令菜单保留原有键盘行为。

### 长文本粘贴

粘贴超过 10,000 个 UTF-16 字符的文本时，`useChatComposerClipboard` 将原文转换为 UTF-8 TXT 附件，沿用附件准备、发送和清理流程；附件已满或当前模式不允许附件时保留为内联文本。普通文本、结构化引用粘贴和 Shift+Enter 换行后，按未替换的后缀重新定位插入结束点，再同步引用标签，避免 Chromium 把光标留在末尾换行前或被标签更新影响。`useComposerCaretScroll` 在编辑器更新后按实际光标位置滚动输入框；末尾空行直接使用滚动范围，中间空行用相邻字符测量行位置，不改变外层对话的滚动位置。

### 队列展示与取回

输入框上方的 `chat-composer-stack` 统一承载状态贡献和 `ChatSendQueue`：目标状态与单条、多条队列共享一张向内收窄的卡片，底部留白与输入框重叠，呈现从后方露出的层次。状态贡献只绘制行内容，不再持有独立边框、阴影和外部间距；目标在队列上方，队列限高后内部滚动。两者都无内容时容器不占空间，主对话、侧边对话与概览偏移共用这套布局。

`useChatSendQueueReorder` 管理拖动、插入位置、边缘滚动和方向键排序；队列变化时取消旧拖动，落下后以持久化事件更新顺序。

恢复的表单回答会在当前轮次结束后按队列发送。队列保留原问题与回答的消息引用，因此该项的“编辑”操作禁用。重新生成时，运行时根据这些引用重建续写输入，再交给输入钩子处理。后续轮次和上下文压缩只使用钩子放行的文本，被拦截的续写不会进入模型历史。聊天中始终显示用户原来的续写指令。

点击“取回编辑”时，已有文字、引用或附件的草稿先确认替换，空草稿直接取回。取消时不请求取回，队列项已被调度时也保留原草稿。取回成功会原子移除队列项，并将文本、附件和 Skill 引用交给原输入框。Goal 类型同时恢复 Goal 模式。取回后就是普通草稿，沿用草稿持久化和失败恢复，不保留编辑标签、edit token 或队列占用。其他队列项继续正常发送、删除和排序；再次发送走普通发送入口，生成新队列项并排到队尾，使用提交时选择的模型和 thinking 设置。

取回请求的迟到响应仍写入发起操作的 composer session，包括 Goal 发送类型，不覆盖切换后的对话草稿。取回时完整替换编辑器引用槽位，即使新旧文本相同也不会沿用旧 Skill 身份。Command controller 只拥有输入菜单交互，不负责发送、附件、Goal 或队列取回事务。Mention 菜单优先于强制打开的 slash 菜单；dismiss 只绑定当前 draft。Project entry 搜索切换 query 或关闭菜单时会取消旧请求的写回。

### 引用与命令菜单

新建对话、底部和侧边对话输入框的 `@`、`/`、`$` 候选保留输入框上方的等宽菜单。只有对话内消息编辑使用共享 `AnchoredPopover` 挂到浮层容器，贴近光标展示窄菜单，空间不足时自动翻转和避让视口边缘。光标定位仅在消息编辑菜单打开时跟随选区、滚动和布局变化，保留编辑器焦点与原生撤销记录。菜单样式统一放在 `styles/chat-command-menu.css`，紧凑样式限定在 `.chat-command-popover` 内；窄菜单名称按内容占宽，说明与路径截断，来源放在行尾，只有一种分类时省略分类标题。`@` 的完整路径仍可悬停查看。

裸 `/` 菜单同时保留 quick actions 和最多 8 个 enabled、未选择的 Skill slot；quick action 数量不占用 Skill 的显示额度。`$` 复用该菜单的焦点、关闭和键盘导航，仅提供 Skill；后续输入按名称、ID 和描述筛选，Enter/Tab 或点击将光标处的命令替换为 Skill 引用并保留周围文字。两种入口共用 Skill 过滤和引用插入逻辑。

### 模型与思考强度

模型选择器的按钮同时显示当前模型和思考强度。上下文用量由独立的 `ChatContextUsageIndicator` 展示在模型按钮左侧，悬停查看用量详情，压缩期间显示加载状态。一级菜单直接选择该模型支持的思考档位（或开启/关闭），底部“模型”进入带搜索和独立滚动的二级列表。列表按配置的厂商分组，搜索后仅保留有匹配项的分组；模型行仅显示图标和模型名，完整名称、模型 ID、服务商、上下文窗口、最大输出与能力放在行悬停详情中。选模型后保持菜单打开，便于接着调整思考强度。模型选择和思考偏好仍由原 controller 持有，思考偏好按模型保存，不支持思考的模型不显示思考选项。

Mode controller 组合 Goal/Review 选择、模型偏好和发送参数快照；主聊天与侧边对话的发送类型由 composer session 在应用运行期间保留，成功发送或显式丢弃后重置，thinking 继续保留。未提供 session 控制的独立输入框仍使用本地模式状态。附件 begin/settle、实际 `onSend`、队列取回和 Sender clear 仍由各自原 owner 管理。

编辑消息后重新生成和重试在 `useChatTurnActions` 中读取该线程绑定模型的最新 thinking 偏好，沿用 composer 的模型能力归一化规则，并显式传递 `thinking` / `thinkingEffort`，避免重试遗漏参数而回落为关闭思考。

Footer 和 overlays 不拥有 state、ref 或异步生命周期。它们通过分组控制面接收 controller 状态和回调；主操作保持 `queue > stop > attachment-only send > Sender default action` 的既有优先级。组件级 characterization test 固化该矩阵及模式徽标、菜单和 usage thread gate。

## Message display 与 timeline

Runtime 一轮可能包含：

- 多个 assistant message segment。
- Reasoning / commentary / final_answer phase。
- 多次 tool call 和 tool result。
- Steer user message。
- Context compaction / review marker。
- Feature 持久化的工具结果和插件使用记录。

压缩提示的产品边界：压缩中和压缩完成都在正文流中显示为前置 icon 的紧凑状态行；首条助手消息出现前、正文内部和独立压缩记录使用同一展示，不使用横跨正文的时间线分隔线。

因此 UI 不能假设“一轮等于一条 assistant message”。

### 工具步骤的分组与状态

Shell 输出轮询匹配到同一回合的原命令时不单独展示或计数。`read_shell_process` 和空输入的 `write_stdin` 按进程归属，将增量输出和最终结果合并到原命令详情，包括失败输出；未匹配到原命令的跨轮次或分页读取保留独立显示。原始工具记录保留，非空 stdin 与待授权操作仍独立展示。

连续同来源、同名称的普通工具调用聚合计数，混合工具批次内也保持聚合；没有独立目标、授权或诊断内容的重复标题不再展开为空列表。有效目标、待授权决定和诊断仍逐条保留；搜索分组继续提供各次搜索范围与查询。原始调用与顺序不变，不跨中间工具或插件来源合并明细。

普通工具步骤使用本地化的动作描述，单条、连续分组和混合批次共用摘要入口；内置工具名称由 `toolNameMessages` 维护，不将函数名拆成英文单词展示。未识别的扩展工具使用已记录的插件名称或通用工具名称，不猜测其功能。运行、准备、授权、取消、拒绝与执行失败分别表达真实状态；等待子代理的调用结束可能只是超时，因此不表示子代理已完成。展示文案不改写持久化工具标识、调用内容或聚合边界。

工具与 Hook 记录仅在当前行悬停时强调标题文字；分组展开、键盘焦点和右键菜单不会常驻高亮聚合文本或子项。前置图标、展开箭头、文件类型图标、插件图标和增删统计保持中性色，插件图标覆盖预设头像与自定义图片；文件链接悬停时复用 Markdown 的链接高亮色与虚线下划线。独立插件使用记录保留原有的悬停与焦点强调，文件变更汇总卡片继续保留增删语义色。

工具与 Hook 的前置图标只表示工具类型或来源，不随运行状态切换成成功、失败或时钟图标。已执行命令统一使用“已运行”摘要，分组计数合并执行结束的成功与失败项，不显示失败角标或结果染色；原始执行状态、输出和退出码仍保留在详情中，审批、取消与拒绝继续表达实际流程。

展开的终端输出统一使用中性色，不因为来自 stderr 就判定为错误并标红；Git 等工具也会向 stderr 输出正常进度。终端底部只保留非零退出码或信号诊断，不追加成功、失败标签，也不根据执行结果染色。

### 消息投影与持久化身份

以下纯函数决定显示内容：

- `chatMessageDisplay.ts`：消息是否显示及 display item。
- `chatAssistantTimeline.ts`：assistant/tool 的时间线。
- `chatAssistantGuidanceTimeline.ts` / `chatGuidanceTimeline.ts`：同 turn steer 引导展示。
- `chatThinkingContent.ts`：reasoning 内容解析；`ChatThinkingDisclosure.tsx` 使用轻量原生 disclosure 渲染工作记录内的思考详情。
- `chatContextUsage.ts`：会话上下文占用；thread usage 投影已归 `packages/features/usage/src/renderer/thread-usage.ts`。
  删除、截断或清空历史会投影预算失效序号；旧请求快照和压缩预算仍保留作诊断，界面改用剩余
  消息估算，直到出现基于新历史的请求预算或新的压缩预算。分页加载本身不使预算失效。
- `chatConversationOverview.ts`：overview 数据；计划活动状态由最后一次计划的所属回合与当前活动回合共同决定。回合结束后保留未完成步骤和计数，停止运行指示，后续新回合也不会重新激活旧计划。
- `chatWorkHistoryState.ts`：工作历史状态。
- `chatWorkspaceOperationScope.ts`：workspace 操作归属。

删除、复制、regenerate 必须回到持久化 message ID，不能把临时 display item ID 传给 runtime。

长用户消息由 `conversation/messages/ChatUserMessageContent` 与 `useUserMessageDisclosure` 按实际正文高度折叠，默认预览 192px（约八行），提供“展开更多 / 收起”。附件和消息类型标记保留在正文折叠区域之外；复制、编辑和重发仍使用完整原文。尺寸监听跟随窗口宽度与字体变化，展开选择在当前对话中按消息记录。查找期间临时显示完整正文，关闭后恢复原选择；手动展开先解除底部跟随，收起时将已离开视口的消息起点带回阅读区。

## Streaming 与滚动

`StreamingScrollPinProvider` / `useStreamingScrollPin` 管理：

- 用户位于底部时跟随 streaming。
- 用户主动上滚后停止抢夺位置。
- 新消息、delta、工具卡高度变化后的锚点。
- Thread 切换后的重置。

展开的思考面板同时观察正文与视口尺寸，跟随 Markdown 分批显示、代码和图片异步渲染后的实际高度。尺寸与滚动通知合并到同一个 animation frame，原始文本 delta 不再触发同步布局读写。内容变化触发的滚动不会解除跟随；用户上滚、键盘向上翻页或拖动滚动条时暂停，回到底部后恢复。思考结束沿用同一视口，保留阅读位置；首次展开已完成的历史思考从开头阅读。

`ChatWorkspaceScroll` 负责主滚动容器：流式增长由持续的 animation frame 平滑追踪，新的 delta 只更新终点。用户上滚立即停止跟随，向下回到距离底部 56px 内或点击回到底部才恢复；减少动态效果偏好和线程初始定位直接到达目标。补入较早记录后，按当前可见消息及其视口内偏移恢复阅读位置。

主对话首次打开定位到最新消息。离开时按对话保存当前可见消息及其视口偏移，切回来时按需补入较早的分页并继续阅读；离开时正在跟随底部的对话再次打开仍定位到最新消息。阅读位置保留在当前窗口会话内。

聊天区的滚轮、触控板和嵌套内容使用原生滚动，不额外累积滚动量或添加惯性。消息定位仍采用 [beUI Scroll Animation](https://beui.dev/components/motion/scroll-animation) 的 Lenis 方案，由 `shared/hooks/useSmoothScroll` 管理独立容器，仅显式定位按需启动动画帧；手动滚动立即取消定位动画。流式跟随与历史锚点通过同一位置入口取消动画并同步 Lenis，避免两套滚动争抢位置；线程切换销毁旧实例，减少动态效果偏好实时关闭定位动画。内容区、侧栏及其他面板共用全局滚动条规则：纵向宽度和横向高度固定为 `8px`，无透明边框；默认 `#E4E4E5`、hover/active `#585A5B`，不随主题或背景混色。按下滚动条到松开期间持续暂停动画与跟随，经过底部也不重新吸附；在环境信息面板等容器外松开同样结束手势，仅松开时位于底部才恢复跟随。取消、窗口失焦与线程切换清理拖动状态。

主对话消息区可滚动到渐隐标题栏后方，标题和操作按钮固定在上层。历史锚点、轮次跳转和消息刻度使用消息区的顶部滚动留白来定位可阅读的内容。

向上分页只响应传到消息区的滚动手势。内层滚动区仍可向上滚动，或通过 `overscroll-behavior` 阻止滚动传递时，手势留在内层。

### 环境概览

环境信息默认按聊天区可用空间自动显示或收起：卡片能与正文并排时显示，必要时平移正文保留间距；空间不足时收起，宽度恢复后重新显示。顶栏按钮与快捷键在新对话和已有对话中均可手动显示或隐藏完整卡片。未发送的新对话复用所选项目的环境与快捷操作，不为打开面板创建对话；用量、PR、后台服务和协作信息只在真实对话创建后挂载。空白页与正文通过节点回调绑定尺寸监听，正文挂载或替换后重新观察；窗口变化和面板拖动都会触发测量，以 CSS 像素计算正文与卡片之间的留白和偏移，避免页面缩放影响阈值。

### 消息导航

消息导航参考 [beUI Message Scroller](https://beui.dev/components/agents/message-scroller) 和 [DeepSeek Harness 的长会话导航设计](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/archived/feature/2026-08-30-web-turn-rail-outline-jump.zh.md)。`ChatMessageRail` 位于聊天区左侧，当前消息窗口内的每条提问和回复各占一个刻度。当前消息用加长的主题色刻度标出，邻近刻度按阅读范围渐变。悬停或键盘聚焦时向右预览，点击历史消息跳转，点击最后一条恢复底部跟随。

刻度间距固定为 12px，导航区垂直居中，最多显示 32 条。过长时可独立滚动，能继续滚动的端点逐渐淡出。`useChatRailWindow` 只挂载可见范围、少量相邻刻度和键盘焦点。浏览刻度时暂停自动跟随，离开后按需将当前消息移回可见范围。方向键逐条移动，Home 和 End 定位首尾。

`chatMessageNavigation` 从 transcript 数据生成摘要。`useChatMessageRail` 在长对话中按虚拟列表的位置二分查找视口附近的消息，短对话直接测量消息节点。跳转到屏幕外时按消息键获取索引并滚动，途中补入历史页会重新定位索引，最后根据已挂载消息的 `data-message-id` 和页面缩放对齐。

指示器按正文实际左边界与页面缩放检查可用留白；空间不足时整组隐藏，正文位移动画期间暂隐，位置稳定后重新判断。概览切换、面板调宽和缩放都会更新判断；显隐不改变正文内边距，避免测量与布局互相触发，隐藏时清除悬停与焦点预览。

### 历史分页与文件变更

SSE 丢帧或组件重挂载时依赖 thread snapshot 恢复；局部 streaming state 不能成为唯一数据源。
Thread 首屏以最新 160 条底层记录为目标，`getThreadPage` 在不超过 200 条时向前扩到用户轮次起点；
超长单轮也按底层记录分页，不会因为工具输出、同轮引导或压缩摘要而无限扩页。各对话向上滚动接近顶部时自动显示已缓存的较早记录，并通过
`useThreadMessageHistory` 沿用 SQLite 投影的 `before` 游标分页请求，补入历史后恢复当前滚动锚点。
新消息追加不会丢弃在途历史请求，已加载的前缀也不会被 SSE 的旧游标重新标记成未加载。

聊天页保留各轮的请求次数、上下文预算、模型和 Skill 信息。分页快照与之后的 `turn.step_snapshot` 更新都会省去每次请求携带的完整消息 ID 列表。带 Skill 的步骤只保留在对话中能定位到的最后一条输入，供时间线定位。完整输入列表可从原始事件和未分页的线程快照读取。

[ChatTranscript](../../../apps/desktop/renderer/src/features/chat/conversation/ChatTranscript.tsx) 默认使用尾部 80 个显示项和活跃轮次。向上翻页、选择、查找或定位历史时可使用完整的已加载记录。超过 12 个显示项时，[useVirtualChatRows](../../../apps/desktop/renderer/src/features/chat/conversation/navigation/useVirtualChatRows.ts) 通过 TanStack Virtual 按稳定的消息键测量动态高度，挂载视口附近的消息，并保留首尾项、编辑器、活动回复、待处理工具、交互过的 OpenUI 消息和定位目标。分页锚点和待恢复的阅读书签分别保留。`usePinnedChatScroll` 负责底部跟随与用户手势。长消息、工作记录和工具详情的展开选择保存在当前对话中，行离开视口再回来时恢复。

活跃轮次保留所有已加载的助手片段，新增工具调用不会挤掉前面的正文或重置已展开的工具组。
历史轮次的单个助手组默认展示最后 160 个片段，仍在运行或等待审批的工具片段继续保留，展开历史后恢复完整展示。
窗口只设置 `displaySegments`；`segments` 保留完整回合，文件汇总、撤销/重新应用的操作集合和复制不受折叠影响。上下文压缩不删除用户可查看的历史。
分页快照与历史页同时提供 `fileChangeGroups`，包含页面所涉及回合的完整文件操作元数据。
没有 `turnId` 的旧记录在按需读取时按 transcript 边界推导稳定分组，分页消息携带仅用于展示投影的 `fileChangeGroupId`；renderer 直接使用该分组，不从当前页重新猜测回合，也不改写历史事件。
`useThreadMessageHistory` 保留已加载回合索引，新的快照替换其覆盖的回合；汇总按工具调用 ID 合并索引与已加载记录，避免漏掉早期修改或重复计数，并保持持久化撤销状态的批次键稳定。
概览与 Review 的 `latest` 来源也使用同一完整操作集合；单轮在分页边界之前的修改仍计入文件列表与增删统计。
索引不携带差异正文：Review 展开文件时，经 runtime client 按 thread、原始文件路径与完整工具调用 ID 集合读取已持久化预览；
后端在克隆前对该文件所有操作共用 240 行/24,000 字符预算，不传输撤销原文。持久化时各文件独立保留有界预览，避免多文件补丁中的早期文件耗尽后续文件的预览；历史重载和仅有 JSON 预览的旧记录也遵循这一规则。前端最多并发读取四个文件，收起或切换后取消排队并丢弃迟到结果，不影响首屏加载。

预览是否完整统一使用 `truncated`，覆盖分页索引省略正文、传输预算裁剪和多次修改合并；Review 据此用原始文件路径及完整操作 ID 生成按需读取引用，不再额外同步分页专用的补读标记。读取结果仍有单文件预算，成功后本次引用已完成，不因结果继续截断而循环请求。
聊天删除提交可见消息 ID 和 `scope: 'turns'`，由 store 在完整历史中解析提问、回答、工具与同轮引导的删除范围，再持久化明确的 `messages.deleted` ID 清单；旧格式按用户提问边界归组。删除响应仍返回有界尾页，不要求前端先加载全部历史。
`messages.truncated` 优先按持久化的 `removedMessageIds` 投影，锚点不在当前页也能删除旧回答。分页投影收到删除、截断或清空事件后，主会话和观察会话均触发一次无条件有界快照恢复，以重建游标；缺少删除清单且找不到锚点的旧事件同样恢复。历史缓存使用持久化历史变更序号失效，同时丢弃旧游标下的在途分页结果，避免缓存重新拼回已删除记录。

### 在对话中查找

`conversation/search/` 提供当前主对话的 Ctrl+F（macOS 为 ⌘F）搜索，搜索栏、文本匹配与高亮由 `shared/find/` 复用。快捷键由宿主统一注册并按最近点击或聚焦的内容分发；操作工作区时搜索文件、变更或审查，操作对话时搜索消息。
搜索覆盖已加载的完整消息窗口。[useChatFindRows](../../../apps/desktop/renderer/src/features/chat/conversation/search/useChatFindRows.ts) 分批挂载屏幕外的消息，搜索每条消息的完整 Markdown，卸载后仅保留命中数量。手动查找按消息顺序选中首项，继续扫描或加载旧页时保留已选命中。切换命中项时按消息键和消息内序号重新定位高亮。全局搜索的标题结果直接打开对话，正文结果传递查询词和命中消息 ID，按需翻页到对应消息并高亮。缺少 ID 时保留查询词。手动输入或切换匹配项后，继续沿用历史分页接口查找更早消息。
分页请求期间，搜索结果跳转、查询变更引起的定位和手动滚动会更新当前阅读锚点；补入旧消息时按最新位置恢复，避免覆盖新的搜索定位。
匹配按正文 DOM 的文字范围计算，支持跨行内格式和代码块 Shadow DOM，不包含侧栏、输入框和未展开的工具详情。
CSS Highlight 不改写 React 管理的消息节点；结果定位通过 `scrollToOffset` 退出流式跟随，流式更新只刷新匹配和计数。
Enter / Shift+Enter 循环跳转，Esc 或关闭按钮清理观察器和高亮，切换线程自动退出搜索。

## Tool runs

`tool-runs/` 根据 `RuntimeToolRun` 投影：

- running/completed/error。
- Output delta。
- Generic approval。
- MCP elicitation。
- `request_user_input` 结构化表单。
- File mutation preview 和统计。
- Background process / result summary。

待回答的 `request_user_input` 表单按真实工具位置独立放在对话时间线上，不进入工作记录或工具的折叠详情。收起工作记录、其他工具更新时保留已填答案。审批解决后恢复为普通工具历史，不再保留可提交的表单。

结构化用户输入的 schema 可以持久化，用户答案不写 approval event；答案只在 normal tool result 中回到模型上下文。UI 和 runtime 都要验证字段。

职责分层：

- `runtimeToolRunState.ts`：运行状态收敛。
- `runtimeFileChanges.ts`：文件变更纯转换。
- `RuntimeToolRunPresentation.tsx`、`runtimeToolRunPresentationUtils.ts`、`runtimeToolRunChangeCounts.ts`：展示映射与共享解析。
- `RuntimeToolRuns.tsx`：分组和 disclosure 编排。
- `RuntimeFileChangesSummaryCard.tsx`：文件摘要、撤销状态和滚动计数。
- `RuntimeHookRunDetails.tsx`：复用工具活动行展示 Hook 调用，命令与输出放在折叠详情中。
- `RuntimeToolApprovalActions.tsx`：普通审批与 MCP elicitation。
- `RuntimeShellToolRun.tsx`：Shell result 展示。

工具历史展开后持续保留全部记录，新工具仅追加或更新对应条目。展开时分组标题显示整体统计，收起时才显示最新活动摘要，避免标题重复列表末尾的命令和目标。外层已聚合多类工具时，标题图标沿用第一条实际记录的图标，内部直接展示各条调用或文件明细，不再嵌套同类分组摘要；单条调用的输出、文件差异与审批仍保留原有交互。运行状态不能替换整段历史。分组和审批状态变化不重建 disclosure；只有新的待授权请求自动展开，普通输出更新保留用户的展开或收起选择。

工具分组、输出预览和文件差异按内容高度展开，随聊天消息列表滚动。Shell 输出和文件差异的长行按可用宽度换行。

工具摘要与命令标题只展示实际命令、文件等可读目标；读取命令输出时，没有命令信息就展示动作状态，不使用进程或会话 ID 补位。内部编号仅保留在按需展开的运行详情中。

展示组件不解析任意工具原始 payload；审批、撤销和 Hook 等不同交互状态也不再共居于同一个协调组件。

`conversation/activity/` 将插件使用与 Hook 调用放进同一工作时间线。Hook 的持久化 owner 不等于展示位置：用户消息上的生命周期 Hook、工具前后 Hook 和待归属 Hook 都按触发点显示为“调用了 hook 名称”，不在用户气泡下面或工具详情中重复挂卡片。首条助手消息生成前的活动由 `ChatTurnStartWork` 放在工作面板内；Hook 提前终止轮次时仍保留记录。独立压缩消息继续承载自己的 Hook 活动行。

### 文件改动的撤销与重新应用

文件改动卡片的按钮在“撤销”和“重新应用”之间切换，传递本卡片对应的 tool-call IDs 和方向，经 `applyThreadFileChanges` 由 runtime 读取持久化工具结果和所属项目。工具 diff 单独保存原始文本的逆向修改、被替换的文本及修改前后内容 hash；折叠/截断后的展示 diff 不参与文件还原。撤销按操作逆序执行，重新应用按原顺序执行；Runtime 先校验全部文件，再通过同一个文件事务写入。其他对话修改同一个文件后，带有完整行记录的定向变更可按唯一原文和相邻上下文撤销或重做，保留其他区域的修改。整文件覆盖、创建、删除及旧记录仍按完整哈希检查。目标区块已变、位置不唯一、权限变化或任一文件校验失败时，整批拒绝，按钮保留原状态。活动回合和缺少所需文本的旧记录同样拒绝操作。该链路与 Review 的 Git“丢弃未暂存修改”独立，不能把文件路径交给 `discardUnstaged` 实现卡片撤销。

成功的撤销和重新应用通过 `thread.file_changes_applied` 事件持久化，投影到线程的 `fileChangeStates`，按 tool-call IDs 分组；重新加载会话或重启应用后都能恢复按钮方向。`ThreadFileChangesProvider` 在应用层共享进行中的请求与响应，卡片通过 `useThreadFileChanges` 订阅，并按事件序号合并 HTTP 响应与线程投影，避免较晚到达的旧状态覆盖操作结果。事件写入失败时，文件事务一起回滚。

文件改动卡片中的文件行通过 `MarkdownNavigationProvider` 打开现有工作区文件右键菜单。菜单优先使用工具记录的绝对目标，兼容旧记录中的相对路径；打开、复制路径和显示目录等操作继续由宿主按项目目录解析与校验，普通点击仍打开该文件的审查。

文件行与 `WorkspaceFileLink` 共用 `useWorkspaceFileContextMenu`，用触发项 ID 关联宿主持有的菜单目标。正文与 diff 卡片的入口高亮持续到菜单关闭或目标切换，不依赖鼠标停留或 DOM 焦点；工具行仍只在悬停时高亮文字。同一路径多处出现时，菜单状态只关联实际发起右键的那一项。

还原时按父目录的文件身份及实际文件系统大小写规则合并同一文件的路径别名，保留大小写敏感目录中不同文件的语义。删除记录在生成时校验原始字节可无损转换为 UTF-8，并记录文件权限；非 UTF-8、符号链接及缺少删除元数据的旧记录不允许还原。还原事务保留原权限，不受当前 umask 影响。

## Markdown

`markdown/` 需要同时处理：

- 流式不完整 Markdown。
- GFM 与 math。
- 代码高亮。
- Workspace 文件链接。
- 大内容虚拟块。
- 外链与本地链接的不同打开策略。

流式正文按 parser block 分成已提交稳定区和可变尾部。追加 delta 只对尾部执行修复与块边界词法分析，不重复执行 Markdown 渲染器负责的行内解析；表格、setext heading、列表、fenced code 和未闭合 display math 在后续 block 证明边界前不能提交。引用式链接、引用定义和脚注从首次出现处起保留在同一个可变 Markdown tree，确保稍后到达的定义仍能解析前面的引用。消息进入终态时必须丢弃流式补全字符，并用持久化原文做一次 canonical full parse。虚拟块由持续的 ResizeObserver 维护占位高度，避免文本更新时重建观察器并同步测量，也保留可变尾部变为稳定块前的实际高度。

正文呈现参考 [beUI Streaming Response](https://beui.dev/components/agents/streaming-response)：`useSmoothedStreamingContent` 使用持续的 `requestAnimationFrame` 按约 110 个字素/秒累计内容，网络突发积压时提高推进速度。文本提交间隔至少 50 ms，并通过 React transition 让用户交互优先，避免长列表、代码和引用区域逐帧重解析。新的 delta 只更新目标文本，不重启正在运行的帧循环。普通文本节点直接更新，不再给每个词添加模糊、位移或延迟动画；历史内容、终态（包括停止输出）和正文改写立即显示原文。减少动态效果时跳过逐字动画，首批追加直接显示，密集更新仍按 50 ms 的最小间隔合并，每次显示已收到的全部正文。流式容器通过 `aria-busy` 标记状态，已有 Markdown 块和未变化的工具运行区域继续复用。`pnpm benchmark:streaming-markdown` 用合成长思考和实际输出 hook 测量提交次数及解析/渲染耗时，不启动浏览器。

### 链接和图片

`MarkdownNavigationProvider` 统一导航，`WorkspaceFileLink` 走 workspace 能力，不能让 Markdown 任意调用 `window.open` 或本地 shell。

`MarkdownImage` 将已确认存在的工作区图片交给 main 的文件预览桥，使用受控 URL 内嵌展示并支持点击放大。`useWorkspaceImageSources` 为每个图片消费者增量维护文件订阅和预览注册：追加或重排图片复用已有及进行中的请求，移除路径、文件删除、工作区切换或卸载时释放不再使用的注册；迟到的 IPC 注册也会立即释放。链接标签内的图片保持普通图片，点击只执行外层导航，不创建预览弹窗。本地图片在缩略图和放大预览中均沿用文件右键动作；附件图库的预览菜单携带当前图片的操作，切换图片后保存、复制和显示文件夹的目标随之切换。HTTP(S) 图片直接使用无 referrer 的图片请求，失败时保留替代文本。

`MarkdownExternalLink` 为 Web 链接提供复制链接、在内置浏览器打开、在外部浏览器打开的右键菜单；菜单显式选择不修改默认打开偏好，普通点击继续遵循该偏好。外链悬停或键盘聚焦时，使用共享 Tooltip 显示链接标题与目标网址，提示内容只读取现有文本，不额外请求网页。`MarkdownWebLinkIcon` 在文字前加载站点根路径的 `/favicon.ico`，不发送 referrer，加载失败时回退到地球图标。

`WorkspaceFileLink` 与 `WorkspacePathLabel` 使用同一 Tooltip 展示当前工作区下的完整路径，文件引用保留行号；正文链接、内联代码引用和工具结果共用该入口。路径提示按工作区保留 macOS/Windows 分隔符，导航和文件校验仍使用原有相对路径。

Markdown 内联代码只将单一路径作为文件候选，命令、Git 状态、通配符和表达式保留代码；含空格的路径可以使用显式 Markdown 链接。候选文件、显式本地链接和本地图片都由 `useMarkdownWorkspaceFiles` 通过现有目录 API 确认是当前工作区的文件后才可点击，目录和不存在的路径保留原文，不猜测同名文件的位置。目录读取和监听由同目录内的引用共享，引用卸载时释放，目录变动和窗口聚焦时重新校验；切换工作区会隔离旧请求。显式链接的标签内不再自动生成嵌套文件链接，行号仍传给文件打开入口。

## 可编程回答

新回答中的通用卡片、表格、图表和计算器使用顶层 `setsuna-ui v1 <id>` 围栏，里面写 `view("region", JSX);`。组件和示例见[内置 display-in-chat 技能](../../../skills/display-in-chat/SKILL.md)和[技术方案](../../designs/current/interactive-answers.md)。普通文字仍走 Markdown。讲解源码使用的普通 `jsx`、用户消息、思考、引用及列表中的示例不会运行。

助手可见正文中的顶层 `setsuna-ui` 围栏直接渲染，省略版本和块名时默认使用 v1 并按位置区分块。历史消息、编辑后重新生成的回答和导出都按正文识别。旧 OpenUI 与 JSX 可以在同一篇回答中独立渲染，无需修改存档。

发送、排队和编辑后重新生成都通过 `acceptedResponseFormats` 告知 Runtime 当前客户端的能力。Runtime 写入的 `responseFormats` 只用于授权宿主能力。缺少它的回答仍可展示卡片、切换标签和进行自包含计算，无法读取线程资源、读写保存值、填入草稿或发送消息。

[程序块](../../../apps/desktop/renderer/src/features/chat/generative-ui/ProgramBlock.tsx)沿用 Markdown 文档分区。[会话](../../../packages/features/interactive-answer/src/renderer/session/session.ts)可见后，[编译器](../../../packages/features/interactive-answer/src/renderer/jsx/compiler.ts)校验以完整 `view` 语句结束的前缀，围栏真闭合后校验整段。

- [纯展示](../../../packages/features/interactive-answer/src/renderer/jsx/display.ts)从语法树读取字面量、常量和 JSX，直接构造受限组件树。OpenUI 负责标签切换、折叠和图表交互。此路径不创建 Worker，不执行模型 JavaScript，也不读取运行时状态或资源。
- 状态、表达式计算、时钟、回调和宿主能力由独立 Worker 中的 [QuickJS](../../../packages/features/interactive-answer/src/renderer/worker/engine.ts)处理。先出现纯展示区域、后追加计算时，Worker 从完整前缀建立回调表。已提交帧会保留到下一帧校验成功。
- 两条路径共用[组件目录及校验](../../../packages/features/interactive-answer/src/renderer/jsx/protocol.ts)和 [React 适配器](../../../packages/features/interactive-answer/src/renderer/components/Tree.tsx)。卡片、标签、表格、步骤、切换面板和[图表](../../../packages/features/interactive-answer/src/renderer/components/Chart.tsx)使用 `@openuidev/react-ui`。输入和按钮由宿主管理。
- 同轮追问可能把已经生成的回答归入 `commentary`。有效组件继续展示并保留本地交互。读取已保存参数、保存、写草稿和发送消息只在最终回答及轮次完成后开放，写操作还需当前视图允许操作。
- 已识别的组件块即使校验失败也不按源码显示。无效围栏只保留不可用标记，加载或渲染失败可单独重新加载该块。取消后静默卸载。普通代码示例仍由 Markdown 展示。

Markdown 导出保留原始文本。HTML 和 PNG 导出也按上述规则分流，计算使用初值及已记录的资源，移除动作和事件，展开标签与折叠内容。新旧格式共用[离屏渲染](../../../apps/desktop/renderer/src/features/chat/export/componentExport.tsx)，完成图表布局后保留静态 DOM、SVG 和主题。

在完成的交互回答块上打开上下文菜单，可保存已修改的直接绑定数值、布尔值和固定选项索引，或重置参数。自由文本只在会话中使用。`Compose` 只填入空白草稿。

`<SendMessage label="分析方案" text={question} />` 让用户点击后在当前对话里发送追问。按钮仅在回答完成且可交互时出现，悬停可查看将发送的正文。表单正在重新计算、正文为空或含结构化引用、消息正在提交时不可点击。它沿用当前模型与思考设置，保留输入框的草稿、附件、Skill 和目标模式。Agent 忙碌时按普通消息排队。[发送按钮](../../../apps/desktop/renderer/src/features/chat/generative-ui/AnswerSendButton.tsx)和输入框共用[提交与回显流程](../../../apps/desktop/renderer/src/features/chat/hooks/useChatSendPresentation.ts)。

运行时环境变量 `SETSUNA_DISABLE_INTERACTIVE_ANSWERS=1` 停止协商新格式并停用脚本执行。纯展示 JSX 和旧 OpenUI 仍可阅读。更改后重启应用。相关验证使用 `pnpm test:unit packages/features/interactive-answer` 和 `pnpm test:integration interactive-answer queued-turn-inputs`。

## OpenUI 展示块

历史助手正文、工作记录中的可见回复和计划正文仍支持顶层 `openui` 和 `openui-lang` 围栏。`MarkdownRenderer.allowOpenUi` 默认关闭；思考详情、普通文档、用户消息、引用、列表及外层代码围栏中的示例不会激活组件。持久化仍使用原始消息文本和既有 SSE 链路，不新增事件或跨进程协议。

`splitOpenUiContent` 在 Markdown 修复和逐字平滑之前读取原始围栏，避免合成的结束符把未完成程序当成完整 UI。每块独立持有 OpenUI 状态；真实围栏闭合后即使整条回复仍在生成，也会启用本地交互。后续文字追加不重挂载该块；OpenUI 不参与 Markdown 离屏卸载，避免滚动丢失搜索和切换状态。离开消息导致卸载后，再打开从程序初始状态恢复。

`Input`、`TextArea` 的 DOM id 与 `FormControl` 标签关联使用稳定的块级前缀，不改写字段名或 `$` 状态绑定；不同块使用相同字段名时，标签仍聚焦本块控件，流式追加也不重置输入状态。

包含展示块的正文由 `OpenUiMarkdownDocument` 保留在同一棵 Markdown 解析树中，完成引用链接、图片引用和脚注解析后才拆分样式作用域。跨块引用、脚注编号与回链共用文档上下文，迟到的定义不会重挂载已交互的 OpenUI 块；仅末尾普通文本参与流式修复和平滑。

旧协议保留 80 个组件及子组件，包含 9 类图表、表格、卡片、图片、布局、折叠、标签页、轮播和本地输入控件。`Form`、`EditableTable` 从 schema 和组件目录中移除；没有 `toolProvider` 或 `onAction`，本地状态操作无法调用 Agent 工具或业务提交。`Query` / `Mutation`、无效、未完成及超过 100,000 字符的程序回退为代码块。模型生成指导统一使用 JSX，旧语法样例保留在[历史兼容测试](../../../apps/desktop/renderer/test/unit/features/chat/generative-ui/fixtures/)中。

组件边界记录渲染异常，包括上游默认忽略的流式异常；成功解析不会清除同一源码的失败，新源码到达后允许重试。图片、图库、图文、列表缩略图和卡片背景通过 `useWorkspaceImageSources` 复用 Markdown 的路径校验、文件确认与预览桥接，只有 HTTP(S) URL 能进入实际图片字段。主进程 `renderer-image-policy` 在页面加载前同步注册文件图片请求限制，除内置 renderer 资源外禁止直接加载本地图片，覆盖第三方内部 Markdown 等额外入口；无目录扫描或新增就绪等待。

`OpenUiBlock` 是局部 lazy / Suspense 边界，OpenUI JS、图表和 CSS 只在出现展示块时加载，不进入 runtime/main 启动链路。ThemeProvider 使用独立作用域和宿主主题 token；映射位于 `renderer-ui/openui-theme`，与独立应用的 `@setsuna/app/openui` 共用。组件目录与 ThemeProvider 统一从 `@openuidev/react-ui` 主入口导入：上游 `genui-lib` 子入口独立打包主题上下文，会使日期面板、Modal 等 body portal 丢失当前主题。Vite 仅对 `@openuidev/react-lang` 选择其同 API 的 native 入口，避开 web 入口自动挂载 devtools 和远程 CDN 加载；这不是切换应用的 React 平台。

OpenUI 的下拉菜单、日期面板及 tooltip 会 portal 到 `body`，不在 `.chat-openui` 内。`openui.css` 沿用共享控件的缩放约定：定位层抵消 `body` 的页面缩放，内容层恢复应用密度；下拉宽度和可用高度从 Radix 的视口像素换回 CSS 像素。规则仅匹配 OpenUI 的顶层 portal，日历内部已有定位容器的菜单保留自身坐标系。

旧格式的 HTML 导出只激活最终答复中完整的顶层 OpenUI 围栏，复用 `openUiMarkdownScopes` 保持跨块引用与脚注，每条消息使用独立的脚注与回链命名空间，沿用 `openUiValidation` 的完整性和无远端操作边界。`export/openUiExport` 按需加载组件，在屏幕外以程序初始状态完成真实渲染与图表布局，再保留静态 DOM、SVG、组件样式和作用域主题 token；结束后卸载根节点并清理订阅。导出目录复用展示组件，仅将分页表格改为全部行，标签页、折叠区和轮播改为完整展开，打开的 Modal 改为原地静态内容，控件冻结为初始值，不保留应用中的临时交互状态。无效程序保留源码，用户消息中的示例不激活组件；Markdown 导出保留原始 OpenUI 围栏。

验证入口：`test/unit/features/chat/generative-ui/`，覆盖消息边界、真实解析器与 Skill 示例兼容、本地交互、流式完成、错误回退和无外部动作；Markdown 现有行为继续由 `test/unit/features/chat/markdown/` 覆盖。

## Mentions 与附件

截图附件从[目标输入框](../../../apps/desktop/renderer/src/features/chat/composer/editor/chatScreenshotTarget.ts)定位草稿，再经主进程独立窗口完成截取和标注。取消、保存、复制或贴图都不会添加附件。[截图与贴图的跨进程流程](../screenshots.md#代码与进程边界)

- Workspace mention 使用明确 parser，不从渲染后的 Markdown 反推。
- `@` 同时提供当前会话打开的浏览器标签页，通过 Browser contract 序列化稳定 ID、标题和网址；候选、输入槽位和历史消息共用该引用格式。
- 侧栏会话可拖入输入框。runtime 只在采样时解析模型历史中用户显式输入的会话引用，经 `ThreadStore.listMessages` 按需读取最近记录，最多解析最近引用的五个会话并限制正文总量。引用作为外部资料参与上下文预算，不复制思考、工具结果、model-only 消息或附件，也不递归展开其中的引用；会话删除或读取失败会标记不可用。需要补读时使用独立的内置 `read_thread` 工具分页读取历史，并按需包含工具输出，不依赖内置应用构建器插件。
- 要与另一条对话协作，可从侧栏拖入目标会话，在当前消息中请助手把问题或进展发给它。后续可直接请助手继续发送或重试。对方的聊天记录会显示来源和正文，系统通知可打开收件对话。收件方可将结果发回原对话。投递与回复规则见 [对话间消息](../../core/runtime/tools-and-capabilities.md#对话间消息)。
- 文件打开仍走 main/workspace API。
- 文件选择器中的本地文件通过 preload 从 Electron `File` 提取可信路径并登记为 runtime 引用；renderer 和线程事件只保留不透明 attachment ID，不读取或复制文件字节。
- runtime 将被引用的原文件作为该 turn 的 direct-tool-only readable root 暴露给 Agent，但不会把动态附件根加入 shell sandbox plan，也不会新增写权限；文件若本来位于 workspace 或已配置的 writable root 内，仍遵循原有 workspace 权限。文件移动或删除后引用变为不可用，不会生成第二份副本。
- 原生视觉模型由 runtime 在 provider 请求边界临时读取并复验本地图片；剪贴板图片和超长粘贴生成的 TXT 写入受管 attachment store。TXT 上传要求 `.txt`、`text/plain` 与有效 UTF-8 内容一致，并沿用线程归属和工具只读访问边界。
- 已发送图片通过带 thread 归属校验的窄 bridge 按需读取并继续使用消息图片画廊预览；右键支持复制、显示目录和另存为，原始附件 ID 在 main 重新验证后使用。Base64 不进入 renderer 持久状态或线程事件。
- Thread/project 切换时迟到的引用登记或图片存储不得附加到新 composer。
- 仅附件输入也是合法输入。

## Feature tool results 与 Plugin usage

`RuntimeToolRuns` 通过 renderer Feature catalog 解析持久 tool data，并把工具名作为来源上下文传入 catalog。Artifact 的 `artifact.file@1` codec、旧数据 decoder、来源约束、稳定文件 identity、文案、样式和卡片由 `packages/features/artifact/src/renderer` 拥有，并声明为 `assistant-tail`：轮次完成前只保留普通工具历史，完成后把成品卡片放到最终回答之后；同一工作区路径重复发布时只保留最新卡片。Chat 只提供通用 result slot、去重编排、错误边界和布局，不解释 Artifact payload。

[PR 卡片](../../../packages/features/pull-requests/src/renderer/threads/PullRequestCard.tsx)同样使用 `assistant-tail`。PR Feature 校验 `read_pull_requests` 的查询结果，点击卡片后在[当前对话的右侧栏](../../features/pull-requests.md#对话中的-pr)打开详情。旧消息沿用已保存的工具结果。JSX 只提供通用交互，不读取 PR 记录或调用 PR 操作。

[UI Card](../../../packages/features/ui-card/src/renderer/) 在助手消息时间线上注册 `plugin.ui-card@1` 结果视图，要求 `RuntimeToolRun.plugin` 带有经 runtime 确认的来源，普通工具数据无法触发。Chat 从持久化的助手消息片段和工具调用重建 `正文 → 卡片 → 正文` 的顺序。卡片占据实际调用位置，先前输出的正文保持可见，后续消息片段排在卡片之后。

SSE 重连和历史加载都从持久记录还原顺序。HTML、CSS 和 JavaScript 只进入独立 origin 的页面，外层标题与插件来源由宿主显示。Chat 不执行卡片源码。[卡片清单与返回值](../../extensions/plugins/bundles.md#对话-htmlcssjs-卡片)

`plugin-usage/` 继续从 runtime thread/tool data 投影 Plugin Skill、MCP、Hook 和 resource 的使用归因；这与 Artifact 成品协议没有共享业务 owner，因此不再放在同一目录。

进行中与已完成状态使用 runtime 记录，不根据工具名称在 UI 猜测来源。

## 不变量

- Runtime event/snapshot 是 transcript 真源。
- Assistant 一轮可以有多个 segment 和 tool run。
- Active turn 的普通提交默认 queue，不默认 steer。
- 队列取回原子移除原项，重发以新 ID 进入队尾。
- Streaming UI 可丢弃并从 snapshot 恢复。
- 外部 Markdown/page/tool 内容不能升级为可信 UI 命令。
- 异步动作必须绑定 thread/composer identity。

## 测试

草稿、附件、队列与消息滚动的问题，从 [chat 界面测试](../../../apps/desktop/renderer/test/unit/features/chat) 找到对应交互。改动消息分段、顺序、取消或恢复时，同时核对[线程事件投影](../../core/contracts/threads-and-events.md)与 [Agent loop](../../core/runtime/agent-loop.md)，验证重启后的快照和流式界面得到相同结果。Feature 专用结果视图在所属包验证。
