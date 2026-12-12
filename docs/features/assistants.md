# 助理与 QQ 连接器

`packages/features/assistants` 拥有助理身份、助理会话归属、项目任务关联、定时消息和消息回报。Core 仍拥有线程、执行、队列、审批和线程事件；项目表单不保存 Bot 配置。

## 绑定 QQ 机器人

1. 在 QQ 开放平台创建机器人、配置相应的平台权限，选择 WebSocket 连接方式。
2. 在首页创建或编辑助理，在「QQ 机器人」中填写 AppID 和 AppSecret，启用连接。同一 AppID 只能绑定一个助理，同时只能在一台设备或一个机器人程序中启用。换机前先停用旧连接，聊天记录和任务不会随连接迁移。
3. 从 QQ 发一条私聊消息，或在群里 @ 机器人。在桌面助理对话的授权卡片允许该来源，之后它就可以使用助理已获授权的项目。在编辑表单中可以查看或移除已有来源。

一般审批可以从原 QQ 来源答复；复杂权限请求和 MCP elicitation 需要回到 Setsuna Desktop 处理。

## 产品入口与对象

在首页「新会话」下方点击助理，或按 `Cmd/Ctrl+4`，可以打开同一条助理对话。右键入口可创建、编辑或删除助理。一个助理的桌面消息、全部已授权的 QQ 私聊和群聊共享这条线程与记忆。QQ 来源决定回信发给谁，不会隔开聊天上下文。

- **对话与模型。** 聊天显示消息与助理回复，工具调用和自动压缩在后台进行。通过 `+` 或 `/` 可随消息附加文件、插件和 Skill。聊天沿用助理配置的模型与思考强度；新派发的任务保存当时的配置，后续改配置、排队或重启不会改变已接收任务。
- **任务与提醒。** 信息面板显示最近的任务和提醒，合计最多 5 项，置顶优先。点击任务可回到原项目对话处理文件和审批。重命名或删除已结束任务只修改任务记录，进行中的任务无法删除。提醒详情显示内容、下一次执行时间，并可定位到已执行的轮次；删除提醒会取消尚未发出的 QQ 消息，聊天记录保留。
- **旧会话恢复。** 旧版本为各 QQ 来源分别创建的会话会在后台归并。Runtime 更新任务归属，逐条导入缺少的消息与压缩记忆，然后用 `mergedInto` 归档原记录。繁忙时稍后重试，旧入口仍指向原助理。删除助理会清理其历史备份，项目工作对话保留。

### QQ 设置和连接排查

- 悬停或聚焦信息面板中的助理头像可查看连接错误。「QQ 机器人」的「接入说明」提供开放平台与官方指南链接。Setsuna 无法自动检测其他设备是否占用了同一 AppID。
- AppSecret 单独保存在本机密钥存储中，留空保留原值。查看或复制时才读取明文，关闭编辑器即释放；普通快照和模型上下文均不包含密钥。
- 尚未允许的私聊或群 @ 只触发授权提示。重复投递同一消息不会重复回复或启动助理。按提示中的昵称或来源编号在桌面找到对应请求。QQ 群数量与发送配额由平台决定。
- 「Markdown 回复」默认开启，使用 `msg_type: 2` 和 `markdown.content`。关闭后使用 `msg_type: 0` 和 `content` 发送纯文本；下一条消息立即使用新设置，无需重连。[QQ 官方 Markdown 消息说明](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/type/markdown.html)

## 设置和取消提醒

在想收到提醒的 QQ 私聊或群聊里对助理说「每个工作日上午九点提醒我核对发布清单」。确认它返回的下次执行时间和本机时区。在桌面端创建的提醒只在助理对话中回复。需要改时间或暂停时，在原来源提出要求，或在桌面助理中管理。

应用需要保持运行且电脑处于唤醒状态。恢复后，错过多次的重复提醒会合并成一次。收不到消息时，先检查机器人是否启用、来源是否仍获授权、下一次执行时间以及最近的发送结果。更换 AppID 会影响原来的提醒。

## 纵向调用链

```text
首页助理入口 / AssistantConversation / 复用 ChatRouteAdapter 和环境信息面板
  -> typed Feature operation / 普通线程 startTurn
  -> AssistantsRuntime + AssistantToolHost
  -> AssistantTools -> AssistantAccess -> AssistantTaskCoordinator
  -> AssistantsRuntimeHost -> Core 项目线程 / AgentLoop / 原有审批
  -> 持久线程事件 -> 任务账本 -> 独立报告轮次
  -> 助理会话 -> QQ delivery outbox -> 官方 QQ OpenAPI
```

查任务为什么没有启动，先看[项目授权](../../packages/features/assistants/src/runtime/access.ts)和[任务排队与恢复](../../packages/features/assistants/src/runtime/tasks.ts)。任务已经完成但 QQ 没收到结果，沿[待发送回报](../../packages/features/assistants/src/runtime/deliveries.ts)检查收件来源、回执和退避。

[QQ 连接器](../../packages/features/assistants/src/runtime/qq/)管理 AppAccessToken、WebSocket 心跳与重连。群消息兼容 `GROUP_AT_MESSAGE_CREATE` 和 `GROUP_MESSAGE_CREATE`，后一种只有 `mentions.is_you` 明确为真才会触发助理。

## 执行与恢复约定

助理只获得明确的编排工具：列授权项目、检索/读取历史、派发/查询/补充/取消任务、回答关联的审批或输入请求。助理会话的独占工具目录同时限制模型下发和真实执行；即使 Feature 未加载或已卸载，持久会话归属也使桌面文件、shell、动态工具、协作和 Goal 入口保持关闭。

新建工作对话采用项目默认 Skill，优先使用助理配置的模型与强度；未配置助理模型时沿用项目默认模型。续接保留原对话配置。同一工作目录的助理任务串行，同一对话使用 Core 原有队列；显式并行创建 Git worktree。任务关系、执行配置、提交 `clientId` 和提交意图先落盘，再调用 `startTurn`。恢复时按 `clientId` 查询 Core 中的输入和轮次；不因丢失响应重新执行。无法证实已提交的意图标为中断，而非冒险重放。

任务属于助理，桌面和已授权 QQ 来源可接续同一项工作；其他助理不能查询或控制它。项目访问、任务控制、历史读取和结果回传重新检查授权。授权撤销不会自动回滚已执行的文件修改；尚未提交的等待任务不能继续启动，未发送的任务结果也不能继续回传。

报告只由排队转运行、新审批/输入及终态等有依据的事件触发，不转发每个工具日志或虚构百分比。短时间事件合并，全部写入助理的共享会话；需要回传 QQ 的报告按发起来源分别发送。助理当前忙时延后，报告使用自己的轮次，避免借用另一条交流的 QQ 接收方。报告 ID 稳定，Core 的持久 mailbox 回执支持重试去重。

Feature 账本位于 `dataDir/features/assistants/state.json`，采用串行事务与临时文件替换；线程正文和工具记录仍只保存在 Core 线程存储。启动只加载账本，旧记录导入、任务对账、补交和 QQ 连接在后台进行；关闭后不允许迟到恢复重新连接。导入仅在相关线程没有运行、取消清理或待提交修改时取得短期独占权；繁忙时退后重试，大历史按批让出事件循环，不等待它才能提供 runtime 核心服务。

QQ 的回复先记录 outbox，再跟踪对应轮次结束。发送失败只重试回报，不重新启动助理或项目任务。长文本逐块发送，已确认块落盘后不再重发；QQ 成功响应与本地写入之间的进程崩溃仍存在分布式发送的重复窗口，不承诺端到端 exactly-once。错误 `40034100` / HTTP 429 至少退避一分钟；没有本机人为设置的群主动消息数量上限，最终可用性仍以平台授权和接口响应为准。

QQ 消息 ID 按平台提供的非空字符串完整保存，不套用本地 ID 的长度上限；群消息 ID 可能超过 128 个字符。收件记录、任务来源和回复关联使用同一校验，重启恢复不得截断或因较长 ID 导致整个助理 Feature 加载失败。

## 定时消息

用户在 QQ 中说“每天早上九点给我发消息”时，助理通过 `assistant_manage_reminder` 保存提醒，成功后才确认下一次执行时间。工具支持查询、创建、修改、暂停、恢复和取消；查询同时返回本机时间、时区及最近 QQ 发送结果，不能在接口失败时宣称已经送达。单次、分钟间隔、每天、工作日、每周和自定义星期使用 Automation contracts 中相同的日历 codec、工具 schema 和计算函数，不创建系统 cron 或后台 sleep。

提醒把 QQ 收件方、群内发起者及 Bot AppID 保存为来源，后续消息自动回到原私聊或群聊，不复用创建请求的过期 `msg_id`。QQ 来源只能查询和管理自己发起的提醒，桌面可管理此助理的全部提醒；来源撤销、QQ 停用或 AppID 更换会阻止执行和补发。桌面创建的提醒只在助理聊天中产生回复。

每五秒在后台检查到期项，助理当前忙时保留预约，空闲后在同一全局聊天启动独立 mailbox 轮次，并沿用助理模型和推理强度。执行前持久化预约 ID 与本次指令，Core 的持久 mailbox 回执可找回已接受的轮次，覆盖 Core 已执行但 Feature 尚未保存回执的崩溃窗口。重复请求相同来源、内容和日历规则时复用现存启用提醒；同一提醒不重叠执行，定时轮次也不能再次创建一份提醒。修改尚未接受的预约会替换旧计划，排队中的到期检查重新核对执行时间。

调度仅在 Setsuna Desktop runtime 运行且电脑未休眠时执行，不提供关机唤醒或云端调度。恢复后，错过多次的重复提醒合并成一次，下一次重新计算到未来；已预约的一次性提醒仍可执行。暂停和取消会撤销尚未发出的 QQ 消息，恢复从未来时间开始。QQ 发送失败沿用 outbox 退避，只重发消息，不再生成同一次内容；平台权限和频控仍以真实接口响应为准。

提醒预约、QQ 连接和恢复均在后台启动，挂起或失败不会挡住 runtime health 和核心会话列表；维护期间不预约，关闭后迟到结果不再登记新回报。执行沿用助理的编排工具边界，涉及项目操作仍通过项目任务和原有审批，不借用 Automation 的完全访问执行权限。

## 本地验证

```bash
corepack pnpm@7.33.7 run test:unit packages/features/assistants/test
corepack pnpm@7.33.7 run test:integration packages/desktop-runtime/test/integration/agent-loop/assistant-isolation.test.ts
corepack pnpm@7.33.7 run test:integration packages/desktop-runtime/test/integration/runtime-server/assistant-reminders.test.ts packages/desktop-runtime/test/integration/assistants-startup.test.ts
```

这些用例使用真实 Feature 存储、Core AgentLoop 和 SQLite，模型、QQ 网络与密钥存储由测试替代。验证账号连通、群授权和实际送达时，需要用自己的机器人完成[绑定 QQ 机器人](#绑定-qq-机器人)中的三步。
