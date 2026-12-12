# 连接 MCP 服务

要让 Setsuna 调用已有服务，在能力管理中打开 MCP。要让其他 Agent 读取 Setsuna 当前的画布，请到稿件的[设计设置中开启外部访问](design.md#在外部-agent-中读取设计)。两种场景的连接方向不同。

## 连接并选择工具

1. 点「创建」，选择「手动配置 MCP」进入「新增 MCP 服务」。希望由 Agent 帮忙安装时，选择「用对话安装 MCP」。
2. 填写稳定的「标识」，保存后无法更改。名称留空时沿用标识。选好传输方式，按下表填入服务提供的信息。
3. 在「工具权限」点「获取工具」，核对返回列表，只选择任务需要的工具。确认保存并启用服务。若需要登录，按详情页「连接」提示完成授权，必要时重新获取工具。
4. 在对话里尝试一次可以核对结果的只读调用。工具列表读取成功后，个别工具仍可能要求额外权限。再次要求授权时先核对服务和所需权限。

| 表单项 | 本机进程 `stdio` | 远程服务 `streamable HTTP` |
| --- | --- | --- |
| 入口 | 分开填写命令、参数与工作目录。确认桌面进程能找到可执行文件。 | 填写服务给出的 MCP 端点 URL，区分服务端点和网页登录地址。 |
| 参数 | 支持每行一个、逗号分隔或 JSON 数组。单个参数内有逗号时用 JSON 数组保留原值。 | 直接请求头格式为 `Header=value`，环境变量请求头为 `Header=ENV_VAR`，每行一项。 |
| 认证与环境 | 环境变量按 `KEY=value` 逐行填写。编辑已有配置时，已保存的值不会回显，留空会保留。 | 「Bearer Token 环境变量」填保存 Token 的变量名。清空该字段可移除引用。OAuth 的 Client ID 与 Resource 按服务要求提供。 |
| 超时 | 请求、启动和工具超时以毫秒填写。 | 同左。只有需要覆盖服务默认行为时才填正整数。 |

[表单和参数解析](../../packages/features/mcp/src/renderer/McpCapabilitiesPage.tsx)按每行第一个等号拆分键值。没有键或值的行会被忽略。不要把含凭据的配置或截图发到公开反馈中。

### 复制与排查

详情操作菜单中的「复制配置」会创建默认关闭的副本，生成新的 key，保留传输、命令、地址、工具筛选和超时。副本需要重新填写环境变量、请求头或凭据，并重新发现工具。

遇到「已配置」却不能调用时，依次核对启用状态、认证、工具列表和勾选范围。缺少 Token 的提示要检查引用的变量或请求头，授权取消和重新登录见 [OAuth 接入边界](#oauth-接入边界)。

## 所有权

MCP 的协议实现与 Agent 工具业务位于 [MCP Feature](../../packages/features/mcp/)。Desktop runtime 只保留持久化、本机能力、审批事件以及与现有 REST/App Server/ToolHost 的兼容适配。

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

认证方式尚未确定的远程 MCP 返回 `unknown`。用户点击“连接”后，未配置 OAuth 且没有已保存凭据的通用 HTTP 服务先尝试匿名初始化和读取工具。收到 HTTP 401，或 HTTP 403 携带 Bearer `insufficient_scope` 挑战时，按服务声明的权限范围进入 OAuth 流程，成功匿名读取工具后在该连接有效期间返回 `unsupported`，界面显示“已连接”。读取列表、插件恢复和启动不探测远程服务。stdio 仍返回 `unsupported`，已配置 Token、OAuth 或专用认证的服务沿用原有流程。

工具目录和工具调用可以要求不同的权限。如果调用返回 401 或 Bearer `insufficient_scope` 挑战，运行时会为当前服务配置记下认证要求。用户下次点击连接时直接进入 OAuth。扩大授权时，同一签发方、客户端和目标资源下可确认的已有权限会与新权限一并请求。新授权成功后才替换原有凭据，取消或换码失败仍保留上一次授权。

默认市场中的 Vercel MCP 使用 `https://mcp.vercel.com` 和动态客户端注册。插件无需预置 Client ID 或 Client Secret，用户完成 Vercel 账号授权后才可访问工具。其他仓库插件能否导入，见[仓库来源与兼容规则](../extensions/plugins/bundles.md#从-openai-仓库安装)。

## 验证

修改认证和传输时，用 [MCP Feature 的测试](../../packages/features/mcp/test/)核对取消、认证与工具范围。修改桌面兼容面时，用 [Runtime 服务集成用例](../../packages/desktop-runtime/test/integration/runtime-server/mcp.test.ts)核对保存后的 headers/env、资源和工具是否仍能读取。SDK 由 Feature 持有，desktop-runtime 通过公开入口装配。
