# MCP Feature

如果你已经有 MCP 服务，在 MCP 管理页点「新增 MCP 服务」，按服务提供的配置填写本机命令或远程地址，点「获取工具」并选择允许使用的工具。需要登录的服务按「连接」提示完成授权。要让其他 Agent 读取 Setsuna 当前的画布，请到稿件的[设计设置中开启外部访问](design.md#在外部-agent-中读取设计)。

MCP 的协议实现与 Agent 工具业务位于 `packages/features/mcp/`。Desktop runtime 只保留持久化、本机能力、审批事件以及与现有 REST/App Server/ToolHost 的兼容适配。

## 所有权

```text
desktop-runtime composition
  ├── FileMcpStore
  ├── credential store / proxy fetch / openExternal
  ├── McpElicitationCoordinator
  └── bindable control + ToolHost adapter
         ↓
feature-mcp/runtime
  ├── SDK connection / stdio / streamable HTTP
  ├── OAuth / callback
  ├── tools / resources / result normalization
  └── McpControl + McpRuntimeToolService

renderer composition
  └── feature-mcp/renderer
         ├── typed operation client
         └── MCP snapshot + mutation service
```

MCP 客户端 SDK 由 `packages/features/mcp` 持有。Feature 的公共 runtime export 只有 `mcpRuntimeFeature`，SDK manager、OAuth coordinator 和协议适配器都留在包内。[设计 MCP](design.md#在外部-agent-中读取设计) 的 stdio 服务入口由 Design Feature 持有。

## Contracts 与 Capability

`packages/features/mcp/src/contracts/` 定义：

- `McpRuntimeHost`：store、凭据、代理网络环境、外部 URL 与 elicitation 的窄宿主输入。
- `McpControl`：server 配置事务、OAuth、tools/resources、snapshot、thread release。
- `McpRuntimeToolService`：Agent ToolHost 需要的工具目录、prompt、preview、执行与进度。
- MCP management typed operations：server 列表、发现工具、保存、启停、删除与 OAuth 登录/登出。
- `McpRendererService`：renderer snapshot、mutation 和迟到请求收敛。

配置写入由 `McpControlService` 收口：写 store 后只失效一次对应连接。调用方只传 `serverKey` 或线程上下文，不传 SDK connection scope；discovery、status、resource 与 thread scope 由 feature 内部生成。

## Runtime 组合与生命周期

`runtime-factory.ts` 创建 `FileMcpStore`、`McpElicitationCoordinator`、`BindableMcpControl` 和 `McpToolHostAdapter`。`runtime-feature-composition.ts` 向 required `mcpRuntimeFeature` 提供宿主 capability，并在激活后绑定 control/tool service。

Feature setup 只创建 manager 和 idle cleanup timer，不主动连接 server。连接由 discover/list/call/snapshot/login 首次触发；manager shutdown 登记在 `FeatureScope`，所以 server 关闭只 dispose feature composition，不直接持有 SDK manager。

同一个 `ToolExecutionContext` 会映射为稳定的 feature context，保证模型看到的 `mcp__server__tool` 在 preview/run 阶段仍指向同一工具。SDK progress 经 `onProgress` 转换为常规 tool output delta。

工具目录附带真实 server key、显示名和说明，供 runtime 关联插件并生成搜索摘要。
单个 server 发现失败不会阻止其他 server 的工具使用；失败原因按当前 context 保存，
遮蔽配置中的凭据、认证头和 URL 后，经现有外部工具上下文提供给模型。
下一步骤重新发现成功后不再携带旧错误；取消会继续向上抛出，不作为发现失败吞掉。

## 宿主兼容面

- `/v1/mcp/*` 路径和 response DTO 不变，由 route 调用 `McpControl`。
- renderer 管理面通过 `/v1/features/mcp/*` typed operations 调用同一个 `McpControl`，不进入统一 `DesktopRuntimeClient`。
- App Server 的 reload/login/logout 调用同一 control。
- Skill/Plugin coordinator 依赖 feature contracts，并继续使用宿主 store 完成原有安装事务。
- 宿主 Capabilities 页面继续负责统一导航和视觉适配；MCP snapshot/client/mutation 由 Feature renderer service 持有，`mcp.json` 格式/位置不变。
- elicitation 仍由 desktop runtime 接入 approval/event；URL elicitation 由 feature 打开系统 URL 后等待完成通知。
- 启动时的旧凭据迁移先检查 `mcp.json` 是否含内联环境变量或静态请求头；没有待迁移值时不探测原生凭据存储，避免仅启动应用就触发钥匙串授权。

MCP server 的启用状态和 allow/deny 工具范围是执行边界。工具结果、resource 和 server instructions 始终按外部不可信上下文处理。

## OAuth 接入边界

`packages/features/mcp/src/runtime/adapters/sdk/mcp-oauth-callback-server.ts` 在每次登录时监听 `127.0.0.1` 的动态端口，回调路径为 `/oauth/callback`；不能把该端口当成固定平台注册值。监听器校验随机 state，支持取消，默认等待上限为 5 分钟，并在流程结束后关闭。关闭时主动释放浏览器留下的预连接，避免回调已收到后仍等待 socket 退出而阻塞登录结果。登录的取消信号同时传入元数据发现和令牌交换请求，保证关闭登录请求或退出 runtime 时能够结束网络等待、释放回调连接与数据库所有权。

取消登录会清除本次认证错误；`OPERATION_CANCELLED` / `AbortError` 保留取消语义，不包装成 MCP 操作失败。Renderer 对取消保持静默，真实连接失败通过共享 Toast 反馈，重试时清除旧错误；详情卡片不再另行显示同一条认证红字。

手填配置支持 Client ID 和 Resource；静态 Client Secret、显式 scopes 和固定回调端口没有对应配置面。需要这些能力的平台必须先适配实际认证链路。插件导入成功只代表声明兼容，不证明平台准入、账号权限或 OAuth 登录已经验证。

GitHub 官方远程 MCP 使用 Setsuna 已注册的 OAuth App 和 Device Flow，无需本机回调监听。`contracts/oauth-endpoints.ts` 持有插件导入与运行时共用的官方端点判断；导入器可将该端点附带的宿主专用 OAuth 客户端声明转换为 Setsuna 登录流程，不保存或使用包内 Client Secret 与固定回调地址。手动设置其他 Client ID 时保留通用 OAuth 流程。具体 Bundle 转换与凭据优先级见 [GitHub 插件认证](../extensions/plugins/bundles.md#本地-codex-插件兼容)。

未配置 OAuth Client ID/Resource 且没有已保存凭据的远程 MCP 返回 `unknown`，表示尚未发现认证方式，仍提供“连接”操作；不能据此判定不支持 OAuth。OAuth 元数据发现和动态客户端注册由连接流程按需执行，读取列表、插件恢复和启动不增加网络探测。stdio 仍返回 `unsupported`，已配置 Token 或凭据配置错误的连接沿用原有处理。

默认市场的筛选策略由 `packages/desktop-runtime/src/adapters/plugin/repository-plugin-catalog.ts` 维护，见 [仓库插件接入](../extensions/plugins/bundles.md#从-openai-仓库安装)。重新接入被排除的平台时，应重新核实平台要求与授权链路，不沿用历史申请步骤。

Vercel 已恢复到默认市场，使用官方 `https://mcp.vercel.com` 端点和现有 OAuth 流程。其动态注册端点接受 `Setsuna Desktop` 的公开客户端声明与动态 loopback 回调，无需在插件中预置 Client ID 或 Client Secret。注册成功与授权页可访问不等于账号授权完成；实际登录和工具访问仍需用户完成 Vercel 授权。

## 验证

- `packages/features/mcp/test/`：operation codec、renderer 收敛、SDK transport、OAuth、elicitation、control 事务、Tool service 与 Feature lifecycle。
- `packages/desktop-runtime/test/adapters/mcp/`：宿主 bindable/control 与 elicitation 适配。
- `packages/desktop-runtime/test/integration/runtime-server/mcp.test.ts`：REST、headers/env、resources、tools 与配置兼容。

静态验收要求 `packages/desktop-runtime` 中没有 `@modelcontextprotocol/sdk` import，Feature 实现只由 runtime composition root 通过公开 runtime 入口装配。


详情操作菜单的「复制配置」打开创建草稿，生成不冲突的新 key，保留传输方式、命令/参数、地址、工具筛选和超时；不会携带系统凭据、环境变量值、请求头或 OAuth 登录状态。副本默认关闭且不复制工具发现缓存，保存前可以修改连接配置。
