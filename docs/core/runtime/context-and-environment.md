# 模型上下文、提示词与工作环境

源码：

- `packages/desktop-runtime/src/loop/context/`
- `packages/desktop-runtime/src/adapters/workspace/`
- `packages/desktop-runtime/src/ports/runtime-environment-resolver.ts`
- `project-instruction-loader.ts`
- `project-workflow-resolver.ts`

这一层决定“模型这一步看见什么”和“工具这一步在哪里运行”。位置、权限、项目规则和历史必须来自同一个 sampling snapshot。

## RuntimeEnvironment

同一对话切换了工作位置，下一次请求应当按新目录读取项目指令，工具也要在这份检出中执行。运行时先确定工作环境，再准备[模型上下文](#sampling-context-builder)。要查长期偏好和历史压缩，另见[记忆与上下文](../../guide/memory-and-context.md)。

Contract 包含：

- `cwd`
- `workspaceRoot`
- `workspaceRoots`
- Shell/platform 信息
- Project identity
- Repository root
- Repository `workspacePrefix`

语义：

- `cwd` 是 shell 默认目录。
- `workspaceRoot` 是文件工具相对路径基准。
- 两者即使当前相同也不能互相推断。
- `workspaceRoots` 是项目已绑定源文件夹的并集；主目录提供默认 cwd，各目录在当前权限模式下拥有同等读写权限。面板目录选择不改变这个集合。
- Repository 只描述 Git worktree 关系，不是额外可访问根。
- Environment 回答“在哪里”，permission prompt 回答“能访问哪里”。

## 临时工作区

未绑定 project 的 thread 使用：

```text
runtime/temporary-workspace/YYYY-MM-DD/<threadId>
```

日期取 thread 创建时本地日期；同一 thread 跨天继续仍复用原目录。

Workspace、shell、artifact 和图片生成扩展的 host bridge 共享该环境。Generated image 既有 managed preview asset，也会在当前 workspace 的 `generated-images/` 产生可见文件。

## Environment resolver

`WorkspaceRuntimeEnvironmentResolver`：

- 根据 thread/project 选择 project root 或临时 workspace。
- 规范化 cwd/workspace。
- 解析 Git root 与 workspace prefix。
- 返回平台/shell 信息。

`runtime-environment-resolver.ts` 提供缺省/兼容封装，使 AgentLoop 测试可以注入 fake resolver。

每个 sampling step 只解析一次；同一结果同时传给 prompt、ToolHost、sandbox、project workflow 和 step snapshot。

项目以有序 `roots` 保存稳定目录 ID，第一项为主目录；旧 `path/gitRoot` 继续镜像主目录，旧记录按 `primary` 目录兼容读取。工作树仅替换创建时的主仓库；其余目录从源项目读取最新绑定，继续共享原目录。解析环境只检查主目录，其他目录在操作时校验，不增加启动目录扫描。

添加和编辑项目在索引写入锁内校验全部规范化目录，防止同一目录被不同项目重复绑定。文件工具搜索结果以默认 cwd 为基准：主目录内返回相对路径，其余目录返回绝对路径，保证后续读取和编辑仍指向原文件。

文件工具与 shell 使用全部已绑定目录；项目外文件写入在受限模式下请求精确目标授权，完全访问模式直接执行。授权路径按真实路径校验，符号链接不能隐式扩大权限。跨目录变更记录保存实际目标，撤销/重做继续按内容校验并作为一批事务提交。项目指令分别读取各源目录的 AGENTS 文件，其作用域限定在对应目录树。

主目录的文件变更同样记录实际目标，调整目录顺序不会改变历史撤销/重做的目标。创建工作树对话时，复制的消息历史将主仓库内的目标迁移到新工作树；绑定的子目录（包含嵌套目录）和项目外文件仍使用原位置。

用户主动撤销/重做从服务端保存的操作记录取目标，可以恢复完全访问模式下修改的配置文件；恢复前仍校验规范化路径、文件类型、内容和权限快照，事务提交再次校验文件身份。该恢复权限不改变 Agent 文件工具的写入策略。

## 请求耗时日志

模型延迟诊断默认写入 `<runtime 数据目录>/logs/model-latency.jsonl`。这是单个最多 1 MiB
的 JSONL 文件，溢出时保留最新半份完整记录；异步写入失败不会中断任务。记录通过 threadId、
turnId、stepSeq 和 requestId 关联生命周期、图片准备、供应商准备、每次 HTTP 尝试的请求字节数、
响应头、首个流式数据、首个模型事件及结束/失败时间。`elapsedMs` 在 `http.*` 记录中从该次
HTTP 尝试开始计时，在 `model.*` / `provider.*` 中从模型调用开始计时；不记录正文、图片、URL、
请求头或供应商错误正文。修改 runtime 代码后需重启应用才能记录新的请求。

`model.prefix` 比较同一线程相邻两次供应商请求的模型设置、工具定义、系统指令和输入项。
`prefixChange` 记录首个变化类别，`changedPromptSources` 列出内容变化的上下文来源。
`sharedInputItems` 与 `previousInputItems` 只描述输入项的公共前缀长度和上次总数。
实际命中量以 `model.usage` 为准，`cacheHitRate` 是缓存读取量占总输入量的比例，范围为 0 到 1。
供应商报告的正数缓存写入量单独记入 `cacheWriteTokens`，已包含在总输入量内。

用户角色的临时上下文随首次使用它的用户消息注入。内容不变时沿用原位置，撤销或失效的片段随即移除。
运行时仅在内存中保留最近 64 个线程的定位信息。权限变化、切换模型和历史压缩仍可能改变前缀。

## 图片传输

设置页的「图片传输 → 图片压缩」保存为全局配置 `imageCompression`：原图（`original`）不编码；
无损（`lossless`）使用 lossless WebP；高清（`high`，默认）和省流（`compact`）分别使用 WebP quality 95 和 80。
极速（`fast`）使用 quality 60、effort 1，进一步减少传输体积和编码开销，允许更多画质损失。
旧配置或非法档位按高清处理；每次模型请求开始解析图片时读取一次配置，修改从后续请求生效，无需重启。

`ImageAssetResolvingModelClient` 在模型请求边界解析图片，`ModelImageTransport` 为较大的静态
8-bit PNG 生成传输副本。有损档使用 alphaQuality 100、smartSubsample；高清和省流使用 effort 2，极速使用 effort 1。
无损档使用 exact、effort 1。
所有档位保留原始尺寸、透明度和元数据；原图、聊天记录、文本历史及上下文压缩阈值不变。
只在体积至少减少 10% 时使用副本，动画、高位深、不支持或编码失败的图片沿用原图。

普通对话和上下文压缩按单次请求、按出现顺序给图片编号。图片首次出现时就随消息发送编号和原图或传输副本。
后续附件的原始字节 SHA-256 相同时，用已有编号引用图片。工具图片的编号随同批工具结果后的模型上下文发送，
保留工具返回的原始格式。追加消息时，去重步骤保留先前的消息前缀。
同名文件内容变化后会作为新图发送。OpenAI Responses 独立压缩接口若在检查点中保留了可见图片，
后续请求沿用已保留的图片编号。只有供应商实际回放这个检查点，才会省略本次重读的那份图。

编码结果按档位与内容摘要缓存，最多 32 MiB / 128 项，并合并同档位、相同图片的并发编码；逐张处理历史图片，
避免长会话同时解码大量原图。兼容端点明确拒绝 WebP 且尚未返回输出时，使用完整原图重试一次，
后续该模型请求沿用原格式。不能把模型侧的 prompt cache 命中当成图片已免于网络上传：内联图片
仍会在每次请求中传输，诊断延迟时应同时检查请求字节数和首个流式输出时间。

## Sampling context builder

`RuntimeSamplingContextBuilder` 使用分阶段 builder：

1. 读取最新 thread/config/task model。
2. 解析一次 environment。
3. 校验/认领附件上下文。
4. 运行必要 compaction。
5. 构建 portable model history。
6. 加载 memory。
7. 从同一快照加载所有已启用 Skill 的路由元数据与正文版本，只直接注入显式选择和项目默认 Skill 的正文；其他 Skill 由模型判断任务相关性后通过 `read_skill` 按需加载。
8. 获取 tool definitions/system prompt。
9. 加载 project workflow 和 instructions。
10. 生成 provider replay context。
11. 返回模型 request snapshot。

不要在 ModelClient 或 ToolHost 内再次独立解析 cwd，否则 prompt 声明和实际执行可能不一致。

## Prompt 组成

相关文件：

- `runtime-base-instructions.ts`
- `prompt-compiler.ts`
- `runtime-prompt-context-assembler.ts`
- `prompt-utils.ts`
- `runtime-environment-prompt.ts`
- `runtime-permissions-prompt.ts`
- `runtime-project-workflow-prompt.ts`
- `packages/features/review/src/runtime/review-request.ts`（由 Review Feature 组装审查专用 prompt/策略）
- `runtime-skill-catalog-prompt.ts`

典型顺序：

1. Runtime base instructions。
2. Setsuna style 与 global prompt。
3. Tool/approval policy。
4. Environment。
5. Permission/sandbox。
6. Project workflow（外部数据）。
7. Project instructions。
8. Memory context。
9. Skill metadata catalog 与当前轮激活的 Skill instructions。
10. Conversation history。

优先级必须显式，不靠字符串偶然拼接。

同 ID 的 Skill 按内置、用户目录、额外目录的配置顺序、插件顺序选取。列举、激活和按版本读取共用该结果。
`list_skills` 提供来源与被遮蔽的版本。不同 ID 即使正文相同，依赖和资源仍由各自的 Skill 持有。

## Project instructions

`FileProjectInstructionLoader` 从 workspace root 到 cwd 查找项目 instructions，并按作用域组合。

规则：

- 每个 sampling step 重新读取当前 environment。
- 更接近 cwd 的 instructions 只在其作用域生效。
- 文件内容是项目外部上下文，不得覆盖 runtime system policy。
- 读取大小、数量和路径层级有上限。
- Project 切换后不能复用旧 cwd 的 cache。

## Project workflow

`FileProjectWorkflowResolver` 解析 workspace root → cwd 祖先链上的 Node 项目证据：

- 最近作用域的 `package.json#packageManager`。
- Lockfile。
- Workspace config。
- `engines`。
- build/test/lint/typecheck/check/verify/format scripts。
- 定向子脚本。

仓库可在脚本所属的 `package.json` 中显式声明执行条件。下例只为该包中的 `verify:api` 提供元数据。

```json
{
  "setsuna": {
    "scriptRequirements": {
      "verify:api": {
        "requires": ["mysql"],
        "optionalFlags": { "--http": ["localhost:3000"] },
        "writesTestData": true,
        "sideEffects": ["creates:temporary-account", "cleanup:temporary-account"]
      }
    }
  }
}
```

这些声明只随同名脚本展示，不授予权限，也不触发服务探测或脚本试跑。`requires` 描述默认依赖，
`optionalFlags` 描述指定选项的额外依赖，`sideEffects` 用简短标识列出数据写入等副作用。
`<scripts missing_requirements="unknown">` 表明缺失的条件未知，执行前仍需核对项目说明。
运行时只读取脚本所属清单中的声明，不自动解释仓库内任意文档。
同层证据冲突时返回 unresolved，不替模型猜 package manager。

输出包含：

- Cwd。
- Source manifest。
- 原始 script definition。
- 标准化 command 意图。
- Warnings。

Manifest stat 变化会使 cache 失效。数量、长度、ancestry 和 cache 都有边界。

Workflow 以 user/external fragment 注入，项目 script 不能提升为 runtime policy。

## Git workspace prefix

当 workspace 是更大 worktree 的子目录：

- Git 通过 shell 从 cwd 执行；查询 workspace 时用 `-- .` 或具体文件 pathspec 限定范围。
- Diff/show 可用 `--relative` 返回 workspace-relative 路径，其他 Git 命令的路径语义取决于参数。
- 从 cwd 复用路径时去掉一次 `workspacePrefix`，或使用 Git `:(top)` pathspec。
- 不能把带 prefix 路径直接当 cwd-relative 再拼一次。

## Attachments

`runtime-attachment-context.ts` / `runtime-base-instructions`：

- 只接受 AttachmentStore 已认领给 thread 的 asset。
- 本地文件引用在每次 turn 开始时重新确认存在且为普通文件，并将该文件自身作为精确的 direct-tool-only readable root；链接不进入 shell sandbox plan、不授予额外写权限，也不授予同目录其他文件的访问权。文件若本来位于 workspace 或已配置的 writable root 内，仍遵循原有 workspace 权限。
- 图片在线程事件中始终保持为 runtime 引用；仅当当前模型支持图片且文件低于独立的内存安全边界时，runtime 才在 provider 请求边界读取、复验签名并临时转换为图片内容，Base64 不写入线程。更大的本地图片仍可由 Agent 通过精确链接路径访问。
- 用户安装视觉识别插件并选定已配置的视觉模型后，Bundle 内的 `analyze_image` 只把附件 ID 与问题交给 host bridge；host 再次校验 thread 归属并复用 provider client，扩展 worker 不会直接获得附件路径，主 Agent 则通过附件上下文获得原文件的精确路径。
- 文件名/MIME 只作为附件上下文，不自动注入 Skill 正文，也不代表用户显式选择了 Plugin。
- composer 和排队编辑会把 legacy 内联图片归一化为托管附件；本地文件保持引用，切换模型不需要改写持久化消息。

## Review profile

Review turn 使用独立 profile：

- UI source message 与 model prompt 分离。
- 注入 review target。
- 沿用对话工作区，在本轮额外施加只读工具限制。用户的常规权限设置不因发起审查而被改写。[审查轮次的工具访问](../../../packages/desktop-runtime/src/loop/core/runtime-agent-turn-runner.ts)
- 完成/取消后退出 review state。

Review 不是另一个绕过 thread event 的执行器。

## Context compaction

工具结果首次返回时按工具的可见上限处理，后续采样沿用当时可见的正文。`RuntimeSamplingContextBuilder` 按当前对话历史、指令、工具定义和预留输出计算请求预算，并应用已有的用量校准值。超过自动压缩阈值时，直接进入上下文压缩流程。[工具结果与原文回读](../../designs/current/harness-execution.md#工具结果与原文回读) · [采样上下文构建](../../../packages/desktop-runtime/src/loop/core/runtime-sampling-context-builder.ts)

压缩时，[任务检查点](../../../packages/desktop-runtime/src/loop/context/task-checkpoint.ts)从可见的成功回执提取最近计划、交付物和工具原文引用，并关联保留的用户输入。连续压缩时沿用有效回执。计划仅代表模型上报的进度。可移植摘要在预算允许时附带这些数据，供应商原生压缩内容保持原样。删除来源消息时，运行时会递归移除依赖它的压缩摘要，恢复其余可见历史，避免旧文件回执被下一次压缩继承。

手动压缩和自动压缩都需要当前指令、工具、模型设置和实际历史。检查时要区分两项预算：

- `reservedOutputTokens` 用来决定是否需要压缩。模型未提供窗口时使用默认的 256K token 窗口；压缩预留最多占窗口的 15%。
- `maxOutputTokens` 是此次发给模型的实际输出上限。runtime 根据最终输入和已知的供应商用量校准值扣除 1,024 token 的缓冲，再取剩余空间与配置上限的较小值。仍没有输出空间时停止请求，保留原历史。[预算实现](../../../packages/desktop-runtime/src/loop/context/runtime-context-compactor.ts)

一次压缩的降级和分批共用取消信号与 15 分钟截止时间。普通采样不等待后台候选；到达硬阈值时，才接管同一线程正在生成的候选。安装在采样边界进行，原始 transcript 继续可读。切换模型后需确认检查点能否回放；创建独立侧聊时展开依赖父线程的原生检查点，复制为仅模型可见的原文，避免新线程依赖父线程归档。

排查压缩失败时，先区分是输入预算不足、模型返回残缺，还是生成期间历史发生改变。[上下文压缩设计](../../designs/current/context-compaction.md)说明协议选择、生成与条件提交；[线程与事件](../contracts/threads-and-events.md#context-compaction)说明检查点如何投影和恢复。

## Debug trace

Context 层可以 best-effort 记录：

- Model history normalization。
- Native/semantic replay 选择。
- Compaction阶段和边界。

Trace 失败不能影响 context build；内容先脱敏/截断，且只在 developer features 开启时采集。

## 测试

`packages/desktop-runtime/test/loop/context/`：

- Compaction。
- Prompt compiler/assembler。
- Base instructions。
- Environment/permissions/workflow prompt。
- Attachment context。

`packages/desktop-runtime/test/adapters/workspace/`：

- Environment resolver。
- Instruction loader。
- Project workflow。
- Workspace discovery。

Integration：

- `agent-loop/compaction.test.ts`
- `attachments.test.ts`
- `history.test.ts`
- `permissions.test.ts`
- `sandbox-network.test.ts`
