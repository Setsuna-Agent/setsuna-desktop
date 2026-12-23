# 工作台、终端与本机服务

在[工作台](../guide/workbench.md)里打开终端、读取 Git 差异或调用其他应用时，界面提出请求，主进程校验目标后访问系统。网络代理、更新和 Windows 沙箱也需要本机服务。各功能提供自己的桥接方法，桌面宿主管理全局窗口、数据目录和运行时进程。

网页标签有独立的运行环境，另见[内置浏览器](browser.md)与[浏览器控制流程](../architecture/runtime-flows.md#内置浏览器控制)。

## 共同原生调用链

```mermaid
flowchart TD
    R["界面发起请求"] -->|调用指定方法| P["窗口 Preload"]
    P -->|固定 IPC 通道| M["主进程校验调用方和目标"]
    M -->|本机操作| N["Electron、Node 或操作系统"]
    M -->|按需请求| T["RuntimeHost 提供的操作"]
```

这条链路的约束：

- Renderer 不 import Electron/Node。宿主只注入该功能使用的具名 IPC 方法，runtime token 和供应商凭据由宿主持有。
- Preload 只暴露 contract 中的固定方法，并返回可撤销 event subscription。
- Main 对 sender、路径、URL、ID 和状态重新校验，不依赖 UI 已检查。
- IPC handler、listener、server、PTY、download 等资源必须登记到 FeatureScope。
- 需要 Agent/模型能力时，通过 typed runtime operation 或宿主 Capability 调用，不把 Agent 业务塞进 main。

## Review

源码：`packages/features/review/`，稳定 Feature ID 为 `desktop-review`。

Review 是跨四个运行面参与的完整业务闭环：

| 进程 | 职责 |
| --- | --- |
| Contracts | Agent Review target/operation/settings、Git/diff 模型、IPC bridge、runtime commit-message operation、renderer host 接缝 |
| Runtime | Agent Review prompt/只读策略/专用模型设置与 typed start operation；同时负责 commit message 的生成、归一化和 fallback |
| Main | Git root/diff/status、stage/unstage/discard、watcher、受管预览和可信 sender policy |
| Preload | `desktopReview` 固定子桥与事件 |
| Renderer | Agent Review service/模型设置，以及 Review panel、diff/file browser、Git controls、finding/preferences 和 scoped styles |

安全与一致性边界：

- Main 按 Git 根校验相对路径并以参数数组调用 Git。丢弃未跟踪内容时要明确具体文件，避免递归删除。宿主的请求校验见[原生 Git 操作](../desktop/main/native-capabilities.md#review)。
- 变更菜单的“拉取”通过 preload/Main 执行 `git pull --no-edit`，遵循仓库的 upstream、`pull.rebase` 和 `pull.ff` 配置。“拉取（变基）”与“提交和同步”的拉取步骤共用 `main/git-pull.ts`：显式保存已跟踪的本地改动，执行 `--rebase --no-autostash`，再以 `stash apply --index` 恢复暂存选择和未暂存内容；恢复成功才删除本次备份，同步随后推送。未跟踪文件留在工作区，原有 stash 不受影响。拉取失败且未进入变基时恢复本地状态；变基暂停或恢复失败时保留备份并报告恢复命令，不将未提交内容混入进行中的变基。两种拉取均保留提交消息草稿，成功或失败后刷新 Review 状态及历史。
- Branch diff 以 `merge-base(baseRef, HEAD)` 为基线，并单独合并 untracked summary。
- Diff 文件数、行数、二进制/图片预览和 untracked 大小有明确上限。
- `latest` 来源由聊天完整文件操作索引与已加载消息按工具调用 ID 合并，非 Git 工作区和分页隐藏的早期修改沿用相同摘要。索引缺省正文时，文件展开才通过宿主注入的 loader 请求 Core `/v1/threads/:id/file-changes/preview`；该接口只读取指定记录，不访问当前磁盘内容，不改变整轮撤销范围。返回的有界差异更新摘要本身，保证 finding 锚点与文件视图一致。预览缓存限制在当前摘要的操作集合内；切换会话或操作集合时失效，错误可通过重新展开重试。
- Main 的受管 preview 由 native bridge registry 生成 opaque ID，renderer 不直接获取任意本地文件 URL。
- Commit message 生成通过 Feature typed operation；Main 只提供调用接缝，不能读取 provider secret。生成接口支持请求内的 NDJSON 进度快照，复用结果 codec；Main/preload 按 requestId 将实时正文送回发起窗口，结束或失败后移除监听，断流不自动重试采样。
- 提交生成模型、提交提示词、自动解决冲突开关、冲突模型与提示词统一保存于 `desktop-review/git-settings`；Git 弹窗与“专用模型”页面投影同一文档，使用 revision 防止旧表单覆盖新配置。首次启动从旧 `commit-message-model-selection` 和 `commit-message-prompt` 文档迁移；代码审查模型仍独立。两种 Git 模型均默认跟随当前对话，提交消息在无对话模型时使用全局默认模型。
- 提交消息提示词默认使用简体中文生成标题和正文，类型前缀、scope、代码标识和路径保留原样；最近 10 条非合并提交仅用于参考格式。自定义提示词明确指定的语言优先，未指定时跟随提示词本身的主要语言。Main 读取有界历史消息，runtime 将其与 status/diff 一同视为不可信仓库数据，生成结果保留正文段落。Git 设置的 v3 迁移仅替换完整匹配的旧默认提示词，保留用户自定义内容。
- 自动解决冲突默认关闭。拉取失败或提交同步部分失败后，renderer 请求 Review typed operation；runtime 先检查开关，核对对话与面板的真实 workspace，再读取 Git 未合并文件。只有实际冲突才通过普通 turn 生命周期启动一轮可写任务，保留正常审批、事件和取消流程。任务使用专用模型，存储在独立的隐藏 side thread 中，不复制主对话内容、不进入用户对话列表。Review 在启动任务前，将工作区、操作类型和 thread ID 原子保存到 runtime 数据目录的 `review/conflict-tasks`，转录仍由 thread store 保存。启动清理跳过这些有持久索引的任务；重启前未结束的 turn 按普通恢复流程结算为取消，不静默续跑。renderer 在变更详情区复用消息流、工具与审批展示，支持停止、返回差异和重新查看；侧栏“冲突”分栏通过 typed history operation 按工作区加载持久记录并倒序展示，关闭面板或重启应用后均可重新查看，重复返回同一任务时不新增记录。记录行支持悬停按钮及右键归档，标题栏按钮归档当前工作区全部未归档记录，查看与恢复统一在设置的“归档对话”中进行；归档标记通过工作区范围内的 typed operation 写回持久索引，不删除转录、不停止任务，也不改变其隐藏线程归属。Review 同时通过设置页扩展在“归档对话”中展示跨项目冲突归档，直接读取同一索引，支持查看过程、恢复及二次确认后彻底删除；删除仅允许已归档记录，复用普通对话删除屏障与资源清理，成功后移除索引和面板缓存，不操作项目 Git 文件；恢复后同步更新变更面板缓存，不将隐藏任务恢复到普通对话列表。自动处理启动后仍保留原始拉取或同步错误及 stash 恢复命令；任务启动不代表已完成变基或恢复本地改动。项目切换不取消任务或清空记录。同一仓库只运行一个冲突处理任务。默认提示词要求保留无关工作、验证后继续 merge/rebase、区分 autostash 恢复冲突且不推送；当前对话可同时运行；开关关闭、无冲突或工作区不匹配时不启动修复，不自动重试。
- 主对话的 `/审查` 经 `/v1/features/desktop-review/threads/:threadId/reviews` 先交给对话模型。主模型说明分工后调用 `spawn_agent`，聊天中沿用普通委派的可点击任务卡片。模型只返回工具调用时，取该调用里由模型写给用户的分工说明。没有调用就不会创建子任务。
- 审查命令只授权一次只读委派，关闭自动协作也无需再次确认。审查范围和专用模型由本轮审查请求确定。普通委派和工具审批规则保持不变。
- 子代理每发现一个有证据的问题就调用 `send_input` 发给主对话。首条汇报会唤醒等待中的主模型，后续汇报在采样间隙送达。主模型对照代码核查，子代理结束后只汇总确认的问题。中止审查也会取消仍在运行的审查子代理。侧边对话、已有子线程和协作功能不可用时沿用当前线程审查。
- 历史审查支持编辑重发。通用 regenerate 根据持久化消息的 `inputKind` 保留 review task，调用 `ReviewControl.prepare` 用编辑后的请求生成审查 prompt、只读策略与当前专用模型；在更新原消息、截断后续历史之前完成模型和附件校验。模型输入原位替换为完整审查 prompt，转录保留用户编辑的文字，不重复插入用户消息，也不改写对话模型绑定。
- Feature 生成完整的审查 prompt、developer policy 和模型选择后，才通过窄 `ReviewRuntimeHost.startTurn` 交给 Core。Core 保留通用 turn/event 真源和只检查、不修改代码的工具范围，不解释 Review target。用户明确选择完全访问时，审查 shell 沿用该权限并在 OS 沙箱外执行；其他权限模式仍强制只读沙箱。完全访问下“不修改代码”由审查提示词和工具范围约束，shell 不具有 OS 层的写入隔离。
- 审查优先跟随原始用户请求的回复语言，界面语言仅作兜底；中文审查策略使用中文，并约束进度说明、工具前后说明及最终结果。中途的“立即发送”补充在同一 review turn 的下一采样检查点生效，可调整回复语言，但不改变审查的只检查、不修改代码约束。
- 子代理使用专用 Review 模型，未指定时沿用对话模型。主对话用自己的模型核查，两边按各自模型的上下文预算采样和压缩。超出预算时先生成交接摘要并持久化压缩事件，保留本轮原始请求和近期工具结果，再继续审查。兼容入口仍在当前线程使用专用 Review 模型，不改变对话模型绑定。
- 旧 REST、SWE `review/start`、AppServer `review_model` 与根配置中的 `taskModels.review` 是兼容入口；它们只映射到 Feature control/settings，不维护第二份审查策略或模型配置。
- 兼容读取不依赖 Review settings 健康状态；兼容写入若同时修改 Review 与 Core 配置会在落盘前被拒绝，调用方应拆成两个请求。

Workspace 宿主决定 panel、当前 project 和导航；Review Feature 决定 review state、Git 操作和具体视图。

审查、工作区变更与提交历史共用 `desktop-review-panel__sections` 作为纵向虚拟滚动视口。宿主注入的 `ReviewFileDocument` 以嵌入模式复用 `WorkspaceMarkdownPreview`，让外层面板持有滚动；独立文件预览仍持有自己的滚动容器。嵌入文档不能保留内层 `overflow: auto` 与 `overscroll-behavior: contain`，否则即使自身没有滚动范围，也会阻断滚轮向外层传递，出现只能拖动外层滚动条的情况。

## Terminal

源码：`packages/features/terminal/`

Terminal 拥有 PTY session、固定 IPC、preload bridge、xterm pane、恢复 buffer 和标题推导。Main 内部的 session store 使用 `node-pty` 管理 open/attach/write/read/resize/restart/close。

关键规则：

- Cwd 必须是存在目录；有 workspace 时使用 workspace root，否则使用安全默认目录。
- Shell 按平台选择，环境由 main composition 注入，包含 GUI 启动补齐的 PATH 和 Network Proxy 的 terminal 路由。
- Session ID 由 Main 生成，renderer 不能指定任意系统进程。
- `open` 只准备 session；renderer 接好双向数据、完成历史输出解析并测出有效行列数后才 `attach` 启动 shell，避免 Windows 首屏在默认尺寸下生成后被小视口的清行指令抹掉。重复 attach 复用进程，重复尺寸不触发 PTY resize；Windows backend/build 信息经 session contract 传给 xterm，启用对应的重排规则。
- Output event 带递增 sequence 和有界恢复 buffer；renderer 先订阅并暂存实时事件，待 read 返回后合并、按 sequence 排序去重，再继续实时消费。Read 不清空 Main 缓存，避免面板卸载后的过期响应取走恢复数据；卸载时停止订阅并忽略未完成的 read 响应。
- Renderer 恢复 buffer 保存起始行列数以及按执行顺序记录的 output/resize；xterm 的异步写入完成后才执行后续 resize，重新挂载时按原网格序列回放，再适配当前容器。只有解析完成回调触发后才将输出归入历史，回放历史时屏蔽重复协议回复。卸载时将进行中的写入、排队输出和 PTY 网格单独保留为待解析尾部，恢复后正常发送首次协议回复；丢弃未执行的容器适配，避免清屏或快速切换面板丢失滚动历史。
- 关闭 window、Feature scope 或 app 时必须撤销 handler 并关闭全部 PTY。
- 输入是 PTY 字节流，不经过 shell 字符串拼接；“打开 session”与 Agent 的 `exec` 工具是不同安全面。
- Vite 将 `@xterm/xterm` 的运行时入口精确解析到同版本 CommonJS 构建，CSS 子路径保持原样。6.0.0 的预压缩 ESM 经生产构建优化后会在 Vim 的 DECRQM 模式查询中抛出 `ReferenceError`，卡住输出解析；终端构建测试必须执行实际 Vite 产物，仅测源码或开发模式无法覆盖此故障。

Terminal 没有 runtime entry：用户可见终端属于 Electron main 管理的本机交互，不应绕路进入 Agent runtime。

环境卡片右上角的快捷操作由 Terminal Feature 的 `renderer/actions/` 持有。名称、多行命令、图标、适用平台和最近选择保存在本机 localStorage 的 `setsuna.desktop.terminal.actions.v1:<projectId>`；同项目的对话和工作树共用配置，临时工作区按其独立 ID 隔离。配置在卡片挂载后读取，跨窗口通过 storage 事件同步；保存失败保留表单，损坏的数据不会被空配置覆盖。菜单只选择操作，工具栏按用户配置的图标运行当前操作；没有适用于当前平台的操作时隐藏运行入口。

操作菜单在环境卡片左侧展开并与卡片顶部对齐，宿主通过 `menuAnchorRef` 提供卡片边界；仅在菜单打开时测量和跟随尺寸变化，保留按钮的键盘触发与焦点行为。

添加操作使用紧凑弹窗，图标选择器以网格提供运行、调试、构建、部署、终端、数据库等 24 种常用图标，含义通过 tooltip 和 aria-label 表达。弹窗与菜单都可打开「设置 → 工作树」中对应项目的「环境」页。弹窗中的未保存字段会交给设置页的单项编辑弹窗继续编辑。标题右侧可添加操作。点击操作行可编辑名称、图标、脚本和适用平台。保存、删除都检查打开编辑器时的原始配置，冲突或写入失败会保留编辑器。环境配置按需读取。

宿主仅负责在当前对话工作目录新建底部终端标签。显式运行通过 `terminal.open` 的可选 `TerminalCommand` 传入名称和命令，Main 校验输入并要求明确的工作目录；创建和恢复普通终端不携带命令。命令在首次 `attach` 时由系统 shell 执行，macOS 使用交互 shell 求值后保留新提示符，Windows 使用 `cmd /K` 和临时 UTF-8 批处理文件保留多行结构，文件在退出、关闭或启动失败时释放。命令不会以逐行键盘输入发送给已有进程；重复 attach、重启 shell、切换对话和应用恢复均不会自动重跑。动作名称用于终端标签，失败反馈沿用 Toast，终端输出和用户输入继续经过原有 PTY 链路。

## 工作树

「设置 → 工作树」列出项目。项目详情按顺序展示工作树、环境和仓库规则。工作树列表展示项目主 Git 仓库的可用工作树，并提供新建入口。点击某个工作树的「新建对话」会打开新对话首页并预选该工作树，发送首条消息时才创建对话。每行的更多菜单提供打开目录和移除操作。在新对话的「工作位置」也可选用应用或 Git 创建的检出。

「仓库规则」为当前项目设置工作树根目录、创建前获取远程更新、自动归档、保留数量和手动移除确认。旧版配置首次读取时会把当时各项目生效的值转为该项目的独立规则。根目录变更适用于该项目之后的新建和恢复。启用获取远程更新时，先运行 `git fetch --all`，再从当前检出生成工作副本。

环境名称和脚本在输入停顿后自动保存。规则开关和目录选择立即保存，手动输入的根目录和保留数量在按回车、移开焦点或离页时提交。新建、移除和恢复工作树会等待当前项目的设置写入成功。

自动归档默认关闭。开启后，应用在创建工作树及保存规则后检查各项目的保留数量。超过上限时按创建顺序优先处理较旧的应用托管工作树。处理中会保留未归档对话使用的工作树，以及仍有本地改动或本地专有文件的工作树。对于可以归档的工作树，应用会在移除目录前保留 Git 提交和工作树标识。可从项目工作树列表中的「已归档」恢复，并继续使用原先关联的对话。

手动移除默认需要确认。确认包括删除检出目录中的 Git 忽略文件。Git 会拒绝移除有本地改动、未跟踪文件或锁定的检出。Setsuna 也会保护已注册项目目录、运行中的对话、后台 Shell 占用的目录及没有分支或标签保存的 detached HEAD。在工作树或其子目录打开的内置终端会阻止移除和归档，清理期间也无法从该目录新开终端。有进行中的 Git 操作（如变基或 cherry-pick）的工作树会保留，以便继续或中止操作。索引中的 `assume-unchanged` 和本地仍有文件的 `skip-worktree` 条目可能隐藏修改，手动移除和自动归档都会保留这些工作树。成功移除后会保留 Git 分支和对话记录。在原路径重新创建的 Git 工作树拥有独立的对话绑定。

选中项目后进入「环境」可编辑名称、脚本和快捷操作。编辑器可以切换初始化与清理脚本，以及默认、macOS 和 Windows 版本。平台脚本优先使用平台配置，随后回退到默认。macOS 使用 `sh`，Windows 使用 PowerShell。初始化脚本在新检出的项目目录内执行，成功后才发布工作树和保存关联对话。选用现有工作树时直接使用该目录。清理脚本在移除前于工作树的项目目录执行，执行失败时保留检出。`SETSUNA_SOURCE_PATH` 指向来源项目目录，`SETSUNA_WORKTREE_PATH` 指向脚本执行的工作树目录。

## Network Proxy

源码：`packages/features/network-proxy/`

Network Proxy 拥有代理配置、credential reference、受保护 loopback relay、Browser session 路由、Node fetch dispatcher、IPC/preload bridge 和设置 UI。它只有 main/preload/renderer entry；runtime 通过 native bridge 请求 Main Feature 解析路由。

普通配置只保存凭据引用，Main 持有上游代理密码。Browser、runtime 及使用代理的 Feature 通过受保护的 loopback relay 或窄路由接口访问网络。删除代理前，runtime 先检查模型服务是否还引用它，再由 Main 删除。初始化或读取凭据失败时停止路由，用户仍可打开设置修复。Renderer 在状态更改后丢弃迟到的旧查询。

变更 TLS、认证或路由时，对照[变更扩散图](../architecture/change-map.md)检查模型请求、终端、更新和沙箱出口。

## Updater

源码：`packages/features/updater/`

Updater 拥有 release metadata、asset 选择、下载源、checksum 校验、安装/打开行为、IPC/preload bridge、设置页和顶栏提示。宿主只注入 app version、repository、下载/data 路径、proxy-aware fetch、主窗口和界面语言，并决定何时 `start/stop`。

以下是安装版检查到新版本后，选择和校验安装包的正常路径。下载失败或摘要不符时，当前文件不能用于安装。具体操作见[安装更新](../guide/installation.md#安装更新)。

```mermaid
flowchart TD
    A["检查版本并匹配系统和架构"] --> B{"本机已有校验通过的安装包吗"}
    B -->|有| D["安装包已就绪"]
    B -->|没有| C["下载并核对 SHA-256"]
    C -->|通过| D
    D -->|Windows| E["再次校验并打开安装程序"]
    D -->|macOS ZIP| F["确认重启安装，校验并准备原生更新"]
    D -->|macOS DMG| G["手动安装"]
```

更新器优先读取最新正式 Release 的 `update.json`，按版本、平台和架构选择安装包。使用自定义下载源且清单请求失败时，版本和摘要改从 GitHub 官方 Releases API 获取。安装包从用户所选下载源获取，通过官方 SHA-256 校验后才进入就绪状态。切换源会取消当前请求。发布步骤见[构建与发布](../development/build-and-release.md#release-下载清单)。

重启后的后台检查先按发布清单校验下载目录中的同版本安装包。摘要匹配时从 `available` 直接恢复到 `downloaded`，文件缺失或摘要变化时才进入 `downloading`。Windows 打开安装程序前会再次校验文件。

打包版默认自动检查与下载。开发环境可手动检查版本；启用 `SETSUNA_DESKTOP_ENABLE_UPDATES=1` 才会开放自动检查、下载和安装。Renderer 分别通过 `canCheckForUpdates` 和 `canUpdate` 判断可用操作，实际下载和安装由 Main 执行。

macOS 优先下载同架构 ZIP，清单中该架构只有 DMG 时提供手动安装。
用户点击「重启安装」后再次校验本地 ZIP，经仅绑定 loopback、随机路径的临时 feed 交给 Electron
`autoUpdater` / Squirrel.Mac。原生签名验证和 staging 完成后，宿主先关闭窗口：未保存文件可选择返回保存或明确放弃；
取消关闭会恢复为更新就绪，runtime 和 renderer 服务保持可用。只有全部窗口确认关闭后才停止 runtime 并调用原生安装，
避免 Squirrel 提前接管退出后被 `beforeunload` 卡住。若关闭后的停机或原生安装失败，宿主会重新打开应用。
临时 feed 在完成、失败、超时和退出时关闭；准备失败不会触发退出。互联网下载仍走既有代理与下载源。
窗口关闭阶段暂缓通常的 main Feature shutdown，避免销毁仍在执行的 updater；renderer 服务只在实际 unload 时释放。

应用必须先通过 DMG 安装到可写位置，并使用同一 Developer ID 签名。未签名旧版本或尚未包含原生更新逻辑的版本
需要手动安装一次新版 DMG，此后才可使用原生自动更新。

## Windows Sandbox

[Windows Sandbox Feature](../../packages/features/windows-sandbox/) 只在 Windows 显示设置页。Main 校验[原生 sidecar](../../native/windows-sandbox/)，负责需要提权的安装、修复和卸载。Renderer 只能读取状态和请求固定操作。Runtime 通过 `ShellSandboxProvider` 使用隔离能力，平台无关的契约可在其他系统编译。

执行前必须确认 sidecar、文件 ACL、curl 信任快照和认证网关。无法校验这些条件，或代理无法绑定已校验的 DNS 结果时，执行会被拒绝。具体的文件权限和受控网络出口见 [Windows 原生沙箱](../designs/current/windows-native-sandbox.md)。

## Workspace Apps

源码：`packages/features/workspace-apps/`

Workspace Apps 拥有 IDE/系统应用检测、结构化启动参数、preload bridge、打开方式菜单、图标和偏好。它支持 VS Code/Cursor、JetBrains、Finder/Explorer、Terminal 等平台应用，但 renderer 只传稳定 app ID、workspace root、相对文件路径和可选行号。

HTML/HTM 文件的打开方式还会显示已安装的 Microsoft Edge、Safari（macOS）、Google Chrome 和 Firefox。浏览器使用规范化文件 URL，不拼接代码行号；浏览器偏好只适用于 HTML，项目和其他文件回退到可用的普通应用。浏览器检测沿用按项目加载应用列表的链路，不加入启动就绪等待。

关键规则：

- Main 根据平台重新检测 app，并规范化 workspace/file path。
- Renderer 只传结构化参数；终端打开文件由 Main 构造固定编辑命令，路径必须按目标 shell 转义，不接收任意命令。
- 应用不存在、已移动、路径无效或启动失败要返回明确结果。
- Renderer Feature 拥有图标和「打开方式」菜单。对话菜单与文件右键菜单通过宿主 adapter 使用同一套应用列表和偏好。
- Main 和 renderer 将它列为 required；preload 静态提供 `workspaceApps` 子桥。打开工作区及文件无需 runtime entry。

Terminal 打开文件时启动 Vim 并传入绝对文件路径和可选行号，项目级入口仍打开项目目录。macOS 用固定 AppleScript 向新 Terminal 会话发送已转义的命令；Windows 使用 PATH 中的 `vim.exe`，通过 Windows Terminal 或独立 PowerShell 窗口运行，路径放入 UTF-16LE 编码的 PowerShell 命令以避开 cmd 展开和 Terminal 分号解析。Windows 未找到 Vim 时返回现有操作错误反馈，不降级为仅打开目录。启动命令只在用户点击时构造。

## 修改原生 Feature 的检查表

1. 能力是否应该属于已有 Feature，而不是加到通用 `desktop-ipc.ts`？
2. Contract 是否只暴露结构化输入和最小结果？
3. Main 是否重新校验 sender、路径、URL、ID、平台和当前状态？
4. 凭据、runtime token 和原生句柄是否保留在可信进程？若显示或传递路径，执行操作的进程是否重新验证目标？
5. 所有 handler/listener/process/server 是否跟随 FeatureScope 或 app shutdown？
6. macOS、Windows 的路径、shell、app bundle、installer 和 GUI PATH 是否分别考虑？
7. 数据迁移/restore/update 等 destructive 或不可逆动作是否有 staging、校验、取消和恢复语义？
