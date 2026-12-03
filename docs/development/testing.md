# 测试与验证

测试按模块放在独立 `test/`，镜像生产 `src/`。生产目录不放 `*.test.*`，构建 tsconfig 不包含测试。

新增、修改或重写测试前，必须完整阅读 [测试编写规范](writing-tests.md)。本文维护运行命令、测试分层和验证范围，测试价值与编写规则统一在该规范中维护。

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

CI 使用 Vitest 原生 `--shard=1/2`、`--shard=2/2` 将完整单测套件分到两个独立 runner，保留文件隔离；本地 `pnpm test:unit` 仍运行完整套件。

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

CI 使用 Vitest 原生 `--shard=1/2`、`--shard=2/2` 将完整集成测试套件分到两个独立 runner；本地 `pnpm test:integration` 仍运行完整套件。

每个集成测试进程使用最多两个独立 `forks` worker 并行执行文件，同一文件内的测试仍串行。Fixture 必须使用独立临时数据目录、随机 loopback port 和 Electron userData，并负责清理子进程。并发保持较低，避免 Electron、编译器和 PTY 子进程争抢资源。

排查时可用 `pnpm test:integration --no-file-parallelism` 恢复串行执行；不要关闭文件隔离来提速。

### Release

```bash
pnpm test:release
```

先准备固定版本 bundled ripgrep，再运行必须在各打包平台验证的 Main、Git、路径、Shell、Store、workspace 和构建脚本门禁。完整 unit 套件由 release workflow 的单独 quality-gate job 运行一次，不在三个打包目标重复执行纯 Contract/Renderer 测试。

### All

`pnpm test` 依次运行 unit 和 integration。`pnpm test:all` 使用默认全量串行 Vitest 配置。CI 的类型检查、lint 和两个测试套件的分片安排见[构建与发布](build-and-release.md#ci)。

## 定向测试

先确认 package script 和 Vitest config，再从已有命令派生：

```bash
pnpm test:unit packages/contracts/test/thread-events.thread-state.test.ts
pnpm test:unit apps/desktop/renderer/test/unit/services/runtime-client/client.test.ts
pnpm test:integration packages/desktop-runtime/test/integration/agent-loop/queued-turn-inputs.test.ts
```

定向检查用于开发阶段定位问题。修改共享 Renderer 组件或跨进程 Contract 后，提交 PR 前需再运行完整 `pnpm test`、`pnpm typecheck` 与 `pnpm lint`，覆盖间接受影响的使用方；只通过新增或修改文件的测试不能代表 CI 通过。需要复现 CI 时，按 workflow 分别运行 unit/integration 的两个分片，并准备 workflow 声明的依赖构建。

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

然后运行 TypeScript project references。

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

纯文档修改检查相对链接、源码/测试入口、命令是否仍有效，并运行：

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

Goal 与 Collaboration 已使用版本化、可校验的持久 checkpoint；基准用于评估现有缓存效果与历史规模变化，不再作为“是否首次引入 checkpoint”的待办。检查点可重建，不能代替事件真源；修改其 key、codec 或恢复逻辑时验证旧缓存、损坏缓存和事件尾回放。

基准不进入普通 CI；在目标平台和代表性硬件上保存对比结果，不把跨机器数字当作统一阈值。启动链路变更还需遵循 [启动性能约束](../architecture/runtime-flows.md#启动性能约束硬性)，验证慢任务、失败和取消不阻塞核心就绪。

## 上下文压缩真实供应商评测

```bash
pnpm benchmark:context-compaction --data-dir /path/to/runtime --provider provider-id --model model-code --output /tmp/compaction.json
```

该命令从现有配置读取指定模型与凭据，使用临时 SQLite、合成中文证据和合成图片；不读取用户对话或修改供应商设置。它会调用真实供应商并产生模型用量，因此只手动执行，不进入普通测试或 CI。

默认比较新实现的前台与后台路径，每条路径连续压缩五次并实际续跑，包括多次用户修正、工具回查落盘、第三轮后重启与取消验证。每轮强制检查恰好安装一个检查点，输出任务字段校验、回查次数、token 用量、窗口余量与前台阻塞时间。`--portable` 固定使用所选模型做可移植交接；`--switch-provider <id> --switch-model <code>` 在第四轮更换续跑模型并收紧本地窗口。后台比较人为重叠一秒工作，不能据此推断生产延迟分位数或自然压缩频率。

`--baseline-root /path/to/detached-worktree` 可以加载旧版 runtime compactor，策略变为 `baseline,foreground,background`；旧 worktree 需能解析依赖。基线仍共用当前供应商传输层，衡量 runtime 窗口与交接行为，不等价于运行旧版完整应用。`--strategies foreground,background` 可缩小范围。

默认使用直连；需要代理时显式传入 `--proxy <url>`，可通过 `--proxy-bypass host-a,host-b` 指定直连主机。评测不更改应用的代理设置。详细方法、真实失败和一次性数字见[压缩验收记录](../designs/history/context-compaction-evaluation-2026-10-30.md)。

## 测试编写规则

详见必读的 [测试编写规范](writing-tests.md)，涵盖高收益测试的判断、低价值用例的删除、真实边界与 mock、异步时序、环境隔离和不稳定测试处理。
