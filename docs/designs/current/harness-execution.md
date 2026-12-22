# Harness 执行与验收

Runtime 用三个机制处理长任务。模型可以通过 [`run_code`](#程序执行协议) 组合已获准的工具调用，通过[工具结果引用](#工具结果与原文回读)回读之前的大段输出。对于用户显式创建的 Goal，提交完成前还要[独立核对交付证据](#goal-验收与修复状态机)。

## 程序执行协议

工具调用由 [runtime 工具协调器](../../../packages/desktop-runtime/src/loop/tools/programmatic-tool.ts) 调度，JavaScript 在[独立 QuickJS worker](../../../packages/desktop-runtime/src/adapters/tool-program/quickjs-worker.ts) 内执行。每个嵌套操作都以最终参数经过原有工具权限、审批和 hooks。

```text
run_code({ code }) → disposable Worker / QuickJS WASM
                   → tools.NAME(args)
                   → 有界调度 → 现有 ToolHost / hooks / approval
                   ← { content, tool_call_id, result_id?, data? }
                   → text / print → 父工具结果 → 下一次模型采样
```

- 当前各供应商共用 JSON tool schema，入口为 `run_code({ code })`。支持 JavaScript、顶层 `await`、`Promise.all` 和条件/循环。
- 每次执行创建新的 QuickJS context；普通变量消失。`text`、`print`、`console.log` 输出文本，根表达式返回值和中间工具结果不自动进入模型上下文。工具失败会拒绝 Promise。已运行命令的普通非零退出返回 `data.exitCode`，脚本需显式判断。
- `tools` 只包含当前请求经过权限过滤的 host 工具及 runtime 的 `search_tools` / `read_tool_result`。`ALL_TOOLS` 提供名称与描述，未知 schema 用 `search_tools` 查询。Goal、协作、AppServer 动态工具与递归 `run_code` 不进入程序目录。
- 程序没有 Node、宿主文件系统、网络、包导入能力；真实外部操作必须走工具代理。引擎及内嵌 WASM 仅在首次执行时由 Worker 加载，runtime ready 不等待它。
- 嵌套工具继续发布开始/结束事件和 transcript-only 结果，程序可从 `content` 读取处理后的文本。`read_file` 另提供不含文件头的 `text`，有效 JSON 值也可以直接读取 `data`。图片等附件复用既有资产链路附加到父结果。工具批次另行返回记忆保存状态：成功的 `remember_memory` 即使后续脚本失败也抑制轮次结束时的重复自动保存，保存失败则保留既有兜底逻辑。
- [二进制写入和 ZIP](../../core/runtime/tools-and-capabilities.md#程序化工具调用)复用受控工具通道，未完成的二进制调用合计最多 64 MiB。运行时只向摘要模型提供可见的结果正文和调用状态，不能通过 `toolRuns.resultPreview` 重发过滤掉的中间数据。
- `store(key, value)` 保存 JSON，`load(key)` 返回反序列化副本，状态仅在线程内共享。最多 128 键、单值 2 MiB、线程总计 4 MiB；最多保留八个线程的状态，达到上限淘汰最久未使用且无运行程序的线程。执行退出时回传一次有界快照，避免连续 store 淹没宿主 IPC；强制终止可能丢失本次尚未同步的写入。删除线程或关闭 runtime 清理状态，不跨重启恢复。
- 每个线程同时最多一个程序，runtime 最多四个；每个程序最多 64 次工具调用、六个可并行操作、64 MiB QuickJS heap、64 KiB 文本输出。源码 32 KiB、单次工具参数 256 KiB、桥接值 2 MiB。大文本可通过 `result_id` 分页读取。
- 120 秒是执行截止时间，包含工具等待；取消/到期/失败终止 Worker、取消排队和在途工具并等待收口。已经产生的工具副作用不回滚，重试前必须检查。写操作依赖原有事务与权限机制。

示例：

```javascript
const pages = await Promise.all([
  tools.read_file({ file_path: 'README.md' }),
  tools.read_file({ file_path: 'package.json' })
]);
store('inspection', pages);
text(pages.map(page => ({ call: page.tool_call_id, excerpt: page.content.slice(0, 500) })));
```

## 工具结果与原文回读

工具结果首次返回时按工具的可见上限处理。超限结果在消息中保留首尾，原文保存成功时附上 `result_id`，可用 `read_tool_result` 分页读取。触及本地单条存储上限时，只保存前缀，并用 `locally_truncated` 标记。[工具输出限长与存储](../../core/runtime/tools-and-capabilities.md)

后续采样沿用工具消息首次可见的正文。请求超过自动压缩阈值时，运行时直接压缩当前对话历史。线程存储配额淘汰旧原文后，已写入消息的内容仍可用于采样和压缩。[上下文压缩](context-compaction.md)

## Goal 验收与修复状态机

`update_goal({ status: 'complete' })` 不直接提交完成：

1. 读取原始 objective、当前模型配置、作用域指令及历史证据。证据最多 60 条/64 KiB，记录工具参数、消息 ID、成功/错误和截断标记；按事件序号把工具执行与结果消息配对，优先使用完成事件中的最终参数，再以稳定消息 ID 索引，避免同轮/跨轮复用 tool call ID 或模型协议改写造成串联。项目指令保留 role/source/trust 信息。
2. 使用当前任务模型独立采样，禁止工具调用，90 秒截止，要求逐项 JSON 结论。模型请求在 Goal 修改队列之外执行，取消、暂停和清除不等待验收响应。验收 token 进入现有用量链路及 Goal 累计计量；普通非 Goal 回答不增加验收采样。
3. 写回时重新进入修改队列，以读取时的事件序号检查 Goal 修订，并再次校验取消与当前状态；编辑后改回原目标也会使在途验收失效。仅当前修订的结论可写入 `goal.verification-recorded@1`。检查项、证据 ID 或通过条件无效、非正常结束或无法验证都返回缺口，不默认成功。
4. 失败返回执行模型继续修复；同一 turn 三次失败把 Goal 置为 blocked，并登记待结算的退出消息。最终轮次用量结算后，仅发布一次带具体缺口和最终用量的退出总结；清除、替换或恢复 Goal 不沿用旧退出标记。用户继续后仍走现有调度规则。
5. 通过只建立本 turn 的待完成标记。后续非 Goal 工具操作或用户消息使它失效，终止前提示重新验收；最终结算再检查一次。只有最终回答正常结束才提交 complete，截断、取消、异常或重启均不能误完成。

该机制是独立证据审查，不是形式化证明：同一模型仍可能判断错误；未经过 runtime 事件的外部文件变更不自动失效，纯图片/二进制交付物也未做独立内容验收。不得宣称它能替代实际行为测试，或把执行模型的成功声明当作外部工作证据。

## 验证

| 改动涉及什么 | 怎么复核 |
| --- | --- |
| 工具审批、并发、取消或打包 | [程序执行集成测试](../../../packages/desktop-runtime/test/integration/adapters/tool-program.test.ts)在实际 Worker 中验证取消与线程隔离。[打包测试](../../../scripts/test/tool-program-bundle.test.ts)用生产 esbuild 配置生成 CJS Worker 并加载内嵌 WASM。跨平台交付还要检查对应平台的 release gate。 |
| 工具原文丢失或窗口仍过大 | 核对首次超限后的原文回读，以及连续采样和自动压缩使用的工具结果。[Shell 输出回读测试](../../../packages/desktop-runtime/test/integration/agent-loop/shell-output-recovery.test.ts) · [工具结果与压缩集成测试](../../../packages/desktop-runtime/test/integration/agent-loop/tool-catalog-and-results.test.ts) |
| Goal 在无证据、取消或目标已编辑时完成 | [验收集成测试](../../../packages/desktop-runtime/test/integration/agent-loop/goal-verification.test.ts)与[并发验收测试](../../../packages/desktop-runtime/test/integration/agent-loop/goal-verification-concurrency.test.ts)核对修复上限、最终计量和迟到结论。 |

运行方式见[定向测试命令](../../development/testing.md#定向测试)。要衡量真实任务的完成率、费用和耗时，按[任务对照评测](../../development/testing.md#harness-任务对照评测)复核。
