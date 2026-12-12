# Contracts

[共享契约源码](../../../packages/contracts/src/) · [协议边界与事件去向](../../architecture/runtime-boundary-matrix.md)

Contracts 是 main、preload、renderer 和 runtime 的共享协议层。它只定义数据、事件、client method 和纯投影，不执行 I/O。

## 为什么单独成包

跨层能力如果只在实现端定义类型，会出现：

- Renderer 和 runtime 的字段逐渐漂移。
- Preload 暴露比 main 实际支持更多的方法。
- Event 写入成功但 reducer 不认识。
- SWE/app-server 与普通 runtime 对同一状态产生不同解释。

因此新跨边界能力先定义 contract，再实现上下游。Core 通用协议进入本包；单一业务 Feature 的协议进入其 `/contracts`，renderer UI 插槽契约进入 `packages/renderer-contracts`。

## 按调用方选择契约

| 读者要确认什么 | 入口 |
| --- | --- |
| 界面应怎样还原线程；新增事件会影响哪些消费者？ | [线程与事件](threads-and-events.md)解释序号和重放，从[事件定义](../../../packages/contracts/src/events.ts)追到对应的 reducer。 |
| 本机请求允许哪些参数；响应和事件怎样回到窗口？ | [Core 请求契约](../../../packages/contracts/src/http.ts)与[传输边界](transport-and-data.md)。Electron 的固定桥方法在[桌面契约](../../../packages/contracts/src/desktop.ts)。 |
| 模型调用的通用输入和流式输出如何表示？ | [通用模型请求与流事件](../../../packages/contracts/src/provider.ts)。供应商设置、具体协议适配和目录由[模型服务](../../features/model-provider.md)维护。 |
| 扩展和应用如何查询后端，增量读取记录？ | [请求与返回类型](../../../packages/contracts/src/runtime-api/index.ts) · [事件与工具输出分页](../runtime/runtime-api.md) |
| 怎样处理设置的版本冲突和损坏？ | [Feature 设置类型](../../../packages/feature-core/src/settings.ts) · [设置管理接口](../runtime/runtime-api.md#feature-设置的版本与恢复) |
| SWE 客户端看到的通知与桌面事件有什么关系？ | [SWE 协议映射](swe-app-server.md)说明连接生命周期和映射状态。 |

只有单一业务使用的 DTO、operation、Capability 和 settings 归该 Feature 的 `src/contracts/`。即使 Core 仍保留某个公开或历史兼容类型，也应从业务所属 Feature 找到当前操作。

## 公共入口

`src/index.ts` 只重导出公共 contract。内部 leaf module 的类型是否公开，应由对应领域门面决定。

规则：

- 上层从 package public entry import。
- Contracts 内部保持相对 import graph 无环。
- 不在 public index 添加 runtime/main/renderer 实现。
- 不用 class instance、Date、Map、Error 等不可直接序列化对象跨 JSON 边界。
- 新字段优先 additive，并明确旧 snapshot 的 default/normalization。

`scripts/check-architecture.mjs` 会检查 contracts import cycle。

## Contract 设计

### Discriminated unions

Event、stream item、approval input 等使用稳定 discriminator。新增 variant 后，消费者应能通过 exhaustive switch 暴露遗漏。

### JSON-safe

跨 IPC/HTTP/store 的对象必须是 JSON-safe：

- 时间使用 ISO string。
- Binary 使用受限 data URL、base64 contract 或 asset ID。
- `undefined` 不作为持久化语义。
- 未知外部 payload 先收窄/清洗。

### Input 与 State 分开

例如 provider/MCP/Skill：

- Input 可以包含本次要写入的 secret。
- State 只返回脱敏状态。
- Patch 要区分“不修改”和“清空”。

### Snapshot 与 Event 分开

Event 表达状态变化，snapshot 表达 reducer 结果。不要把整个可变 thread snapshot 每次作为 event payload 写入。

## 变更顺序

1. 修改领域 contract。
2. 更新纯 reducer/mapper。
3. 更新 runtime 或 main 实现。
4. 更新 preload/client。
5. 更新 renderer。
6. 先跑 contracts tests，再跑上下游定向 tests。

常见完整路径见 [变更扩散图](../../architecture/change-map.md)。

当类型变化影响旧数据或跨进程输入时，用已有的[契约测试](../../../packages/contracts/test/)核对恢复、非法输入或实时事件与历史投影的一致性。
