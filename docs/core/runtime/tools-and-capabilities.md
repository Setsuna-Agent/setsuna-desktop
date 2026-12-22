# 工具、审批与扩展能力

源码：

- `packages/desktop-runtime/src/loop/tools/`
- `packages/desktop-runtime/src/adapters/tool/`
- `packages/desktop-runtime/src/adapters/{mcp,skill,plugin,search}/`
- `packages/desktop-runtime/src/hooks/`
- `packages/desktop-runtime/src/security/`

工具层把模型 tool call 转成受控本地能力。Schema、路由、预览、审批、权限、执行、输出和事件必须在一条链路中完成。

## ToolHost port

`ports/tool-host.ts` 定义：

- Tool definitions。
- System prompt。
- Runtime profile。
- Preview。
- Approval requirement。
- Execute。
- Output delta。
- External context。
- Turn cleanup。
- Sandbox attempt。

ToolHost 不直接发布 React UI；它返回结构化结果，由 tool executor 写 toolRun events。

## CompositeToolHost

例如让模型核对仓库中的一个问题和外部服务里的记录，可能同时用到本地文件和 MCP。工具宿主负责把不同来源的调用交给对应的执行者。[从一个例子看审批与结果返回](../../architecture/feature-flows.md#工具从哪里来什么时候真正执行)

一次工具调用经过两次选择。首先，[runtime 工厂](../../../packages/desktop-runtime/src/runtime/runtime-factory.ts) 把会话读写、本地文件与 shell、已启用的插件和各 Feature 工具装入同一个 `CompositeToolHost`。随后，[工具路由](#tool-routerts) 按本轮的权限和已加载的工具定义决定模型能看到什么。

排查工具缺失时，先检查提供它的组件。会话读取由 `ThreadReadToolHost` 直接提供；设计工具需要 Design Feature 绑定到 `DesignToolHost`；MCP 的连接与工具目录由 MCP Feature 提供，经 `McpToolHostAdapter` 接入。新增工具时还要检查名称是否和现有工具冲突，以及是否实现预览、审批和取消清理。

## 内置会话读取

`ThreadReadToolHost` 提供常驻只读工具 `read_thread`，通过注入的 `ThreadStore.listMessages`
分页读取指定会话，不依赖项目、插件安装或 runtime HTTP API。参数为 `thread_id`、可选
`before` 和 `limit`；默认读取最近 20 条存储记录，上限 100，返回 `next_before` 供向前翻页。
分页游标沿用存储位置。默认跳过空页，`page_by: "visible"` 按符合条件的消息数填充。
`view` 支持默认对话、用户输入和最终答复（`final`）、失败工具（`failures`）和成功文件修改（`files`）。后三种默认按可见条数分页。
每次最多扫描五个存储页，连续隐藏记录超过上限时仍应按 `next_before` 续读。

结果只投影正文、消息状态和工具调用；`include_tool_results` 可按需包含工具输出。
内部提示词、model-only 消息、思考、附件与模型诊断不会复制到目标会话。
正文过滤与会话引用上下文共用同一个 helper，输出标记为外部资料，沿用通用工具结果预算与分页机制。
引用附带的最近正文足够时直接使用，需要补读时调用 `read_thread`；内置应用构建器的
`read_runtime_api` 保留在应用开发的数据/API 检查场景。

## 对话间消息

内置 `send_thread_message` 让已有的普通会话通过 runtime 邮箱交换文字。发送时使用当前轮次用户引用的 `thread_id`。用户追问或重试时可沿用最近一次明确引用的收件人，每轮可向每个收件人发送一条。接收方使用 `reply_to` 回复原发件人，每条来信可回复一次。收件人和可回复的消息 ID 来自持久化输入，发送和回复各有稳定的投递 ID。

`mailbox.delivered` 持久化后，目标记录立即显示正文与来源。普通或目标轮次可在下一次采样接收；空闲会话启动只读轮次，可读取上下文并回复。暂时无法接收时消息进入邮箱，当前轮次正常结束或用户继续对话时可处理。邮箱消费随协作模型记录落盘，压缩历史后仍按消费状态去重。工具授权以用户输入及运行时权限为准。系统通知由 Notifications Feature 异步发送。

## Loop tool pipeline

### `tool-router.ts`

每步从 `ToolHost` 获取目录，先应用任务级 `allowTool` 与 `visibleToModel: false` 过滤。
模型根据任务选择目录所用语言的短关键词或完整工具名，`search_tools` 检索工具名、来源、描述与参数名。
可以传入 `search_tools({query: "pull request", source: "GitHub", readOnly: true})`。
`source` 精确指定服务或插件的 ID、名称，`local` 只查本地工具。检索器不翻译动词、不解析句式，也不从名称推断读写属性。

只读筛选由 `readOnly: true` 显式开启。服务声明的 `source.readOnlyHint` 优先，本地工具沿用运行时的只读策略。
已声明可写的工具不进入只读候选，属性未知的集成仅供预览。筛选只影响发现，实际执行仍检查目录、路径、权限和审批。
`load: false` 只预览。完整名称或唯一且充分匹配的候选可以加载。多个匹配时，即使设置 `load: true` 或 `limit: 1`
也不选择第一项。模型根据 `previewOnly`、工具说明与读写标注选定工具，用完整名称和所需的过滤条件再次检索。

`loaded` 记录本次新增名称。当前轮跨 router 重建和上下文压缩保留已加载名称。
下一轮从当前模型可回放的历史恢复，包含仍在窗口内的 `run_code` 子调用。每步按实时权限和最新定义重新生成声明。

- 桌面运行时的顶层工具列表不随检索或选择插件增长。定义在首次选择插件的输入旁或整批搜索结果之后出现一次。
  MCP 使用说明按激活顺序分配预算，不拆开并行工具调用与回执。
- Pi 明确支持会话内增量声明时，适配器将当前步骤的授权定义转为原生工具。采样与原生压缩共用同一快照。
  其他协议保留 `<deferred_tool>` 消息，模型通过 `run_code` 调用 `print(await tools[NAME](args))`。
  已获准且参数已知的工具也能直接在 `run_code` 内使用。没有程序运行器的宿主继续直接下发工具定义。
- 最近 64 个线程保留首次采样的工具、来源和 Skill 目录快照。后来启用的能力可通过 `search_tools`、`list_skills` 即时发现。
  插件、应用页面和 Skill 正文在原输入有效、内容相同且能力仍可用时保持原位置。本轮选择优先分配正文预算。
  历史选择不授予权限，也不作为当前目标的验收条件。

撤权、切换模型或配置、压缩、重启、淘汰缓存都可能改变前缀。对比请求时需同时核对完整工具定义、系统提示与历史消息。
供应商实际命中量以 [`model.usage` 诊断](./context-and-environment.md) 为准。

runtime 还追加用于读取超限结果的 `read_tool_result`；工具是否需要审批、能否并行
以及输出上限仍由 runtime profile 和 orchestrator 决定。

`RuntimeToolDefinition.source` 携带当前 MCP 的真实 server key、显示名和说明；router
在权限过滤后关联已安装插件，扩展工具则使用 runtime profile 中的插件归属。
`search_tools` 提供有长度上限的来源摘要，搜索同时匹配插件名、来源描述和参数字段。
这些元数据只服务于发现和上下文，不随完整工具 schema 重复发送。
使用规则由 runtime 单独提供：涉及已列出的集成时先发现相关工具，再判断能力是否不可用；
资源列表不替代工具搜索。每步重新取得目录和插件关联，已撤销的能力不会因先前加载而保留。

MCP 的 `tools/list` 故障只随相关搜索返回 `diagnostics`。资源和模板枚举分别返回能力状态。
模型只读取名称、URI、类型与简短用途，客户端保留原始元数据。连接短时记住明确的拒绝、方法不支持和限流。
优先采用 HTTP 状态和 RPC 错误码，不用正文中的请求编号推断状态。限流时优先采用服务提供的 `Retry-After` 或 RPC 重试秒数。
重连或服务发出工具变更通知后重新发现，取消不会记为失败。

`search_text` 和工作区搜索共用 `WorkspaceSearchEngine`。按 `path` 限定范围，`context_lines` 最多五行，
`include_enclosing_symbol` 可在前 24 行查找可能的外层声明，结果以 `~` 标记。该提示基于缩进和声明语法。
在 `run_code` 中读取 `data.matches`，无匹配时为空数组。每项包含 `path`、`line`、`column`、`snippet` 和 `snippetStartColumn`。
列号从 1 开始，按 UTF-16 代码单元计算。长行保留命中点附近约 320 个字符，命中在片段中的下标为 `column - snippetStartColumn`。
可选的 `enclosingSymbol` 包含声明行号和文本，找不到时省略。
可用 shell 时也可用 `rg` 和 `rg --files`。缺少沙箱 shell 的内部只读任务另有 `find_files`。

模型侧说明区分文件发现与目录列举：`rg --files` 搭配 `-g` 定位源码，直接子目录或空目录
可用目录工具；只有确认 rg 缺失或无法启动时才回退。两个 shell 入口的命令参数说明保持一致。
环境声明为 `cmd.exe` 时额外说明 CMD 语法、双引号、独立命令分开调用，以及如何避免
误用 `ls`、`head`、`tail`、分号和通配符路径。此指导不改写或拦截模型生成的命令。

命令搜索遵循 rg 原生忽略规则，`.setsunaignore` 等额外规则通过 `--ignore-file`
传入；输出由通用 shell 预算和 `read_tool_result` 控制。共享的 literal/rg 参数解析
只识别明确的搜索命令：runtime 据此区分搜索词与路径，renderer 生成搜索摘要并保留
命令终端详情。未知选项、重定向、动态表达式或复合命令不参与展示分类；权限和审批
仍由 exec policy、风险检查及 OS sandbox 独立执行。

明确的单条 rg 命令退出码为 1 且没有错误诊断时，runtime 返回正常空结果并保留原始
退出码；聊天终端以 runtime 的成功状态为准。复合命令、搜索错误、超时和取消仍按原有失败语义处理。

### `tool-orchestrator-policy.ts`

保存不依赖事件发布或审批等待的纯策略与参数转换：

- Runtime approval policy。
- Permission profile。
- File mutation。
- Network access。
- Shell risk。
- Persistent approval。
- External context。

### `tool-approval-lifecycle.ts`

统一执行 `create → approval.requested → wait → approval.resolved`。轮次在等待期间取消时，由这一层解析 pending approval，并且只发布一次 cancellation resolution。

普通工具审批、`request_permissions`、network retry 和 sandbox retry 不再各自维护一套 wait/cancel/publish 流程。

### `tool-approval-coordinator.ts`

集中处理：

- Approval requirement 与 PermissionRequest hook。
- Session、turn 和 persistent grant 复用。
- Exec/network policy amendment 持久化。
- Network 与 sandbox retry 的授权决策。

它不执行工具，也不发布工具终态。

### `tool-retry-strategy.ts`

处理 network、sandbox readable-root 和 sandbox bypass 的决策及二次执行。它只接收 output delta 发布能力，并返回 `success/error/rejected` outcome，不能发布工具 terminal event。

窄 readable-root 重试只有再次收到 `sandbox_denied` 时才能升级为 bypass；持久 network deny 不会再次审批或执行。

### `tool-orchestrator.ts`

按统一顺序执行 preview → hook → approval coordinator → tool，并把可重试错误交给 retry strategy。它是 post-process、PostToolUse、output delta flush 和唯一 terminal event 的 owner。

所有 fallible success-side work 与 output delta publish 都必须先完成，之后才能发布 terminal event；strategy 返回成功后发生的后处理错误，也从同一个 terminal 出口结束。

用户选择「立即发送」后，尚未开始的调用会在执行前检查新输入，审批返回、重试及 `run_code` 内的工具调用也会检查。
正在等待的执行审批会由系统撤销。结构化表单和 MCP 提问继续等待答复。
被跳过的调用仍返回对应的工具结果，下一次采样接收用户纠正。普通排队消息不拦截调用，已经执行的操作不会自动撤销。

只读工具可以在安全条件下批处理；mutation 不能与依赖相同 workspace 状态的操作无序并行。

### `runtime-tool-call-executor.ts`

连接 AgentLoop 和 orchestrator：

- 发布 tool run events。
- 处理 image asset。
- 收集 result。
- 写模型可见 tool message。
- 触发 hooks。
- 协调 collaboration/goal tools。

### `runtime-user-shell-runner.ts`

处理用户显式 shell action，与模型 tool call 共享环境和 policy，但有独立调用入口。

### 程序化工具调用

`run_code({ code })` 在按需创建的 Worker/QuickJS WASM 中执行 JavaScript，通过 `tools.NAME(args)`
复用上述 executor、审批、hooks 和结果过滤。普通工具调用保持可用；嵌套调用仍写事件与
transcript-only 消息，只有 `text` / `print` / `console.log` 输出回到模型，附件沿用现有资产链路。
`ALL_TOOLS` 提供允许目录，`store/load` 显式保留线程内 JSON，普通变量不跨次保留。
生成压缩摘要时只从模型可见的工具消息提取结果正文。界面预览仅用于显示，嵌套调用的原始输出不会借此进入摘要。

命令返回的 `data` 包含状态、进程 ID、退出码、信号、两路输出及截断计数。运行中 `terminationReason` 为 `null`。
结束后先检查 `terminationReason`，再检查 `exitCode`。普通退出为 `exit`，外部信号为 `signal`，超时为 `timeout`，主动停止为 `stopped`。
进程可能捕获信号并以 0 退出。普通非零退出和超时仍记录失败，程序可直接读取回执。
取消当前调用会中断等待，下一轮可以读取上轮已取消进程的 `cancelled` 回执。
`list_shell_processes` 的 `data.processes` 提供状态快照。停止工具和空输入续读共用同一份未读输出。
独立无匹配搜索另有 `noMatches`。工具故障或拒绝继续抛异常。超出 Worker 预算时先省略较大的输出流，
用 `omittedBytes` 标记缺失量，结果有 `result_id` 时可分页补读。范围读文件的 `text` 保留原始换行，`content` 保留带行号的展示正文。

捕获工具异常时，可从 `error.data` 读取已知冲突或限流信息。文件冲突包含 `reason`、`applied` 和 `recovery`。
多处匹配时，`editIndex` 为从 0 开始的替换项下标，`candidateLines` 给出原文件前两处行号。
内置网络搜索的 HTTP 429 在 `error.data` 返回 `service`、`capability`、`status: "rate_limited"` 和
`httpStatus: 429`，有可靠等待时间时附带 `retryAfterSeconds`，不会自动重试。

程序支持 UTF-8 的 `TextEncoder` 和 `TextDecoder`、`atob`、`btoa` 与 `createZip()`。
归档通过 `add(path, textOrBytes)` 添加条目，`toBytes()` 返回字节。单个归档最多 512 项，内容和成品各限 8 MiB。
仅当当前目录允许 `write_file` 时提供 `files.writeText(path, text)`、`files.writeBytes(name, bytes)` 和 `zip.save(name)`。
三者都经过 `write_file` 的调用与审批流程。文本写入沿用完整读取要求，二进制写入仅可在当前工作区根目录独占新建文件。
二进制内容独立于工具参数传递，回执只返回路径和字节数。

仅当当前目录允许 `design_asset` 时，Worker 才向工具程序暴露 `createCanvas`。首次绘图时加载原生 Canvas 2D 模块。
QuickJS 通过允许的绘图方法和 RGBA 缓冲区操作 Worker 内部的画布。导出时 PNG 单独随嵌套调用传递，
事件和审批参数保留操作和文件名。设计宿主检查当前稿件与写权限后才将字节交给图片导入流程。
普通工具参数仍限制在 256 KiB 内，画布脚本和只读 MCP 无此绘图入口。

`ToolCallScheduler` 为普通只读批次和程序提供最多六个并发槽，独占操作形成队列屏障。
审批始终检查 hook/extension 改写后的实际参数，不能把并发预判当作最终批准。
程序里一起提交的调用共享采样步骤；观察步骤由 Worker 在结果交给 QuickJS 后推进，并随调用发送，
宿主执行完成或队列串行化不能提前推进它。结果返回后的调用才进入新观察步骤，因此
`await 读取 → 覆盖` 可使用已读内容，`Promise.all([读取, 覆盖])` 仍不能绕过整文件覆盖保护。
隔离、限额、取消与 Code Mode 后续协议见 [Harness 执行与验收](../../designs/current/harness-execution.md)。

## PC Local Tools

目录：`adapters/tool/pc-local/`

稳定 facade：`pc-local-tool-host.ts` / `pc-local-tools.ts`。

职责拆分：

| 文件组 | 内容 |
| --- | --- |
| `*-definitions.ts` / `*-arguments.ts` | Schema 与参数 normalize |
| `*-paths.ts` / `*-secure-read.ts` | Workspace 路径与读取 |
| `*-file-observation.ts` | 实际读取记录与整文件覆盖校验 |
| `*-files.ts` | 文件查找与读取 |
| `*-file-mutations.ts` | 解析目标、预览、冲突判断与实际写入 |
| `*-file-transaction.ts` | Staging、backup、rename、rollback |
| `*-patch.ts` / `*-diff.ts` | Apply patch 与 diff |
| `*-shell-policy.ts` | Shell risk/allow policy |
| `*-shell-process.ts` | Foreground/background process |
| `*-mcp.ts` / `*-memory.ts` | 兼容工具入口 |
| `*-prompt.ts` | Tool system instructions |
| `*-constants.ts` / `*-utils.ts` | 共享边界 |

### 并发修改同一文件

同一个 runtime 内，文件工具、编辑器保存和聊天卡片的撤销/重做共用[按实际路径排队的协调器](../../../packages/desktop-runtime/src/adapters/workspace/workspace-file-coordinator.ts)。多文件操作一次确定所有目标，包含移动目的地，按固定顺序获取队列。不同文件可并行。预览完成后释放队列，等待模型和审批时不占用文件。执行时重新校验目标，在队列内读取当前内容、计算差异、提交或回滚。排队中取消的操作不得落盘。

- 自动执行的 `edit` 和仅更新已有文本的 `apply_patch` 会核对已读原文、预览和磁盘版本。版本变化后，只有原区块仍能精确且唯一定位，并且重新计算得到相同的修改时才写入。已完整实现的同一修改返回未写入，不重复生成撤销记录。`append_file` 以最新内容为起点。
- 整文件覆盖、新建、删除和移动保留严格预览校验。需要审批的写入始终绑定审批时的预览，变化后返回 `preview_changed`。一批操作中任一目标冲突，整批不写入。
- `FILE_EDIT_CONFLICT` 向模型返回冲突路径、原因、来源、是否已应用及恢复动作。仅当最近一次写入的内容哈希匹配时才标记对话来源，不返回另一个对话的标识或内容。模型需要重新读取相关原文，或根据新预览重新请求审批。
- Shell 和外部程序不受进程内队列控制。Shell 返回时检查本轮最近读取的少量文件，发现变化就提示模型重新读取。写入时仍会校验磁盘快照，事务无法阻止外部进程在系统调用之间改写文件。

### 文件写入规则

- 现有文件的定向修改优先使用 `edit`。同一文件可通过 `edits: [{ old_string, new_string }]` 一次提交多处替换；所有条目在同一份原文中唯一定位，重叠或任一匹配失败时整批拒绝，全部通过后再由现有文件事务写入。新增、删除、移动组合或更适合补丁表达的修改使用 `apply_patch`，不因涉及多个文件而强制改用补丁。
- `edit` 仅在匹配时统一 LF/CRLF/CR，替换内容沿用原文件首个换行符的风格，未修改区域与 BOM 原样保留；不忽略缩进、尾部空白或归一化代码字符。旧的顶层 `old_string` / `new_string`（含 `old_text` / `new_text` 别名和 `replace_all`）仍可执行，但不能与 `edits` 混用。参数缺失不能隐式变成删除；流式参数未完整到达前只暴露目标路径，不生成差异预览。
- `apply_patch` 通过 JSON 的 `patch` 字符串接收补丁。`@@` 区块允许只有上下文，这些原文仍须匹配并推进后续查找位置；完全没有正文的区块会被拒绝。`*** End of File` 要求区块原文匹配文件末尾。格式错误包含归一化补丁正文中的行号（不计 heredoc 包装）。
- `*** Add File` 正文缺少 `+` 时按新增内容原样接收，保留缩进、空行和 SQL 注释；流式计数与完整预览使用相同规则。补丁控制标记仍须合法，正文中的字面量标记必须加 `+`。`*** Update File` 继续严格校验增删/上下文前缀，不推测修改方向；整份补丁验证通过后才写入。
- 补丁正文按字面应用，工具不补全省略代码，也不做语言语法或业务正确性验证。工具说明要求用独立 `@@` 跳过未改区域，不能用 `...` 或占位注释代替；只有 `-` 行会删除。模型完成一组代码修改后应检查差异或源码，并运行项目的定向检查；匹配失败时先核对原文与区块顺序。
- 区块匹配失败会区分上下文缺失、原文位于已推进的游标之前（顺序颠倒或重叠）、原文不在要求的文件末尾；不会自动重排区块或放宽锚点。
- 文件修改成功的模型消息包含路径、增删行数、新旧行号范围及有界差异片段，独立于 UI preview；整文件删除保留摘要，片段优先展示现有文件修改，并在各文件间分配总额度，截断时标记省略并要求按需读取。它只确认实际写入，不代表语法或业务检查通过。后续依赖修改使用新位置；结构修改需核对函数或章节边界。
- `write_file` 覆盖现有文件前要求本轮 `read_file` 无范围、未截断的完整读取，并以内容哈希确认当前文件仍与读到的内容一致。预览不建立读取记录；所有文件修改都会使对应记录失效。新建文件和精确文本编辑不要求完整读取。读取记录不替代上下文：压缩后仍需按需重新查看相关区域。
- 模型采样构建器为每次请求创建宿主持有的 `samplingStepId`，同一响应中的串行/并行工具及执行重试共享该标识。完整读取记录其所属批次，仅后续采样生成的覆盖请求可使用；同批次读取以及批次不明的记录不能为模型覆盖授权。重复读取相同内容保留较早的有效批次，读到新内容则记录当前批次；非模型直接工具调用保持原有读取校验。
- 工具的失败或拒绝必须以错误状态写入模型可见的 tool 消息，供供应商适配层映射 `isError`；UI 的执行完成事件不能替代这个结果。PostToolUse 的检查失败沿相同链路反馈，已完成的文件写入不会因此自动回滚。
- `write_file` 和 `append_file` 成功时仅回传变更摘要，精确编辑和补丁另附有限的差异片段。Review 继续使用工具事件中的完整差异。
- 流式 `tool.preview` 只表示计划中的修改。文件路径集合不变时不重复持久化浮动 diff 计数；完整差异由 `tool.started` / `tool.completed` 接管。

写入前按实际权限验证可写根和符号链接解析后的目标。文件事务在同目录暂存和备份，再用 rename 提交；失败时回滚。直接文件工具的可读根还可以包含已授权的单个附件。[路径校验](../../../packages/desktop-runtime/src/adapters/tool/pc-local/pc-local-tool-paths.ts) · [附件读取范围](context-and-environment.md#attachments)

Git 检查默认通过 shell 执行，模型工具目录不再提供单独的 status/log/show/diff 包装。
优先查询状态、文件列表和统计，再按路径或 revision 读取需要的 patch。

Shell 的 `max_output_tokens` 控制本次模型可见预算，默认和策略上限为 8k tokens，
最小请求为 256 tokens；超限文本经 hooks/extensions 处理后由统一结果层保存，再返回
首尾摘要和 `result_id`。`read_tool_result` 可按范围恢复已保存内容。
未超限但至少约 1024 token 的中型结果也保存引用，供后续按需回读。
存储失败时仍发布已限长的工具结果。分页读取直接返回已保存的内容。

进程输出在调用之间保留未读内容（共享 16 MiB UTF-8 硬上限），每次轮询取走本次内容，
不重复返回旧正文。仅诊断尾部使用较小缓冲，供沙箱错误识别和进程统计使用。收集硬上限
导致的丢失会在结果开头明确提示，存储硬上限导致的丢失由 `locally_truncated` 标记。
Shell 结果的 `data` 只保留进程元数据与失败诊断，不包含 `content` / `display` 正文副本；
完成事件和会话快照仅持有有界预览，超限正文通过统一结果存储分页读取。

带有 Core 任务只读标记的检查轮次可使用 shell 检查 Git；该标记强制宿主使用无写入、
无网络的沙箱，不继承可写授权，也不通过失败重试扩大权限。
缺少可用 OS 沙箱的环境在只读任务中用 `git_inspect` 替代 shell 执行入口。
该工具直接启动 Git，仅接受 status/diff/log/show 的结构化参数和工作区路径，
禁用可执行 helpers、可选 index 写入与网络协议；输出共用 16 MiB 收集上限和结果分页，
普通任务仍只提供 shell Git 路径。

子代理不额外附加只读标记，工具访问、沙箱和审批设置与父任务采用相同的运行时配置；
仅当所选权限或任务指令要求只读时，才按对应边界执行。

## Shell 与 network

工作区 Node.js/Python/uv 工具链由 `packages/features/workspace-dependencies/` 纵向拥有：contracts 定义包源、状态、typed operations 与 `workspace-dependencies.control` Capability，runtime 负责发现、下载、校验、原子安装和缓存。`PcLocalToolHost` 只在 runtime composition 中绑定该窄 Capability；Feature 不可用时 shell 仍可使用宿主 PATH，不在通用 ToolHost 内复制一套安装逻辑。

Windows 原生 shell provider 由 `packages/features/windows-sandbox/src/runtime` 拥有，并在 runtime composition 中绑定到通用 `ShellSandboxProvider` port。`PcLocalToolHost` 只消费 background command、capability、control root、sandbox-only 网络环境、curl 环境补丁和 request writer；Windows sidecar 探测、环境变量与请求协议不进入 Core adapter。

Windows 按实际执行计划的 provider 分流：`bypass` 通过 `managedCommand` 使用原生 `run-managed` 入口，继承宿主用户桌面；`windows-native` 保持私有桌面隔离。两条路径都由不可 breakaway 的 Job 管理整棵进程树，并通过句柄监督 runtime 与 Electron main。根命令退出不会提前关闭仍有后代的 Job；托管启动不可用时明确失败，不退回无 Job 的宿主 shell。`persist` 只控制跨回合生命周期，不控制窗口是否可见。详细约束与验收见 [Windows 原生沙箱](../../designs/current/windows-native-sandbox.md#宿主执行桌面与进程生命周期)。

受限 shell 的 OS sandbox 是写入完整性与网络出口边界，不作为宿主文件的读取保密边界。macOS Seatbelt 与 Windows provider 都允许命令读取宿主账户原本可读、且工具链正常启动所需的文件；写入仍限于 workspace、显式 writable roots 与每次执行的临时目录，工作区 `.git` / `.agents` / `.codex` 等元数据继续只读，网络继续服从 sandbox policy。macOS 仍强制执行显式 `deniedRoots` 与 `deniedGlobPatterns`；直接文件工具则继续受 effective readable roots 约束，不能借 shell 绕过用户声明的敏感路径规则。

交互模式会把执行前已知的 shell 权限不足（例如 `git add` 写入 `.git`）合并进首次命令审批，明确说明本次命令需要无沙箱执行。批准结果携带该次执行授权，PC host 同时调整这条命令的权限预检和 OS sandbox；不会修改全局配置、其他工具或后续命令的默认权限。拒绝时不执行；无需确认但仍受限的模式不会自动提升权限。

`security/shell-command-analysis.ts`：

- 解析 command structure。
- 识别可复用允许规则。
- 避免把复杂 pipeline/subshell 错当简单 command。

`security/network-approval-policy.ts`：

- 识别 HTTP/HTTPS/SOCKS/TCP 等网络意图。
- 从 shell/tool 参数提取目标。
- 生成与 environment 绑定的 approval key。

`file-system-policy.ts`：

- 识别 mutation tool。
- 保护 workspace metadata。
- 生成 path/permission/project 维度 approval key。

Policy 评估失败应保守，不因解析器“不认识”就默认安全。

## Background shell

当新旧入口同时可用时，模型看到 `exec_command` 和 `write_stdin`。历史调用的 `run_shell_command`、
`read_shell_process`、`write_shell_process` 仍按原权限路由。只读轮次保留独立的 `read_shell_process`。
在 `write_stdin` 中省略字符即可轮询。写入字符时同时指定 `yield_time_ms`，本次调用会一并返回等待期间的输出和进程状态。

`PcLocalToolHost` 同时实现 `BackgroundShellProcessManager`：

- 按 thread/project 记录进程。
- 有界输出与 sequence。
- Thread-scoped 与全局 list、按 thread/process 归属 terminate API。
- Turn cleanup 决定保留或终止。
- Runtime shutdown 终止全部。

Runtime Activity Feature 通过自己的 typed operations 为 Chat 提供 thread-scoped 后台进程投影，并聚合全局生命周期元数据。两个视图都不直接连接 pty，也不暴露原始 shell 输出。

Shell 命令通过 `persist: true` 显式保留为后台进程，跨轮次运行，不设置命令超时或存活期限；旧调用中的 `timeout`、`timeout_ms`、`persist_ttl_ms` 不会终止后台进程。用户可通过运行中心或 `terminate_shell_process` 停止它，runtime 关闭时仍会清理进程。`yield_time_ms` 只决定何时返回工具调用，不限制进程运行时间。已退出后台进程的输出暂留 30 分钟供读取，这项清理不会影响活着的进程。

未设置 `persist` 的前台命令默认超时为 2 分钟，模型可通过 `timeout`（或 `exec_command` 的 `timeout_ms`）指定最长 1 小时；任务结束时仍清理本轮在运行的临时进程。
异步命令结束后释放进程和计时器，内存中最多保留 30 分钟的终态，最多 128 条和 32 MiB 未读输出。
按线程及工作区隔离，刷新进程列表不会消费输出。工具和运行中心停止进程后仍保留终态。
取消一次续读不会终止原有的后台服务。重复读取可确认同一退出状态，日志仅交付一次。过期后先核对副作用再决定是否执行。

## Structured user input

`UserInputToolHost` 暴露 `request_user_input`：

- Text、multiline、number、boolean、single/multi-select。
- 每个字段对应一道独立问题。`message` 说明提问原因，`label` 写题目，`options` 只列具体选项。
- 内置提问卡片提供可填写的「其他」。普通选择仍返回选项 ID 或 ID 数组。自填单选返回 `{ other: string }`，自填多选返回 `{ selected: string[], other: string }`。自填内容不能为空，在多选中计为一项。插件和 MCP 的枚举仍限于原选项。
- 自管理 approval lifecycle，避免 strict policy 再套一层 generic approval。
- 可选 60–240 秒 auto resolution。
- 超时只使用字段显式 default。
- Schema 可写事件，用户答案不写 approval event。
- 答案只随 normal tool result 进入线程。
- UI 与 runtime 双重字段校验。
- 禁止索取密码、API key 或 token。

模型提问统一使用此内置工具，不依赖插件安装。旧版 `question` 内置插件从目录摘要隐藏，在按需读取扩展/工具目录时通过正常卸载事务退役，同时停止 worker 并清理安装记录；启动读取市场摘要不等待这项卸载。只处理明确来自内置市场或可验证旧内置来源的副本，保留同名本地及仓库插件。插件自身的通用 `ctx.ui.confirm/select/input` API 继续保留。

运行时退出会结算原轮次，直接调用和 `run_code` 内发起的待答表单都保留原请求 ID 和选项。重启后可提交或跳过，原来的倒计时结束。原表单结果和续轮队列项在同一事务保存。线程空闲时，队列从队首继续发送。用户主动停止时会取消提问。

重启后提交的回答也经过 `PostToolUse` 和 `tool.after`。模型可见的结果沿用首次限长和 `read_tool_result` 分页回读。并发重试同一份回答只保存一份原文、排入一次续轮。已取消的表单或与已保存回答冲突的提交会返回冲突。

## Browser

`packages/features/browser` 的 `BrowserRuntimeTools` 通过 Feature-owned `BrowserControlPort`：

- Tabs/snapshot/click/type/scroll/key/navigate/wait。
- Snapshot/result 标记 external context。
- Click/type/危险 key 返回 approval requirement。
- Runtime 不接触 Electron/CDP。

中央 `BrowserToolHost` 只把该服务适配到通用 `ToolHost`，不拥有 Browser schema、审批或输出预算。

详见 [main 浏览器](../../features/browser.md)。

## Artifact

主对话画布的 `design_export` 支持将已提交的可见顶层画板按指定顺序导出为 PPTX。
使用 `format:"pptx"` 和 `action:"artifact"` 时，`path` 只接受工作区根目录下的新文件名。
模型收到路径、页数和字节数，可用 `publish_artifact` 交付。超过 22 MiB 时用 `action:"save"` 打开系统保存对话框。

`packages/features/artifact` 纵向拥有 `publish_artifact` 的工具定义、system prompt、工作区选择规则、MIME 映射、持久结果协议和 renderer 卡片。runtime composition 注入 `artifact.workspace-files`，Feature 只通过该窄 Capability 获取 workspace 状态并检查已存在文件；真实路径约束仍由 workspace store 执行。

[工作区成品预览](../../../packages/desktop-runtime/src/adapters/artifact-preview/artifact-preview.ts)由 PC 本地文件工具提供。通过 `search_tools` 加载 `artifact_preview`，传入 `path` 和可选的 `pages`，页码从 1 开始，默认取前 9 页。当前工作区以外的路径和超过 32 MiB 的文件会被拒绝。读取不产生整文件覆盖权限。

预览时才启动独立 Worker。它接收已验证的文件字节，按需加载 Office 解析器，返回 PPTX、DOCX 的拼图、PNG/JPEG/WebP 缩略图或 XLSX 所选工作表的行样本。视觉结果沿用工具图片附件通道。非视觉模型收到文档页数或图片尺寸，不应据此宣称已做视觉验收。预览不执行宏或重算公式，不保证与 Office 桌面软件排版一致。PDF 暂由桌面阅读器预览。

中央 `ArtifactToolHost` 与 Browser、Memory 的 adapter 一样，只把 Feature 提供的 `artifact.runtime-tools` 转成通用 `ToolHost`，激活前不暴露工具，composition dispose 后解除绑定。新结果使用 `artifact.file@1` envelope；Feature 自己保留旧 `{ artifact }` 数据的 decoder，聊天 Core 不再按工具名称提取或解释 payload。

renderer 通过只读 tool-result catalog 渲染卡片。打开文件和创建本地预览由 composition 注入 `artifact.renderer-host`；打开内置浏览器的动态页面动作通过 Feature navigation boundary 传入，Feature renderer 不直接访问 preload bridge。

## Web search

`plugins/web-search` 可执行 Bundle 提供 `web_search`：

- 工具 schema、输入校验、Tavily keyless 协议、结果归一化和格式化都位于 Bundle 的 `extension/` 内，runtime 不再包含搜索专用 ToolHost 或 client。
- `ExtensionToolHost` 根据受控 marketplace manifest 保留稳定的 `web_search` 名称；卸载后 worker 和工具立即从模型能力面消失。
- 从 1.2.3 开始，插件自行返回结构化限流回执。仅市场安装的 1.1.0、1.2.1 和 1.2.2 走
  [旧版适配](../../../packages/desktop-runtime/src/extensions/legacy-web-search.ts)。单次调用仅发出一个请求且收到 HTTP 429 后抛错时，
  适配器才从响应体或 `Retry-After` 头提取重试时间。停止支持这批旧包时一并移除适配器。
- Bundle 通过通用 `ctx.network.request` 访问精确 allowlist origin，不读取或保存 API key；匿名额度由外部服务限流，不保证无限调用。
- host-managed HTTP 请求复用 runtime 的系统代理链路，并支持 turn cancel、30 秒超时和 512 KiB 响应上限。
- 只接收有界的 HTTP(S) 标题、URL、摘要和发布时间，去重后最多返回 10 条。
- 查询和结果都会发送或来自外部搜索服务；返回内容统一标记为 external context，模型必须把标题和摘要视为不可信输入，并引用来源 URL。

## MCP

工具执行通过 `McpToolHostAdapter` 交给已绑定的 MCP 服务。协议征询由宿主接入现有审批与事件链；工具返回和远端资源按外部不可信内容处理。连接、认证和 SDK 异常由 [MCP Feature](../../features/mcp.md)负责；setup 不主动连接，退出时随 scope 关闭连接。

## Skills

采样和工具共用同一份 Skill registry。提示词没有列出的已启用 Skill 仍可由 `list_skills` 找到，`read_skill` 按内容版本分页，版本变化时从开头重读。创建、修改或删除沿 registry 与来源的写入权限执行。[Skill 指南](../../extensions/skills/README.md)说明注入、分页和编辑的具体规则。

## Plugins

模型发起 `configure_plugin` 时，审批绑定当前内容。批准后才把该版本交给标准安装事务，不能拿旧审批放行新的 Bundle。要宣称工具或界面操作可用，还应通过单独授权的 `verify_plugin` 运行实际 handler。安装、资源所有权及卸载回滚见 [Plugin Bundle](../../extensions/plugins/bundles.md)。

## First-party Plugin tools

所有 Plugin 工具都由受信 Node worker 从 Bundle 注册，runtime 不再按 Plugin ID 注册专用 ToolHost。工具 schema、输入校验和面向模型的结果语义必须位于 Bundle；卸载后 worker 与工具一起消失。声明 `ui` 的工具可以返回 `plugin.ui-card@1`，runtime 会绑定真实 Plugin 来源并在持久化前校验 HTML/CSS/JS 与 JSON 数据，Renderer 只在隔离 iframe 中执行卡片脚本。

宿主只提供无法安全放进 worker 的窄能力：

- `web-search` 使用通用 allowlist network bridge，Bundle 自己实现 Tavily 协议和结果格式。
- `openai-image-generation` 使用 marketplace 专用 image-generation bridge；Bundle 实现 `generate_image`，host 只处理私有配置、代理、二进制校验、受管 asset 和 workspace 写入。
- `openai-vision-recognition` 使用 marketplace 专用 vision-recognition bridge；Bundle 实现 `analyze_image`，`packages/features/vision-recognition` 拥有模型选择、识别 use case、健康状态和 typed operations，desktop runtime adapter 只提供 provider/model 调用、usage、Plugin 来源校验与 thread 附件安全读取。

私有 bridge 能力在安装阶段限制为应用内置 marketplace 来源，worker 只收到调用结果，不会获得 API key、provider 配置、本地附件路径或原始运行环境。

## Memory 与 workspace images

- Memory Feature：拥有 `remember_memory` / `recall_memory` 的定义、prompt、策略与执行；`MemoryToolHost` 只把通用 ToolHost 调用转发给已绑定的 `memory.control`。
- `WorkspaceImageToolHost`：读取 workspace 内受支持图片。

Memory 写入带 thread/turn 来源，PC-local host 不再保存第二份 Memory 工具实现。图片路径必须基于当前 `RuntimeEnvironment`；成品发布边界见上面的 Artifact 章节。

## Hooks

`src/hooks/` 支持事件：

- SessionStart。
- UserPromptSubmit。
- PreToolUse / PostToolUse。
- PermissionRequest。
- PreCompact / PostCompact。
- Stop。
- Subagent start/stop 等兼容事件。

`runtime-hooks.ts`：

- 从 config/project/plugin 发现 hooks。
- 匹配 event/tool/cwd。
- 计算 command hash 和 trust status。
- 编排 command 执行与 Hook 生命周期事件。

`runtime-hook-command.ts` / `runtime-hook-node-environment.ts`：

- 首次执行可信 Hook 时按需准备私有 `node` 入口，始终调用应用内置 Node，不依赖宿主安装或工作区工具链。
- 只为 Hook 子进程前置私有 PATH；入口准备在进程内复用，不参与 runtime 启动就绪，不做版本探测或下载。
- Windows PowerShell 的输入、输出统一为 UTF-8；stdout/stderr 按流解码，保留跨数据块的中文字符。
- 执行超时、取消、环境准备失败与输出收集。

`runtime-hook-output.ts`：

- 解析 JSON/legacy 输出。
- 拒绝不支持的 universal/specific 字段。
- 生成 canonical hash。

`runtime-hook-management.ts` 是管理面 owner：

- 向 Plugin Management Feature 提供不含 config key/source path 的 renderer projection，Plugin Hook 命令同时被隐藏。
- 用 opaque management ID 和当前 hash 校验启停、信任与旧版独立 Hook 删除，避免迟到页面状态修改已变化的命令。
- 串行写入 Hook config，并在删除 handler 后重排相邻 state key。
- 为旧 REST 与 SWE `hooks/list` 保留同源的兼容 query。

Plugin Hook 默认不可信；用户信任绑定当前 command hash，命令变化后需要重新确认。

Hook output 是外部输入，不能直接修改任意 runtime state。Coordinator 只接受对应事件允许的结构化 outcome。

## 修改/新增工具

1. 选择现有 host 或定义新窄 host。
2. 定义 schema 和稳定 tool name。
3. 说明 system prompt 与 external context。
4. 实现 preview。
5. 定义 approval/permission/network/sandbox。
6. 支持 cancel、timeout、output limit 和 cleanup。
7. 通过 factory 组装。
8. 涉及 UI 时更新 toolRun contract、投影与 renderer。
9. 按工具的风险选择验证位置，例如在宿主验证权限决定，在 Agent loop 验证取消和最终事件顺序。[测试编写规范](../../development/writing-tests.md)

排查权限判断可从[安全策略用例](../../../packages/desktop-runtime/test/security/)入手。若单独调用 host 正常、模型却一直等待，沿 [Agent loop 工具执行集成场景](../../../packages/desktop-runtime/test/integration/agent-loop/tool-execution.test.ts)核对审批解除、取消和终态事件的顺序。
