# 按功能找实现

先从你在界面上看到的行为找起。例如，发送消息后模型返回的内容不对，查模型服务和 Agent 执行；同一条消息恢复后显示两次，查线程事件和界面投影。这两种问题都出现在聊天窗口，负责修复它们的代码却在不同地方。

## 按领域阅读

| 要了解或修改的行为 | 对应文档 |
| --- | --- |
| 模型连接、协议、流式回答 | [模型服务](model-provider.md) · [Agent 如何执行一轮](../core/runtime/agent-loop.md) |
| 助理、子任务、临时侧聊、目标、记忆和对话调试 | [助理](assistants.md) · [对话状态与上下文](agent-state.md) |
| 工具审批、产物、图片、Skill 和插件 | [工具与内容](tools-and-content.md) · [MCP](mcp.md) · [运行时工具调度](../core/runtime/tools-and-capabilities.md) |
| 画布、浏览器标签、操作桌面 | [设计画布](design.md) · [内置浏览器](browser.md) · [桌面控制授权](computer-use.md) |
| 定时任务、后台完成通知、GitHub PR | [自动化](automation.md) · [系统通知](notifications.md) · [Pull Request 工作台](pull-requests.md) |
| Git 变更、终端、代理、更新、沙箱、使用本机应用打开文件 | [桌面工作台功能](desktop-workbench.md) · [桌面宿主](../desktop/README.md) |
| 活跃任务、资源用量、本地工具链、故障日志 | [运行状态与环境](operations-and-environment.md) · [本机诊断](diagnostics.md) |

业务功能在[功能包目录](../../packages/features/)按包组织。例如，画布界面与稿件保存在不同的进程，但文档格式和编辑规则都由设计 Feature 维护。第一次开发新功能，可以跟着[从零接入 Feature](adding-a-feature.md)走一遍。

## Feature 的标准形态

```text
packages/features/<feature>/
├── package.json
├── tsconfig.build.json
├── src/
│   ├── contracts/   # identity、DTO、Capability、operation、settings、event
│   ├── runtime/     # use case、typed route、projection、Tool/Model service
│   ├── main/        # Electron/Node 原生资源与 IPC
│   ├── preload/     # 固定 bridge contribution
│   └── renderer/    # typed controller、messages、view contribution、scoped CSS
└── test/            # 按实际进程镜像 src
```

除 `/contracts` 外的目录都按需存在。没有行为就不创建占位入口；package 也不提供 `.` 根导出。

## 包与进程对照

要判断一个包在哪些进程生效，先看其 `package.json` 导出的入口，再查下表中对应进程的登记。例如，[Review 包](../../packages/features/review/)的稳定 Feature ID 是 `desktop-review`，包名与运行时身份可以不同。Main、runtime、renderer 的登记分别声明该进程是否必需这个 Feature。Preload 静态组合各包的桥，遇到重复的 key 会在组合时失败。

## 各执行环境如何装配

| 进程 | Composition root | 当前职责 |
| --- | --- | --- |
| Runtime | [runtime-feature-composition.ts](../../packages/desktop-runtime/src/composition/runtime-feature-composition.ts) | 注入 route/settings/event reader/store/AgentLoop 等 host Capability，绑定 Feature service |
| Main | [builtin-main-features.ts](../../apps/desktop/main/src/composition/builtin-main-features.ts) | 注入窗口、凭据、proxy、runtime request 与平台资源，返回需由宿主启动的 lifecycle |
| Preload | [builtin-preload-features.ts](../../apps/desktop/preload/src/composition/builtin-preload-features.ts) | 校验 bridge 白名单和 key 冲突，组合最终 `DesktopPreloadBridge` |
| Renderer | [renderer-feature-composition.ts](../../apps/desktop/renderer/src/composition/renderer-feature-composition.ts) | 注入 typed transport/event feed/host UI bridge，生成 service 与只读 view catalog |

一个 Feature 可在不同进程拥有不同 criticality。例如 Runtime Activity 在 runtime/renderer 是 required，而 main 是 optional；各进程的失败边界应按自身职责声明。

## 常见数据与调用模式

### Typed operation

适用于 Feature-owned query/command：

```text
renderer client
  → FeatureOperationTransport
  → authenticated RuntimeHost proxy
  → RuntimeFeatureRouteRegistry
  → Feature use case
```

Operation 在 owner contracts 中声明 path、method、input/output codec、idempotency 和稳定错误，不进入通用 `DesktopRuntimeClient` 的业务 facade。

### Native bridge

适用于 Electron/OS 能力：

```text
Feature renderer
  → host-injected bridge
  → Feature preload contribution
  → fixed IPC channel
  → Feature main handler/service
```

Renderer Feature 不直接读取任意 `window.setsunaDesktop`；composition root 只注入它需要的子桥。

### Feature event 与 projection

Collaboration、Goal 等私有持久状态使用 owner codec 包装为 Core `feature.event`。Runtime projection 从固定 durable high-water 重放，renderer 接到 Core sequence owner 的失效信号后重读 typed snapshot，不维护第二套 SSE reducer。

### Renderer contribution

Settings、tool result、composer status 等视图由 Feature setup 通过 scope-bound `context.ui` 注册到 typed Slot，启动注册由 Renderer Plugin Runtime 原子提交。具体 Slot contract 在 `packages/renderer-contracts`；宿主负责布局、导航、主题和 UI primitives，Feature 负责业务 state/controller/messages/scoped CSS。React component/hook/effect 不执行注册，详见 [Renderer Plugin Runtime](../designs/current/renderer-plugin-runtime.md)。

## Required 与 Optional 的判断

- required：该进程没有此 Feature 就无法兑现基础产品能力或安全边界，setup 失败必须阻止 ready。
- optional：失败后 Core 工作台仍可安全工作，并有 no-op/fallback 或明确不可用状态。
- 凭据缺失、远端不可达等可恢复条件通常应让 Feature `degraded`，不能滥用 setup throw。
- criticality 按进程判断，不能从某个 Feature 的产品重要性直接推导所有进程都 required。

## 新增、迁移和删除

新增 Feature 见 [Feature 从 0 到 1](adding-a-feature.md)。迁移现有 Core 能力时，应先证明单一 owner，再移动 contract/use case/settings/view，最后删除旧 facade 和双写路径。

删除 Feature 时至少处理：

1. 四个 composition root 的登记。
2. package dependency、TypeScript reference/export 和 lockfile。
3. owner 的持久 settings/event/tool-result 兼容策略。
4. host adapter、view slot 与 fallback。
5. Plugin/Skill/MCP 等外部数据是否只需保留原始文件而不再解释。
6. 架构检查、相关行为测试和受影响的功能指南。

完整规则见 [Feature Composition](../architecture/feature-composition.md) 和 [Feature Core](../core/feature-core/README.md)。
