# 上下文压缩与恢复

对话接近模型窗口上限时，runtime 可以把较早的历史压缩成检查点，让模型带着用户约束和已有证据继续工作。安装前会核对历史，过期或失败就保留原窗口。前台按需执行，后台预计算默认关闭，因为[供应商实测](../history/context-compaction-evaluation-2026-10-30.md)仍观察到超时和压缩后丢失任务细节。

## 目标与边界

压缩后模型应继续完成同一个任务，保留有效用户约束、已验证进度、工具关联和可回查证据，并释放足够的后续执行空间。支持的 Responses 服务采用 Codex V2 同类原生压缩；其他服务使用完整输入的可移植交接。两条路径共享窗口预算、检查点安装和恢复规则。

沿用持久事件、现有 transcript、附件与工具结果存储，不创建第二套对话真源。压缩不增加启动网络请求、全库扫描或就绪等待。

公开客户端协议可以对齐；原生压缩内部由供应商模型实现。文本交接的任务保持能力通过实际续跑评测验收，不能由摘要长度或接口调用成功推断。

## 调研依据

Codex 源码基线为 2026-10-30 的 `c9750d7f50052b29f53def02b5cf2160ae49a3d9`：

- [V2 请求构建](https://github.com/openai/codex/blob/c9750d7f50052b29f53def02b5cf2160ae49a3d9/codex-rs/core/src/compact_remote_v2_attempt.rs)：当前历史、基础指令和工具定义共用正常模型请求，最后追加 `compaction_trigger`。
- [V2 结果收集与保留窗口](https://github.com/openai/codex/blob/c9750d7f50052b29f53def02b5cf2160ae49a3d9/codex-rs/core/src/compact_remote_v2.rs)：要求完整结束事件和唯一压缩项；按预算保留用户等来源的原文。
- [窗口安装](https://github.com/openai/codex/blob/c9750d7f50052b29f53def02b5cf2160ae49a3d9/codex-rs/core/src/session/mod.rs)：捕获历史版本与前缀长度，安装时重新验证并保留实时后缀。
- [后台任务](https://github.com/openai/codex/blob/c9750d7f50052b29f53def02b5cf2160ae49a3d9/codex-rs/core/src/session/async_compaction.rs)：候选失效、取消和 usage 与安装分开管理；该基线的后台压缩默认关闭。
- [公开 API 压缩契约](https://developers.openai.com/api/docs/guides/compaction)：独立 `/responses/compact` 返回完整替换窗口，不能裁剪其返回项。
- [公开 trigger 类型](https://developers.openai.com/api/reference/resources/responses/subresources/input_tokens/methods/count)：`compaction_trigger` 必须是最后一个输入项。
- [动态配置兼容边界](https://developers.openai.com/api/docs/guides/deployment-checklist)：部分 `configuration_update` 历史不兼容独立压缩接口，应使用 trigger 并在压缩后重建配置。

## 数据与所有权

系统只有三种视图：

1. 持久 transcript：用户输入、模型输出、工具执行及其来源，是恢复和删除语义的真源。
2. 活跃窗口：检查点、预算内保留的原文和未压缩后缀，是下一次模型请求的历史来源。
3. 请求快照：活跃窗口加本次解析的项目/Skill/环境指令、工具定义、附件和模型参数。它是请求级临时数据，不额外持久化密钥、请求头或完整请求副本。独立端点返回的 canonical items 必须完整保留，包含的图片/文件内容同样受既有 2 MiB metadata 上限约束，超限不安装。

| Owner | 职责 |
| --- | --- |
| `packages/contracts` | 请求、压缩结果、窗口事件、回放来源与投影契约 |
| `desktop-runtime/loop/context` | 预算、保留范围、可移植交接、候选生成与生命周期 |
| `desktop-runtime/loop/core` | 同一个 sampling snapshot 的 prompt、附件、工具和配置绑定 |
| `features/model-provider/runtime` | 共用 Pi 请求转换、原生结果收集、能力判定和传输错误分类 |
| `desktop-runtime/adapters/store` | 线程写入队列内的条件安装、持久事件与恢复投影 |

检查点沿用源消息 ID，增加必要的窗口版本、覆盖边界和原生模式。窗口版本在删除、回滚、替换等改写时变化；普通追加不使捕获的稳定前缀失效。`lastSeq` 用于事件顺序，不能代替窗口版本。

## 请求与协议

普通采样和原生压缩共用模型选择、provider defaults、Pi transcript 转换、工具 ID、推理回放、附件和供应商兼容处理。压缩模式显式取消普通回答的输出格式等生成约束，不建立第二套历史序列化器。

原生模式必须区分：

- `responses-v2`：发送完整捕获窗口与实际指令、工具，末尾追加 trigger。通过 Pi 原始事件 hook 收集压缩项和 usage，等待 `response.completed`，要求唯一且可持久回放的压缩项。标准 assistant 文本为空不代表失败。
- `responses-compact`：复用相同输入转换，向独立端点发送其支持的字段，完整保存和回放返回窗口；不能再次裁剪或重复拼接已被返回窗口包含的内容。
- 可移植交接：显式摘要模型优先；否则使用当前任务模型。保留原文、摘要和实时后缀由 runtime 构建。

自定义 Responses 服务按实际能力选择协议。仅明确不支持协议/端点的响应允许降级，鉴权、限流、传输故障、残缺流和非法结果不应被当成“不支持”。能力缓存只在请求发生时建立，并绑定供应商配置身份；不增加启动探测。协议降级和所有分批请求共享一个取消信号和 15 分钟的总时限。

HTTP 200 后的 SSE 请求校验错误也按相同规则判断，包括被 OpenAI SDK 提前拦截、未到达原始 hook 的错误。
已经产生输出或 usage 的残缺结果不能当作能力探测失败。明确的 context overflow 返回独立状态，转入完整分批交接，不能把该模型缓存为不支持原生压缩。

## 保留策略与预算

按 token 预算保留真实用户输入和修正，利用 `promptSource`、`inputKind` 区分用户要求和 runtime 注入。调用及结果保持关联，未完成的调用组不能在边界被拆开。动态 system/developer 指令从当前配置重新构建，不把旧指令摘要提升为新政策。

可移植交接必须覆盖选定的完整源内容。分批发生在模型预算规划阶段，不能先把每条消息首尾截成固定字符数。已有摘要参与下一次交接时保持完整；摘要包含任务目标、有效约束、进度、证据、未决问题和下一步。附件保留可回放内容或可恢复引用，重要工具证据不只留下可能被回收的临时引用。

交接摘要上限为 16,384 token。实际可用输出预算低于 256 token 时，runtime 在请求模型前结束压缩。每批可以对残缺或超长的摘要重试一次，鉴权和传输错误直接返回。图片格式重试仍携带原图；只要有一批失败，整个候选都不安装。[摘要预算与批次处理](../../../packages/desktop-runtime/src/loop/context/context-compaction.ts)

计量基于模型可见表示：文本使用 UTF-8 估算，图片及原生压缩项分别计量，传输字节上限独立处理。已观测 input usage 与匹配请求前缀形成基线；新增历史按增量计量，换模型或改写前缀后失效。基线跨 turn 持续有效，缓存 token 不重复加入上下文。

成功条件覆盖完整请求，而非仅摘要：

```text
固定指令和工具 + 压缩后历史 + 输出预留 + 续跑余量 <= 模型窗口
```

保留窗口和摘要预算都受压缩目标约束；目标必须低于触发线并留出增长余量。固定上下文本身超限、无可压缩内容、结果不达标时，保留原窗口并报告明确失败，不能无限重压缩。

## 安装、并发与恢复

```text
准备请求快照 → 规划窗口 → 生成候选 → 校验结果 → 条件提交 → 发布事件 → 继续采样
                               ↓ 失败/取消/过期
                         保留原窗口，记录实际 usage
```

安装在每线程持久写入队列内完成：重新读取当前投影，验证捕获前缀和窗口版本，只替换被覆盖部分，保留生成期间追加的完整后缀。合并后再次检查请求预算，再持久化事件与检查点，最后发布。新事件用 `sourceMessageIds` 标出替换范围。旧事件没有该字段，回放时沿用整窗口替换。

usage 与候选是否安装是两件事：供应商已完成但候选被丢弃时仍计入实际消耗，避免重复计费事件。取消或残缺结果不安装；失败不能把任何源消息移出活跃窗口。

切到不兼容供应商/模型时恢复源历史，再按目标窗口生成交接。删除源消息会使依赖它的原生检查点失效；回滚、fork、重启不得重新引入已删除数据。恢复时按 `nativeSourceMessageIds` 找回原文。侧聊复制快照时也会展开主聊的原生检查点，原文只对模型可见，后续按侧聊自己的预算压缩。

## 后台压缩

用户可以在「设置 → 实验性功能 → 后台上下文压缩」开启预计算。达到硬阈值的 80% 时，runtime 可在采样前或最终回答落盘后捕获稳定前缀。每个线程同时生成一个候选，全局最多两个任务同时生成，最多保留 32 个候选。正常采样继续执行，到达硬阈值才等待同一窗口正在生成的候选。

候选只能在采样边界安装。安装前会核对历史前缀、指令、工具、模型参数和供应商配置指纹。新追加的消息会保留，前缀被编辑或配置改变则丢弃候选。后台失败只影响该候选，同一失败窗口不会循环重试。

关闭开关或取消线程会停止关联任务。删除线程前会等已发生的用量写完，迁移前会将尚未结束的生成纳入待完成写入。Goal 的最终回答先发布，轮次结算随后等待后台用量，以免漏计。

## 实现入口

| 要排查的环节 | 实现与职责 |
| --- | --- |
| 模型请求 | `pi-request-preparation.ts` / `pi-provider-stream.ts` 共用正常请求转换；`responses-native-compactor.ts` 收集 V2 原始事件、限定降级并缓存连接能力 |
| 可移植交接 | `context-compaction-summary.ts` / `context-compaction-batches.ts` 完整分批文本、工具参数与图片；从 transcript 恢复工作集引用的正文；摘要容量与推理生成容量分别约束 |
| 窗口安装 | `context-compaction-commit.ts` / `context-window-snapshot.ts` 捕获来源与指纹；`SqliteThreadStore.commitContextCompaction` 在写入队列内校验和提交，过期结果不破坏 writer |
| 计量与恢复 | `context-token-calibration.ts` + `thread.context_usage_calibrated` 跨 turn 持久化实际 input 校准；原生 `mode` 保持旧 metadata 兼容；源消息恢复继续使用已有检查点依赖 |

## 验收

检查压缩是否正确，要分别看两件事。协议与恢复测试验证失败时保留原历史、安装期间的用户修正不会消失、换模型后能恢复来源。真实供应商评测则让模型在连续压缩后继续同一个任务，核对它能否找到长消息中部的证据、遵守最近的修正并完成交付。运行方法和结果解读见[上下文压缩真实供应商评测](../../development/testing.md#上下文压缩真实供应商评测)。
