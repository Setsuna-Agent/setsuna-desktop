# Runtime 存储

[存储适配器](../../../packages/desktop-runtime/src/adapters/store/)按数据用途拆分。线程的持久事件是重建对话的依据。其他存储负责配置、资源或独立业务记录，不能绕过事件直接修改对话快照。

| 遇到的问题 | 从哪里查 |
| --- | --- |
| 找不到原来的数据，或迁移中断 | [数据根选择](../../architecture/data-and-security.md#数据根) · [迁移恢复](../../desktop/main/data-root.md#pending-与崩溃恢复) |
| 重启后对话缺失、重复或不能打开 | [数据库版本](#数据库版本与恢复顺序) · [检查点与事件尾](#append) · [启动读取范围](#启动时需要读取哪些数据) · [旧 JSON](#legacy-json-import) |
| 模型设置、MCP 凭据与插件设置存在哪里 | [配置与凭据](#config-与-secrets) · [MCP](#mcp) · [插件](#skill-与-plugin) |
| 文件、生成图片、工具结果的保留期 | [附件](#attachments) · [生成图片](#generated-images) · [工具输出](#工具输出) |
| 要查用量、模型请求耗时或某条调试记录 | [用量](#usage) · [模型耗时日志](#模型耗时日志) · [临时追踪](#debug-trace) |

## 数据布局

[Runtime 工厂](../../../packages/desktop-runtime/src/runtime/runtime-factory.ts)把所选数据根下的 `runtime/` 作为存储目录。下面列出常见文件和目录。部分内容只在首次使用时创建。

```text
runtime/
├── config.json
├── secrets.json
├── features/                # Feature 设置、业务状态和缓存
├── secrets/                 # versioned Feature secrets
├── projects.json
├── mcp.json
├── skills.json
├── plugins.json
├── user-skills/
├── plugin-skill-overrides/
├── plugins/
├── plugin-repositories/     # marketplace cache
├── plugin-app-projects/     # React 应用的项目副本与编译缓存
├── attachments/
├── generated-images/
├── tool-results/            # 超长工具输出的索引与文件
├── tool-approvals.json
├── rules/default.rules
├── pc-local-policies/
├── memories/
├── logs/model-latency.jsonl
├── usage.jsonl
├── threads.sqlite
├── threads/                 # legacy import source
├── worktrees/               # managed workspace forks
├── workspace-dependencies/  # managed toolchains and package cache
└── temporary-workspace/
```

`features/` 下还包括独立业务文件。例如[助理状态](../../../packages/features/assistants/src/runtime/state-store.ts)在 `features/assistants/state.json`，[自动化任务](../../../packages/features/automation/src/runtime/store.ts)在 `features/automation/tasks.json`，[设计字体](../../../packages/features/design/src/runtime/design-font-store.ts)在 `features/design/fonts/`，[模型目录缓存](../../../packages/features/model-provider/src/runtime/feature.ts)在 `features/model-provider/catalog-cache/`。这些文件各有自己的读写与恢复路径。

需要判断迁移是否检验或重写某个文件时，查[迁移清单](../../../apps/desktop/main/src/data-root/manifest.ts)和[路径重写规则](../../../apps/desktop/main/src/data-root/relocate.ts)。手工移动单个 JSON 文件可能破坏索引、关联资源和凭据版本之间的对应关系。

## JSON 基础

### `json-file.ts`

为小型 store 提供：

- JSON 读取。
- 缺失/default。
- 临时文件 + rename 原子写入。
- 错误保留上下文。

Store 自己负责 schema normalize，不能把任意 parsed object 直接当 contract state。

### `file-state-coordinator.ts`

串行化同一文件的状态读写，避免多个 async mutation 基于旧 snapshot 互相覆盖。

### `storage-file-name.ts` / `security/runtime-id.ts`

把 runtime ID 规范化为安全文件名，拒绝路径分隔符和逃逸。用户/模型给出的 ID 不能直接拼路径。

## Config 与 secrets

### `file-config-store.ts`

[配置存储](../../../packages/desktop-runtime/src/adapters/store/file-config-store.ts)当前写入的 `schemaVersion` 为 7。旧配置按原版本依次处理网络访问、访问模式、供应商代理路由、审批审查与请求批准语义的变化。它负责以下内容。

- Config defaults/normalize/save。
- Provider、models、task models。
- Approval、permission、style、global prompt、feature flags。
- Hooks 与 desktop/runtime settings。
- 对外 state 脱敏。
- Global prompt 等字段长度限制。

`config.json` 不保存 provider key；`secrets.json` 保存 provider API key 等 runtime 凭据，写入后尝试 `chmod 0600`，内容未经过 OS 加密。MCP 等使用 main credential vault 的凭据通过 native bridge 读写，不能把两种存储混为一谈。

Input 中未提供 key 表示不覆盖；不能把 UI 空输入误解释为删除已有 key。

### Feature settings 与 secret revisions

[设置注册表](../../../packages/desktop-runtime/src/features/settings/file-feature-settings-registry.ts)将文档写入 `features/<feature-id>/settings/<document-id>.json`，记录 schema version、revision 和 secret revision 引用。配置的校验、迁移及 portable 属性由所属 Feature 声明，Core config store 只保留兼容迁移所需字段。

[版本化凭据存储](../../../packages/desktop-runtime/src/features/settings/versioned-file-secret-store.ts)将敏感字段分离到 `secrets/<feature-id>/<document-id>/` 下的版本文件，采用 `0600` 文件权限并分阶段写入、提交和恢复。版本文件以本机 JSON 保存，没有经过主进程的 `safeStorage` 加密。公开设置只包含脱敏信息。

遇到版本冲突或损坏时，先检查公开状态和诊断结果，再决定是否更新或重置。[设置管理接口](runtime-api.md#feature-设置的版本与恢复)

## SQLite thread store

### `sqlite-thread-store.ts`

[SQLite 线程存储](../../../packages/desktop-runtime/src/adapters/store/sqlite-thread-store.ts)打开 `threads.sqlite`，启用 WAL 与外键，写入事务和租约都由同一个存储实例管理。以下是查表时需要区分的结构。

| 表 | 排查时核对 |
| --- | --- |
| `threads` | 摘要和最新序号 `last_seq`。检查点使用 `snapshot_json` 与 `snapshot_seq`，归档与消息索引分别有 `events_archived_through_seq`、`message_index_seq`。 |
| `runtime_events`、`runtime_event_archives` | 前者保留生命周期事件和近期增量，`(thread_id, seq)` 唯一。后者存放已归档的流式增量。 |
| `runtime_event_ids` | 主键为 `(thread_id, event_id)`，事件归档后仍检查同一线程内的 ID 唯一性。 |
| `thread_messages`、`thread_turn_checkpoints` | 按顺序保存消息与回合，分别用于分页和恢复。 |
| `feature_projection_checkpoints` | 业务投影的检查点，可以从历史事件重建。 |
| `runtime_owner` | 持有者标识、租约过期时间和用于阻止旧持有者继续写入的 `fence_token`。 |

### Append

事件和流式批次在事务中：

1. 校验 owner/fencing，分配连续 seq。
2. 写事件并用 reducer 更新内存投影。[JSON 编码器](../../../packages/desktop-runtime/src/adapters/store/sqlite/json.ts)对达到 4,096 字节的记录尝试 gzip，仅在压缩后更小时保存为 BLOB，其他记录仍为 TEXT。
3. 更新轻量线程摘要。生命周期边界同时推进检查点；其他记录按默认 1 秒窗口合并检查点。
4. Commit 后发布整批事件。批次失败不发布其中任何事件，也不提交半批记录。

`commitContextCompaction` 在同一线程写入队列内验证捕获的活跃前缀指纹、检查点身份、
历史改写序号、取消和合并后预算，再写 `thread.context_compacted`。
覆盖范围随事件持久化，投影保留期间追加的完整后缀。候选过期返回未提交结果，
不使共享 event writer 进入故障状态；其模型 usage 独立记账。

`thread.context_usage_calibrated` 随事件立即落盘，但沿用 telemetry 的延迟检查点策略，
不因每次模型 usage 校准而额外强制重写线程检查点；事件尾部可以恢复该基线。

检查点使用 `snapshot_format = 2`：

- `threads.snapshot_json` 只保存线程头部和消息/回合数量，不再包含完整历史。
- `thread_messages` 保存有序消息；`thread_turn_checkpoints` 保存有序回合。
- 同一检查点的头部、变化消息、变化回合和 `snapshot_seq` 在一个事务中更新。
- Copy-on-write 引用用于跳过未改变的旧消息和旧回合。流式消息行按检查点更新，不随每个 delta 重写。
- 回合的采样步骤诊断引用 `turn.step_snapshot` 事件，恢复时通过专用索引读取；原生 provider metadata 与完整步骤仍可恢复。
- 部分旧快照中的步骤早于事件日志，无法完整引用时保留内联记录。

消息分页读取当前缓存投影，包含已提交但尚未写入检查点的事件尾部；搜索合并缓存中的最新消息，
因此不需要通过读请求强制刷盘。采样仍只读取消息及必要线程状态。

`message.delta`、reasoning/item/plan delta、tool preview/output delta 在检查点后移入 gzip archive，
保留连续 seq 和无损事件重放。SSE 超过热尾保留边界时返回 canonical snapshot resync。
回合结算、取消和 Goal 核算按事件类型/turn 查询持久记录，不再解压无关的流式归档。

[增量归档](../../../packages/desktop-runtime/src/adapters/store/sqlite-thread-event-archive.ts)的默认边界按 `lastSeq - 4096` 计算。只迁移指定的流式增量事件，归档块最多 512 条。这个数字不限制整条对话的消息数。要读完整事件历史，用[按序号翻页的接口](runtime-api.md#分页读取线程事件)。

### 数据库版本与恢复顺序

[建表与升级脚本](../../../packages/desktop-runtime/src/adapters/store/sqlite-thread-schema.ts)使用 `PRAGMA user_version`，当前为 **9**。它与上面的 `snapshot_format = 2`、`config.json` 的 `schemaVersion` 各自演进。

| 升级到 | 主要变化 |
| --- | --- |
| v2 | 新增归档水位、消息索引水位、消息分页表、事件 ID 表和压缩归档表。首次读取旧线程时可回填索引。 |
| v3 | `threads.kind` 区分 `regular` 与 `side`，旧记录默认为普通对话。 |
| v4 | `feature_projection_checkpoints` 按线程和投影键保存已处理序号与状态。 |
| v5 | 加入 `snapshot_format`、回合检查点和步骤查询索引。重建事件 ID 表，去掉冗余的序号唯一索引。 |
| v6 | 新增 `workspace_id`，兼容两种快照结构回填工作位置。 |
| v7 | 新增 `feature_id` 记录线程的功能归属。 |
| v8 | 新增 `origin_json` 并从快照回填来源。 |
| v9 | 新增 `has_interrupted_user_input`，缺省为 0。 |

已有数据库先取得所有权，再逐版本执行迁移事务。新库先建表，再取得所有权。版本高于当前支持范围时会拒绝继续。启动租约心跳后再处理旧 JSON 导入。旧单体快照首次读取对应会话时才转换为分行检查点并压缩大事件。

### Recovery

- 默认租期 15 秒，心跳间隔 5 秒，争用所有权时默认等待上限 20 秒。写入需要有效所有权和对应的 fencing token。
- 读取检查点头部、消息和回合，并恢复被引用的采样步骤。
- 重放 `snapshot_seq` 后的 event tail。
- 释放的 SQLite 页先供后续写入复用；物理文件缩小需要离线 `VACUUM`，正常对话热路径不执行全库整理。
- 结算 stale streaming turn 由 server lifecycle 完成。

#### 启动时需要读取哪些数据

Goal 和 Collaboration 的 Feature 投影使用 SQLite `feature_projection_checkpoints` 保存状态与已处理事件序号。读取时先校验 Feature 自己的 codec 和带 reducer 版本的 key，再回放检查点之后的事件；首次访问、版本变化或缓存损坏时从历史事件重建。检查点只是可重建缓存，历史事件仍是真源。Core 异常 turn 结算和 Goal 恢复仍在 runtime ready 前完成；Collaboration 的执行/交付账本仅在访问对应父线程时修复，不进行启动全量扫描。事件高水位直接查询线程序号，不加载或复制完整聊天记录。

异常 turn 结算从 store 提取活动 turn ID。分区 checkpoint 的小型 recovery 摘要随 checkpoint 一起保存活动 turn ID 和生成图片引用；只有 checkpoint 序号等于最新事件序号时才能使用。旧 checkpoint 缺少摘要时读取一次消息/turn 状态并补齐摘要，不还原历史模型请求快照或填充完整会话缓存；旧版快照或尚未 checkpoint 的事件尾仍走完整迁移和回放。Goal 启动恢复直接读取已枚举线程的 Feature 投影，不为检查线程存在而再次读取完整会话。

生成图片清理先枚举本地 asset ID，再读取 checkpoint 的图片引用摘要；旧 store 可回退到单个会话的一致消息快照，避免分页期间消息变动导致漏掉引用。没有本地图片时不读取历史，已找到全部候选引用时提前结束扫描。

消息分页在完整 checkpoint 上按消息索引只读取请求区间。页面含需要推断阶段的旧助手消息或需要结算取消状态的工具时，回退到完整消息投影；未完成 checkpoint 的事件尾仍先回放，保证分页与完整会话的内容一致。Automation 启动迁移先只检查首条消息，私有 seed 匹配后才读取旧欢迎消息，避免读取无关会话的后续正文。

### Legacy JSON import

`legacy-json-thread-reader.ts` 支持旧 `threads/*.json/.jsonl`：

- 首次 SQLite 启动只读导入。
- 不截断旧文件。
- 不双写。
- 缺号/乱序等无法证明的损坏停止迁移。
- 有连续后续事件且最终 snapshot 可佐证时，特定重复 seq 可 last-writer-wins，并记录被替换信息。

Legacy import 测试使用冻结的历史 JSON/JSONL fixture，避免由当前实现动态生成旧格式而掩盖兼容性回归。

## Attachments

[附件存储](../../../packages/desktop-runtime/src/adapters/store/file-attachment-store.ts)用 `attachments/index.json` 记录归属，托管字节另存到 `attachments/files/`。

- 本地文件只保存原路径引用和 metadata，不复制源文件；只有无本地路径的图片保存受管字节。
- 本地引用解析为精确文件的 direct-tool-only readable root，不进入 shell sandbox plan，也不新增写权限；已有 workspace/writable-root 权限仍适用。删除引用或 thread 不会删除用户的原文件。
- 受管图片验证名称、MIME 以及 PNG/JPEG/GIF/WebP 的真实文件签名；本地链接不设大小上限，无路径图片的单次托管请求保留独立的内存安全边界。
- 临时 asset 在 turn/thread 认领后转为持久化归属。
- 恢复时只保留仍有效的线程引用。尚无归属的附件默认从创建算起保留 24 小时，时间无效或已过期时移除。缺少实际文件的托管记录和索引外孤立目录也会清理。
- Thread 删除/消息截断时由协调层清理不再引用 asset。

本地路径不是 attachment ID，也不会进入 renderer 状态或线程事件。

## Generated images

[生成图片存储](../../../packages/desktop-runtime/src/adapters/store/file-generated-image-store.ts)按资源 ID 分目录管理。

- 保存图片 generation 的 managed asset。
- 校验受支持格式和大小。
- 提供 renderer preview / model attachment 读取。
- Recovery 根据 thread store 中仍被引用的 asset ID 保留，清理孤儿。

`memory-phase2-workspace.ts` 与 generated image 不属于同一生命周期。

## 工具输出

工具输出超出模型可见预算时，消息中的截断引用可能指向 `tool-results/`。这里保存的是经过 Hook 和扩展处理后允许交给模型的文本，原始浏览器帧和 shell 原始流不属于这个存储接口。[存储契约](../../../packages/desktop-runtime/src/ports/tool-result-store.ts) · [预算常量](../../../packages/desktop-runtime/src/loop/tools/tool-output-budget.ts)

| 阶段 | [FileToolResultStore](../../../packages/desktop-runtime/src/adapters/store/file-tool-result-store.ts) 的处理 |
| --- | --- |
| 写入 | `index.json` 记录结果 ID、工具、大小和可读取的线程，`files/` 按结果 ID 保存 UTF-8 字节。默认每条最多 16 MiB，本地裁剪时标记 `locallyTruncated`。 |
| 发布 | 待提交记录携带 `pendingFor`，暂不挤占已发布结果的配额。中途退出时，恢复逻辑只为未完成的发布检查对应线程是否真正引用了结果。 |
| 保留 | 默认每个线程 128 MiB。淘汰较旧结果时保留最新加入的一条。分叉等情况下同一结果可由多个线程共享，移除一个线程的引用不会直接删除仍被其他线程引用的文件。 |
| 读取 | 按线程检查结果归属，使用[字节游标分页](runtime-api.md#分页读取工具输出)。如果本地已经裁剪，读完所有页也只能取回实际保存的部分。 |
| 恢复 | 移除无效线程引用，处理未完成发布，清理不再有索引记录的孤立文件。[恢复与配额用例](../../../packages/desktop-runtime/test/adapters/store/file-tool-result-store.test.ts) |

## MCP

[MCP 配置存储](../../../packages/desktop-runtime/src/adapters/store/file-mcp-store.ts)负责以下内容。

- `mcp.json` 兼容 `mcpServers` 和 legacy `servers`。
- 对外传输类型为 `stdio` 或 `streamableHttp`，存储适配器兼容旧配置拼写。
- `enabled` 控制服务器是否启用，`allowedTools` 和 `disabledTools` 确定可用工具。启动和调用各有超时设置。可写字段见 [MCP 配置契约](../../../packages/contracts/src/mcp.ts)。
- Env/header secret 通过 native bridge/store 分离。
- List 只返回 key，不返回 value。
- 启动时迁移 legacy secrets。

MCP connection 由 `packages/features/mcp/src/runtime` 在内存中管理，不持久化 socket/session；`FileMcpStore` 与 legacy secret migration 仍由 desktop runtime 宿主持有。

## Memory

### `file-memory-store.ts`

Active root 固定为：

```text
runtime/memories/
```

支持：

- Global / project scope。
- Active / passive origin。
- Source thread/turn。
- Title、tags、summary。
- Query、create/delete/clear。
- Preview。

旧外部 `storagePath` 由 Electron main 的维护模式导入；正常 runtime 不再读取外部旧目录。

### 相关 helper

- `file-memory-store-model.ts`：数据 normalize/merge。
- `memory-storage-root.ts`：active root ownership marker。
- `memory-phase2-workspace.ts`：增量 consolidation 的内部 workspace/baseline。

清空 memory 要验证 active root marker，不能接受任意路径。

## Usage

[用量存储](../../../packages/features/usage/src/runtime/file-usage-store.ts)记录调用数据。[查询与对账](../../features/operations-and-environment.md#usage)说明分页、筛选与实时补齐的区别。

- Append-only `usage.jsonl`。
- 按 thread/provider/model/time 查询。
- Summary/bucket 聚合。
- 带有 `usageContext` 的模型调用结束时写一条记录，包括失败和取消；未报告的 Token 保持缺失，不能伪造为零。
- `source`、`result`、`durationMs` 均为可选字段，旧汇总记录无需迁移。
- Config provider metadata 用于安全展示，不保存 API key。

模型调用 adapter 仅依赖 Core `UsageRecorder` 窄口；composition 在 Usage Runtime Feature 激活后把
`usage.control` 绑定到稳定 recorder proxy。查询、分页、bucket 聚合和持久化实现都不在 Core runtime。

请求记录写入成功后，宿主为仍存在的线程追加 `usage.recorded` Feature 事件。Usage renderer 通过现有事件订阅
重新查询当前线程用量，不依赖主回答的 `turn.completed` 或标题是否被采用；事件只用于失效通知，
Core reducer 仅推进序列，不将标题消耗计入主回答的 usage。

部分写入/坏尾行需要有明确读取策略，不能让一条坏记录抹掉全部历史。

## Policy stores

### `file-persistent-tool-approval-store.ts`

用户批准可持久化的操作后，工具审批协调器通过[批准记录存储](../../../packages/desktop-runtime/src/adapters/store/file-persistent-tool-approval-store.ts)在 `tool-approvals.json` 保存相应的键。后续遇到同一组键时可以复用授权。MCP 服务器的启用状态和工具范围保存在 `mcp.json`。

### `file-policy-amendment-store.ts`

[策略修订存储](../../../packages/desktop-runtime/src/adapters/store/file-policy-amendment-store.ts)合并读取旧 `policy-amendments.json` 和 `rules/default.rules`。新的执行策略与网络规则追加到后者，写入时排队、加锁并去重。

旧 PC local exec/shell policy 只从 `runtime/pc-local-policies/` 加载；main 负责从旧 home 路径维护导入。

## Workspace project

`FileWorkspaceProjectStore` 位于 `adapters/workspace/`，但持久化 `projects.json`：

- Project ID/path/name/git root。
- List/add/archive/remove。
- 文件 list/read/search 限制在 project root。
- Temporary workspace 也通过 port 统一管理。

Search 实现独立为 `WorkspaceSearchEngine`，不把 ripgrep process 状态写入 project JSON。

## Skill 与 Plugin

它们不位于 `adapters/store/`，但属于 runtime 数据：

- `skills.json` 保存 enable 状态和 `extraRoots` 目录列表，重启或升级后继续加载；旧文件缺少目录字段时按空列表读取。
- `user-skills/<id>/SKILL.md` 保存用户 Skill。
- `plugin-skill-overrides/<plugin>/<skill>/` 保存 Plugin Skill 的可编辑副本或删除标记，并按 Plugin 安装实例隔离。
- `plugins.json` 保存安装所有权和 manifest 摘要。
- `plugins/<id>/` 是 runtime 私有副本。
- [独立应用缓存](../../../packages/desktop-runtime/src/adapters/plugin-app/project-service.ts)位于 `plugin-app-projects/<plugin-id>/<cache-key>/`，`project/` 保存编译项目，`source.json` 保存校验过的产物。缓存损坏时按照[安装和更新流程](../../extensions/plugins/react-apps.md#安装更新和打开)处理。

内置 `skills/` 和默认 `plugins/` 是应用只读资源，不在 runtime root 原地修改。

## 模型耗时日志

[模型延迟日志](../../../packages/desktop-runtime/src/adapters/model/model-latency-log.ts)写入 `runtime/logs/model-latency.jsonl`，记录 `at`、`pid` 和 `phase`。部分生命周期记录还带线程、轮次、事件序号和原事件时间，适合定位耗时发生在哪个阶段。单行大于 4,096 字节或队列已达 256 条会跳过写入。文件超过 1 MiB 前，截取靠近末尾的约半份完整记录，不产生轮转备份。

要排查主窗口、原生进程或 runtime 的启动与退出，查 [Bootstrap 下的桌面诊断日志](../../features/diagnostics.md)。两种日志分别管理，都不能用来恢复消息。

## Debug trace

Conversation Debug 的[进程内追踪存储](../../../packages/features/conversation-debug/src/runtime/in-memory-conversation-debug-trace-store.ts)只保留近期记录。

- 每 thread 最多 10,000 条。
- LRU 最多跟踪 50 个 thread。
- 返回 `droppedBeforeSeq`。
- Runtime 重启自然清空。

不要把它加入数据根备份或 thread recovery；启用状态由 device-local Feature settings 持久化，旧 `developer_features` 仅做一次性迁移输入。

## 修改持久化格式

1. 明确 owner store。
2. 加 normalize/default。
3. 决定 lazy compatibility 还是显式 migration。
4. 更新 main data-root manifest/validation。
5. 保持原子写入或事务。
6. 定义损坏输入、半写、并发和 recovery。
7. 避免把 secret/private path 暴露到 state。
8. 添加旧 fixture round-trip。

## 测试

- `packages/desktop-runtime/test/adapters/store/`
- `packages/desktop-runtime/test/integration/adapters/store/file-memory-store.test.ts`
- `packages/desktop-runtime/test/runtime/event-coordinated-thread-store.test.ts`
- `packages/desktop-runtime/test/integration/runtime-server/rest-runtime-state.test.ts`
- Contracts `packages/contracts/test/thread-events.*.test.ts`

SQLite 修改还要覆盖 owner fencing、checkpoint tail、legacy import 和 close/WAL。
