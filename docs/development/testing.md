# 测试与验证

测试按模块放在独立 `test/`，镜像生产 `src/`。生产目录不放 `*.test.*`，构建 tsconfig 不包含测试。

新增、修改或重写测试前，必须完整阅读 [测试编写规范](writing-tests.md)。本文维护运行命令、测试分层和验证范围，测试价值与编写规则统一在该规范中维护。

| 当前修改 | 先看 |
| --- | --- |
| 只修改说明或示例 | [文档验证](#文档验证) |
| 调整业务逻辑、契约或跨进程调用 | [首次准备](#首次运行完整测试) · [定向测试](#定向测试) · [模块对照](#模块对应) |
| 调整依赖边界或构建 | [类型与架构](#typecheck-与-architecture) · [Lint 与构建](#lint-与-build) |
| 排查持久化、长对话或流式性能 | [事件投影](#feature-projection-冷重放基准) · [长对话和 Markdown](#长对话与流式-markdown-基准) |
| 比较模型执行策略 | [任务对照评测](#harness-任务对照评测) · [真实供应商压缩评测](#上下文压缩真实供应商评测) |

## 首次运行完整测试

在新检出的仓库安装依赖后，部分测试的子进程会从共享包的 `dist/` 读取 JavaScript。首次运行 `pnpm test` 时，按顺序准备这三个包，然后运行两个测试套件。

```bash
pnpm build:contracts
pnpm build:feature-core
pnpm build:renderer-ui
pnpm test
```

如果只运行完整单元套件，只需先构建 contracts，再运行 `pnpm test:unit`。已有最新产物时可以直接运行对应的测试。CI 在安装依赖后也按套件准备这些包。[CI 配置](../../.github/workflows/ci.yml)

## 测试层

### Unit / lightweight

```bash
pnpm test:unit
```

覆盖：

- Contracts reducer/mapper。
- Runtime 协作者和 adapter。
- Main 纯逻辑/service。
- Renderer helper、hook 和组件中的业务行为、数据处理、状态流转和实际功能交互。
- Scripts。

### Integration

```bash
pnpm test:integration
```

覆盖较重链路：

- Agent loop。
- Runtime server。
- SQLite/文件 watcher。
- MCP fixtures。
- Git/review。
- Shell/PTY。

每个集成测试进程使用最多两个独立 `forks` worker 并行执行文件，同一文件内的测试仍串行。Fixture 必须使用独立临时数据目录、随机 loopback port 和 Electron userData，并负责清理子进程。并发保持较低，避免 Electron、编译器和 PTY 子进程争抢资源。

排查时可用 `pnpm test:integration --no-file-parallelism` 恢复串行执行；不要关闭文件隔离来提速。

### Release

```bash
pnpm test:release
```

先准备固定版本 bundled ripgrep，再运行必须在各打包平台验证的 Main、Git、路径、Shell、Store、workspace 和构建脚本门禁。完整 unit 套件由 release workflow 的单独 quality-gate job 运行一次，不在三个打包目标重复执行纯 Contract/Renderer 测试。

### All

`pnpm test` 依次运行 unit 和 integration。`pnpm test:all` 使用默认全量串行 Vitest 配置。CI 使用的 runner 与分片见 [CI 工作流](../../.github/workflows/ci.yml)。

## 定向测试

先确认 package script 和 Vitest config，再从已有命令派生：

```bash
pnpm test:unit packages/contracts/test/thread-events.thread-state.test.ts
pnpm test:unit apps/desktop/renderer/test/unit/services/runtime-client/client.test.ts
pnpm test:integration packages/desktop-runtime/test/integration/agent-loop/queued-turn-inputs.test.ts
```

定向检查用于开发阶段定位问题。修改共享 Renderer 组件或跨进程 Contract 后，提交 PR 前需再运行完整 `pnpm test`、`pnpm typecheck` 与 `pnpm lint`，覆盖间接受影响的使用方；只通过新增或修改文件的测试不能代表 CI 通过。复现某个 CI 失败时，构建该 job 需要的共享包，使用该 job 的测试筛选或分片参数。

原生 Electron 集成测试偶发失败时保留注册、启动和错误事件等阶段信息。单次重跑成功只能说明未复现，不能作为根因已修复的依据；不要通过跳过用例、放宽断言或增加重试掩盖失败。

保留 pnpm、runner 和 config，不直接用 `npx vitest`。文件过滤器直接跟在 script 后面；不要额外插入 `--`，当前 runner 会因此忽略文件过滤并运行全套。

## 模块对应

| 改动 | 优先测试 |
| --- | --- |
| Contract/event | `packages/contracts/test/` |
| Runtime loop | `packages/desktop-runtime/test/loop/` + `integration/agent-loop/` |
| Runtime route | `packages/desktop-runtime/test/server/` + `packages/desktop-runtime/test/integration/runtime-server/` |
| Store | `packages/desktop-runtime/test/adapters/store/` + legacy/recovery fixture |
| Provider | `packages/features/model-provider/test/` + runtime history/compaction integration |
| Tool/MCP/Skill/Plugin | 对应 adapter + AgentLoop integration |
| Main | `apps/desktop/main/test/unit/<domain>/` |
| Feature package | 使用 `packages/features/<feature>/test/` 中与进程入口镜像的 unit/integration tests |
| Renderer | `apps/desktop/renderer/test/unit/` 镜像 feature |
| Build/release script | `scripts/test/` + `test:release` |

## Typecheck 与 architecture

```bash
pnpm typecheck
```

会先执行：

- Layer dependency 检查。
- Contracts cycle。
- `src/` 测试隔离。
- Build artifact 测试隔离。
- 单文件/目录密度。

架构检查从静态 import 和可分析的调用判断 Feature 边界。公共持久标识改名时，另行检查所属 Feature 的 decoder、migration 和旧数据恢复测试。架构检查通过后再运行 TypeScript project references。

## Lint 与 build

```bash
pnpm lint
pnpm build
```

Lint 检查源码规范。Build 验证：

- Contracts/runtime 编译。
- Main/preload/runtime bundle。
- Renderer Vite build。
- 跨包产物引用。

文档-only 不需要跑全 build。

## 文档验证

纯文档修改先按[维护指南](documentation.md#提交前核对)检查相对链接、标题锚点、源码和测试入口、示例与脚本。再从根目录检查工作区差异。

```bash
git diff --check
```

涉及包边界或架构检查脚本时，运行 `pnpm check:architecture`；修改 TypeScript、package script 或构建图时按影响面追加 `pnpm typecheck` 和相关脚本测试。文档中的示意树只解释职责，不做目录镜像校验。

## Feature projection 冷重放基准

手动运行真实 SQLite reader 基准：

```bash
pnpm benchmark:feature-projection
pnpm benchmark:feature-projection --events=10000,50000,100000 --runs=3
```

基准比较单个与两个并行 projection 的全量重放，以及已有 durable checkpoint 时的新 projection 恢复，输出耗时、读取页数和记录数。它在同一进程中创建新的 projection store，不清除 OS page cache，也不等价于完整应用冷启动。

Goal 与 Collaboration 使用可重建的持久 checkpoint。从相同事件历史分别做全量重放和 checkpoint 恢复，比较结果与读取记录数。修改 key、codec 或恢复逻辑时，再覆盖旧缓存、损坏缓存和检查点之后的事件。

基准不进入普通 CI；在目标平台和代表性硬件上保存对比结果，不把跨机器数字当作统一阈值。启动链路变更还需遵循 [启动性能约束](../architecture/runtime-flows.md#启动性能约束硬性)，验证慢任务、失败和取消不阻塞核心就绪。

## 长对话与流式 Markdown 基准

以下基准使用合成输入。比较两次修改时，保持运行平台、Node 版本和依赖一致。记录完整输出，分别看数据量和处理耗时。

```sh
pnpm benchmark:large-thread
pnpm benchmark:streaming-markdown
pnpm benchmark:streaming-markdown --reduced-motion
```

| 入口 | 实际工作负载 | 如何读结果 |
| --- | --- | --- |
| [长对话](../../scripts/benchmark-large-thread.ts) | 1700 条消息的 Goal 样本对比同一页携带完整和精简请求记录时的大小。另有 430 条消息与三份合成二进制删除记录。检查从末尾 160 条消息还原整轮删除范围，按 64 KiB 和 16 KiB 分片处理模拟事件流。 | 先看 `goalPage` 内的字节数，再对比原快照与投影体积、文件索引、单文件预览、删除范围、二进制差异生成和分片处理。该脚本不打开界面或访问网络。 |
| [流式 Markdown](../../scripts/benchmark-streaming-markdown.ts) | 在 happy-dom 驱动真实 Hook，使用模拟 60 Hz 时钟，完成时核对全文，卸载后检查是否仍有排队工作。 | 用 `--reduced-motion` 模拟关闭系统动画，对比 `streamedCommits` 所示的流式发布次数。`parsing` 和 `markdownRendering` 的中位数和 P95 分开看。结果不能推算 Electron 窗口的实际帧率。 |

## Harness 任务对照评测

要判断程序化工具或 Goal 验收是否改善交付，选一组有明确完成条件的任务。用相同模型、预算、权限和初始工作区，分别运行基线版本和待评版本。逐项核对交付物，记录用户补充提醒的次数、模型与工具调用次数、缓存 Token、实际费用和总耗时。调完配置后，再用事先留出的任务复验。

评测前约定成功条件。[早期方案](https://github.com/Setsuna-Agent/setsuna-desktop/blob/80a85708deb454203ee9c7979eaeb516f7a95d66/docs/designs/current/harness-execution.md#验证)曾建议将完成率提高约 10 个百分点作为目标。如果完成率持平，也可以检验费用或耗时能否下降约 25%。只有同条件对照得到的差值才可作为收益报告。

## 上下文压缩真实供应商评测

**该命令会调用真实供应商并产生用量。** 仅手动评测时运行，不进入普通测试或 CI。[评测入口](../../packages/desktop-runtime/test/evaluation/context-compaction-evaluation.ts)使用临时 SQLite、合成中文证据与合成图片，不读取用户对话或修改供应商设置。

先替换示例路径、服务 ID 和模型代码。`--data-dir` 直接传给 [FileConfigStore](../../packages/desktop-runtime/src/adapters/store/file-config-store.ts)，应指向含 `config.json` 的 **runtime 子目录**，与[桌面 CLI 的数据根](environment.md#启动器和主进程自动提供的值)相差一级。`--provider` 对应已启用的服务 ID，`--model` 对应该服务已配置模型的 `code`。输出路径应选择不会覆盖既有报告的位置。

macOS 示例

```sh
pnpm benchmark:context-compaction --data-dir "/path/to/runtime" --provider provider-id --model model-code --output "/tmp/compaction.json"
```

Windows PowerShell 示例

```powershell
pnpm benchmark:context-compaction --data-dir "D:\path\to\runtime" --provider provider-id --model model-code --output (Join-Path $env:TEMP 'compaction.json')
```

默认比较前台和后台两种压缩策略。每种策略连续执行五轮，合成任务包含工具结果、用户中途修正和图片。每轮要求只安装一个检查点，再让模型续跑；第三轮后重开 SQLite 核对恢复，两种策略还检查取消请求是否改变历史。

| 要复跑的场景 | 参数 |
| --- | --- |
| 固定所选模型生成可移植交接 | `--portable` |
| 第四轮更换续跑模型，并收紧本地窗口 | `--switch-provider <id> --switch-model <code>` |
| 与另一个版本的 compactor 比较 | `--baseline-root <worktree>`；该检出必须能解析依赖。两侧共用当前供应商传输层。 |
| 只跑所需策略 | `--strategies foreground` 或 `--strategies foreground,background` |
| 显式使用代理 | `--proxy <url>`，按需添加 `--proxy-bypass host-a,host-b`；默认直连。 |

在 `--output` 指定的 JSON 中逐轮查看交付字段是否正确、工具回查次数、检查点、窗口余量、用量与前台阻塞时间，同时保留失败轮次。后台场景人为重叠一秒工作，固定五轮的结果仅用于比较同一合成任务；生产延迟分布和自然压缩频率需要单独采样。[评测实现](../../packages/desktop-runtime/test/evaluation/context-compaction-evaluation.ts)

## 测试编写规则

详见必读的 [测试编写规范](writing-tests.md)，涵盖高收益测试的判断、低价值用例的删除、真实边界与 mock、异步时序、环境隔离和不稳定测试处理。
