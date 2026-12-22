# 可执行扩展 API v1

Setsuna 的可执行扩展允许插件动态注册工具、订阅 Agent 生命周期、保存隔离状态，并通过受控 UI 与用户交互。v1 是 Setsuna 原生协议，不直接兼容任意第三方扩展源码。

可执行扩展属于 Plugin Bundle v2。它与 Skill、MCP、命令 Hook 和资源共用安装事务；extension 入口只在独立 Node worker 中加载，不进入 runtime 或主 Renderer。自由页面/卡片脚本由独立 web origin 隔离，内置应用的 `webpage` 使用现有原生浏览器。

## 内置 Setsuna 工具

从侧栏打开“插件”，在市场中选择并安装所需的扩展。随应用发布的扩展包括以下几种。

- Claude Rules 兼容：在 `session.start` 中发现 `.claude/rules` 路径并追加上下文。
- 网络搜索：通过 host-managed network API 调用 Tavily keyless 服务并返回可引用来源。
- [DeepSeek 搜索](../../../plugins/deepseek-web-search/extension/entry.mjs)用插件详情页声明的密钥调用 Search API，返回可引用的网页来源。
- 图片生成：Bundle 定义 `generate_image`，通过 marketplace 专用 host bridge 使用私有 Images API 配置并保存受管图片。
- 视觉识别：Bundle 定义 `analyze_image`，通过 marketplace 专用 host bridge 复用视觉模型并校验线程附件归属。

这些实现都使用 Setsuna 原生 v1 API。历史内部 ID 仅为兼容已安装记录而保留，不在产品 UI 中展示。设计参考与第三方许可统一记录在 `plugins/THIRD_PARTY_NOTICES.md`，不再作为插件能力资源。

模型补齐用户需求统一使用 runtime 内置的 [`request_user_input`](../../core/runtime/tools-and-capabilities.md#structured-user-input)。插件工具内部的交互继续使用通用 `ctx.ui.confirm/select/input` API。

## 最小 Bundle

在本地创建 `worker-demo` 目录。这个插件提供一个 `echo` 工具，原样返回传入的文字。

```text
worker-demo/
  .setsuna-plugin/
    plugin.json
  extension/
    entry.mjs
```

把以下清单保存为 `.setsuna-plugin/plugin.json`。

```json
{
  "schemaVersion": 2,
  "id": "worker-demo",
  "name": "Worker Demo",
  "version": "1.0.0",
  "tools": [{ "name": "echo", "description": "原样返回传入的文字。" }],
  "extension": {
    "apiVersion": 1,
    "runtime": "node-worker",
    "entry": "extension/entry.mjs",
    "capabilities": ["tools"]
  }
}
```

### 激活入口

把以下代码保存为 `extension/entry.mjs`。worker 加载入口后会调用默认导出的函数，也支持名为 `activate` 的导出。`api.registerTool` 注册的工具名必须与清单顶层 `tools` 声明的名称逐一对应。

```js
export default function activate(api) {
  api.registerTool({
    name: 'echo',
    description: '原样返回传入的文字。',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
      additionalProperties: false,
    },
    execute(input) {
      return input.text;
    },
  });
}
```

### 在对话中试用

1. 从侧栏打开“插件”，在插件目录的“创建”菜单中选择“导入本地插件”，选中包含 `.setsuna-plugin` 的 `worker-demo` 目录。
2. 在 Worker Demo 详情页点击“信任并允许运行”，确认信任这份本地代码。
3. 打开详情页的“更多操作”，选择“在对话中使用”。发送“请调用 `echo`，传入文字 `hello`”。如果出现执行审批，核对插件来源和参数后批准。展开工具调用，核对结果是否为 `hello`。

### 清单约束

- `entry` 必须是 Bundle 内已存在的相对 `.mjs` 文件，不能越出 Bundle，也不能经过符号链接。
- 普通 Bundle 的 `capabilities` 至少声明一个能力，且只能使用 `tools`、`events`、`state`、`ui`、`network`；未声明的 API 不可用。
- `image-generation` 与 `vision-recognition` 是随应用 marketplace Bundle 专用的 host bridge 能力，本地侧载和 Agent 创建的 Bundle 安装时会被拒绝。
- 声明 `network` 时必须同时提供 `extension.network.allowedOrigins`，每一项都是无路径、无凭据的精确 HTTP(S) origin。
- v1 不运行安装脚本，也不替扩展执行包管理器。依赖应预先 bundle 到 `.mjs`，或作为 Bundle 内相对模块一同分发。
- Bundle 仍受 1,000 个文件、总计 32 MiB 和 manifest 256 KiB 的现有限制。

激活函数完成后，worker 才向 runtime 公布工具和事件。普通本地扩展的工具在模型侧使用稳定命名空间 `extension__<plugin-id>__<tool-name>`；名称最长 64 个字符，必要时会规范化并追加哈希，避免不同原始名称碰撞。随应用发布的受控 marketplace Bundle 可以在顶层 `tools` 元数据中声明 `exposure: "direct"` 以及并行/审批提示，用于保留 `web_search` 这类第一方稳定工具名；这些放宽项对本地和 Agent 创建的插件一律忽略。UI 和工作记录继续显示真实 Plugin 来源。

## API

### `api.registerTool(definition)`

`definition` 包含：

- `name`：扩展内唯一名称。
- `description`：提供给模型的工具说明。
- `inputSchema`：JSON Schema 对象；省略时使用开放的 object schema。
- `execute(input, ctx)`：可以返回字符串，或 `{ content, preview?, data?, containsExternalContext? }`。

扩展工具默认串行执行、支持 turn 取消，并进入 Setsuna 的标准工具审批。因为 worker 不在 OS 沙箱内，workspace-write 模式还会明确请求无沙箱执行授权；用户已经选择 `danger-full-access` 或完整免确认策略时，沿用该全局授权。只有应用控制的 marketplace Bundle 可以通过已校验 manifest 放宽单个工具的并行和审批策略。

声明 `ui` 后，工具的 `data` 可以返回 `plugin.ui-card@1` HTML/CSS/JS 卡片。新 Bundle 在 `extension.uiCards` 声明 `id/label/description/toolName/preview`，供详情页展示并使用示例数据预览。runtime 验证 schema、覆盖真实 `pluginId`；Renderer 要求 tool run 与卡片来源一致，并在独立 web origin 加载源码，插入对应 assistant timeline。卡片与预览支持普通浏览器联网、存储和远程资源，没有 host action；需要 runtime 数据和持久操作时使用独立 Plugin document 或 reactApp。完整 envelope 见 [Plugin Bundles](bundles.md#对话-htmlcssjs-卡片)。

### `api.on(eventName, handler)`

同一扩展内按注册顺序执行，扩展之间按 Plugin ID 排序。前一个 handler 返回的 `input` 会传给后一个 handler；返回 `block: true` 后不再执行后续 handler 或扩展。

handler 可以返回：

```ts
{
  block?: boolean;
  reason?: string;
  input?: unknown;
  context?: string[];
  feedback?: string;
}
```

事件：

| 事件 | payload | 可产生的效果 |
| --- | --- | --- |
| `session.start` | `{ source }` | 拦截首次/恢复/清理后的 turn，追加模型上下文 |
| `prompt.before` | `{ input, prompt }` | 改写仅发给模型的字符串输入、拦截、追加上下文 |
| `tool.before` | `{ tool, input, plugin? }` | 在审批和副作用前改写参数或拦截 |
| `tool.after` | `{ tool, input, result, plugin? }` | 替换模型可见反馈、追加上下文；工具副作用此时已经发生 |
| `compact.before` | `{ trigger }` | 在上下文压缩前拦截 |
| `turn.settled` | `{ status, content? }` | 完成、失败或取消后的清理通知；`feedback` 记为 runtime warning |

`session.start`、`prompt.before`、`tool.before`、`compact.before` 的 worker/协议错误按 fail-closed 处理。`tool.after` 和 `turn.settled` 已位于副作用或 turn 终点，错误只形成模型反馈或 warning，不反写已经完成的状态。

### `api.onUiAction(actionId, handler)`

插件详情页的 `field.secret: true` 由宿主保存到现有系统加密凭据库；宿主在调用 handler 前应用 `secretChanges`，省略或空字符串保留，`null` 明确删除。该字段不会进入 `input.values`，handler 失败不回滚已经保存的凭据。Tool/Event/UI action handler 可用 `await context.secrets.get(name)` 读取自身插件详情声明的密钥，结果是字符串或 `null`；无写入、枚举其他插件或 renderer reveal API。名称和插件归属在 host dispatch 校验，不依赖 worker helper。普通配置仍使用 `ctx.state`，密钥不得写入 state、工具结果或日志。

在插件详情页复制密钥时，输入框有新值就复制草稿。复制已保存的密钥时，宿主先核验安装包的信任状态和表单字段声明，再将凭据直接写入系统剪贴板。Renderer 只收到完成状态。插件和内置应用不能通过 Runtime API 发起这项操作。

`ExtensionSecretStore` 按需使用 `DesktopNativeBridge` 的 OS 加密凭据库，普通状态文件仅保存不可被 worker scope 访问的随机凭据引用。未使用密钥的插件不会访问凭据库；密钥初始化不进入启动就绪链路。保存与卸载共享插件 mutation gate，成功卸载删除密钥和引用；状态清理失败时从仅保留在内存中的副本恢复密钥，恢复失败明确报告。加密存储不可用时操作失败，不回退到明文文件。

声明 `ui` capability 且 manifest 包含 [`rendererUi`](bundles.md#renderer-ui宿主组件与沙箱页面) 时，extension 可以为已声明的 tree button 或 sandbox document/reactApp action 注册 handler：

```js
export default function activate(api) {
  api.onUiAction('save-preference', async (input, ctx) => {
    await ctx.state.set('preferences.view', {
      config: { label: input.values.label },
      status: { label: '已保存', detail: '设置已更新。' },
    });
  });
}
```

host 会用 `contributionId` 把 action 精确绑定到触发它的 contribution，再校验提交字段、必填值、最大长度、select option、Slot surface 和 Chat thread ID。同一 action ID 即使被多个 contribution 复用，也不会混用它们的字段集合；handler 只有在 worker 实际注册同名 action 时才会执行。

tree action 的字段位于 `input.values`；sandbox document/reactApp 通过 `window.setsunaUI.invoke(actionId, payload)` 提交的有界 JSON 位于 `input.payload`。两种输入都不能改变 action ID、contribution、scope 或 host 上下文。

`rendererUi.actions` 中的 `approval` 是可选的交互确认，不是权限授权。普通保存、应用本地数据更新和刷新声明 `{ "id": "table.save" }` 即可直接执行，handler 使用 `ctx.state.set` 持久化。需要二次确认时才添加 `approval: { title?, message }`；页面已确认的操作不应再添加它。旧 manifest 中显式声明的确认继续生效，移除保存 action 的 `approval` 即可取消逐次弹窗，无需改存储实现。安装信任、Agent 工具审批及主进程的业务检查独立生效。

Renderer UI action 不是第二套交互通道：

- `ctx.state` 的默认 scope 由触发 action 的 contribution 决定：存在 `data` 时严格使用其 `global/project/thread` scope，否则为兼容 v1 使用 `global`。host 拒绝 action 显式切换到其他 scope；使用 state 仍需 manifest 声明 `state`。
- 独立功能页 action 会收到当前 `projectId`、`threadId` 和可用的 `cwd`，用于处理当前工作区；这些上下文不会改变上面的 state scope 限制。
- `ctx.network` 仅在声明 `network` 且命中 origin allowlist 时存在。
- 不提供 `ctx.ui.confirm/select/input`，避免 action 内再创建悬空交互；也不提供图片生成或视觉识别私有桥。
- handler 返回值会被 host 忽略，Renderer 只获得 host-owned `{ status: "completed" }`；错误也只显示通用失败状态。

Plugin 详情 contribution 若声明 `stateKey`，host 会从同名 global state 记录回填表单，并只返回 contribution 已声明的合法字符串字段。action handler 应把完整字段 object 写回该 key；action 成功后 Renderer 会重新读取 canonical state。这个读取路径不会启动 worker，也不能枚举其他 state key。

### handler context

工具和事件 handler 会收到只包含当前请求信息的 `ctx`：

```ts
{
  threadId: string;
  turnId?: string;
  projectId?: string;
  toolCallId?: string;
  cwd?: string;
  signal: AbortSignal;
  state?: ExtensionStateApi;
  ui?: ExtensionUiApi;
  network?: ExtensionNetworkApi;
  runtime: { request(input: RuntimeApiRequest): Promise<RuntimeApiResponse> };
  // 以下桥只向对应的内置 marketplace Bundle 提供：
  imageGeneration?: ExtensionImageGenerationApi;
  visionRecognition?: ExtensionVisionRecognitionApi;
}
```

不向 worker 传递 runtime token、native bridge token、模型凭据或完整进程环境。

### 宿主后端 API

已信任的扩展 handler 始终提供 `ctx.runtime.request({ path, method?, body? })`。已安装内置应用的 document 页面提供相同的 `window.setsunaUI.runtime.request(...)`。两者均返回 `{ ok, status, data }`，`data` 是已解析的 JSON；非 JSON 资源返回文本或 `{ mimeType, base64 }`。4xx/5xx 保留原状态和错误数据，传输错误或无权限才 reject。

自由页面的 `window.alert/confirm/prompt` 接入主进程弹窗通道，保留同步返回值。页面使用独立 `setsuna-plugin-ui://` origin，支持普通浏览器网络、存储、worker、嵌套 frame 和 HTTP(S) 表单提交；没有额外 iframe sandbox 或 CSP 禁用开关。页面不能访问宿主 DOM、preload 或 runtime token。弹窗使用随机、可撤销的专用地址，只能请求当前所属窗口的弹窗。重命名只更新弹窗标题，保留文档与未保存输入；页面卸载、窗口关闭或 renderer 退出撤销会话并取消待处理弹窗。复杂表单仍使用页面内 `SetsunaComponents.dialog`。

`setsunaUI` 消息桥由原始 Plugin 文档通过随机文档标识和独立 MessagePort 建立；快照、action 与 runtime 回应只走该通道，不投递给导航后复用的 `contentWindow`。文档离开或后续加载会撤销桥接并取消未完成的 runtime 请求，HTTP(S) 表单响应页无法继承插件权限；替换源码才创建新的文档授权。

这三种同步弹窗共用主进程创建的隔离页面，沿用沙箱已收到的宿主主题、强调色、字体和控件圆角，并在显示前按内容调整窗口高度。主题只传递有界、白名单内的展示 token，不插入外部 HTML 或加载外部样式；独立 renderer 保证调用页面同步等待时，弹窗仍可交互。取消、Esc、关闭窗口或会话撤销时，`confirm` 返回 `false`，`prompt` 返回 `null`。

- 支持 `/v1/` 后端路由的 GET、POST、PUT、PATCH、DELETE、HEAD，包括跨项目的项目、对话、消息、调用记录、功能操作和设置；不逐个维护业务接口白名单，也不要求选择当前项目。
- 本地插件导入 `/v1/features/plugin-management/install-local` 是主进程专用入口，应用桥禁止调用，继续通过原生目录选择器导入。`DELETE /v1/threads/:id` 通过已认证的 native bridge 进入与桌面 IPC 共用的删除队列，检查所有窗口（含子对话）的未保存修改和文件操作，并按需确认；取消返回 `{ok:false,status:409,data:{cancelled:true}}`。主进程不可用时拒绝删除，不回退到直接请求。应用桥禁止使用 `thread/delete` RPC 绕过此流程。
- 安装并信任应用即授权这些 API，不需要新增 manifest capability、网络 origin 或逐次确认。原有路由的数据校验、业务约束和事件发布仍然生效。
- 先读 `GET /v1/runtime-api` 获取常用核心接口示例及实时注册的 Feature operation 路径。Agent 也可用只读工具 `read_runtime_api` 查询同一后端。
- Agent 的 `read_runtime_api` 不开放宿主文件路由：`/v1/projects/:id/...`、`/v1/workspace/...` 和附件读取必须改用当前工具权限约束下的文件工具。项目列表、对话和历史查询仍可用；已信任内置应用的 API 权限不受这条 Agent 工具边界影响。读取结果可能嵌入来源不明的 MCP、网页或历史工具内容，因此统一设置 `containsExternalContext`，由现有记忆策略处理。
- `GET /v1/threads/:threadId/messages?limit=50&before=...` 读取消息页；`GET /v1/threads/:threadId/event-history?sinceSeq=0&limit=100` 读取含工具输入、输出、状态的事件页，返回 `nextSinceSeq/hasMore/latestSeq`，可继续翻页或轮询增量。
- 截断工具输出使用 `GET /v1/threads/:threadId/tool-results/:resultId?offset=0&limit=32000`，返回 `content/nextOffset/totalBytes`，偏移以 UTF-8 字节计。
- `path` 是本机后端的相对路径。认证由宿主注入；应用不接触端口或 token，不能把此通道重定向到外部站点、`/internal/` 或递归调用桥本身。SSE 长连接不通过此请求通道传输，事件使用上述增量接口。
- 单次请求/响应最多 8 MiB，超时 120 秒；长记录应分页。关闭或替换页面会取消请求。聊天卡片与安装前预览不具备后端调用权限。

```js
const response = await ctx.runtime.request({ path: '/v1/projects' });
if (!response.ok) throw new Error(`HTTP ${response.status}: ${JSON.stringify(response.data)}`);
const projects = response.data.projects;
// 项目关联直接保存已有 project.id，不另建一份手工项目目录。
```

### 第一方私有能力桥

图片生成和视觉识别的工具 schema、输入校验和面向模型的结果格式都在各自 Bundle 的 `extension/` 内。worker 只把规范化请求交给窄桥：

- `ctx.imageGeneration.generate(input)`：host 从安全配置读取服务地址与 API key，经应用代理调用 Images API，并只返回受管 asset 引用、workspace 文件引用及必要元数据。
- `ctx.visionRecognition.analyze(input)`：host 使用当前 thread ID 校验附件归属，复用选定 provider/model，再只返回文本结论及非敏感模型元数据。

桥不会向 worker 返回 API key、本地附件路径、原始图片 Base64 或 provider 配置。扩展返回的 managed image attachment 还会由 host 再次校验 asset ID、类型、大小和数量，之后才能进入线程事件。

### 状态

声明 `state` 后可调用：

```js
await ctx.state.get(key, scope);
await ctx.state.set(key, value, scope);
await ctx.state.delete(key, scope);
```

`scope` 为 `thread`、`project` 或 `global`，默认 `thread`。状态保存在 runtime 数据目录的独立文件中，不写回 Plugin 安装目录；值必须可 JSON 序列化，单值最多 64 KiB，单个 Plugin 最多 1 MiB。

### 受控网络

声明 `network` 后可通过 runtime 代理链路发起有界请求：

```js
const response = await ctx.network.request({
  url: 'https://api.example.com/search',
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ query: 'Setsuna' }),
  timeoutMs: 30_000,
  maxResponseBytes: 512 * 1024,
});
```

也兼容常见的 `ctx.network.request(url, init)` 写法，但宿主进程收到的仍是上面的规范化对象。目标 origin 必须精确命中 `extension.network.allowedOrigins`。host 会复用应用的直连、系统代理或自定义代理设置，跟随父工具取消，强制超时、请求体和响应体上限，并禁止自动跨 origin 重定向。返回值包含 `ok`、`status`、`statusText`、`headers` 和 UTF-8 `body`，并提供异步 `text()`、`json()` 便捷方法。该 API 是可审计的网络通道，不会把 runtime token、模型凭据或 native bridge token 交给 worker。

### 结构化 UI

声明 `ui` 后可调用：

```js
await ctx.ui.notify({ message: 'Index updated.' });
const confirmed = await ctx.ui.confirm({ message: 'Continue?', label: 'Continue' });
const choice = await ctx.ui.select({
  message: 'Choose a mode',
  options: [
    { value: 'safe', label: 'Safe' },
    { value: 'fast', label: 'Fast' },
  ],
});
const value = await ctx.ui.input({ message: 'Name', placeholder: 'example' });
```

`notify` 可用于所有 handler。`confirm`、`select`、`input` 必须发生在工具执行或 `tool.before`/`tool.after` 中，以便审批卡片绑定真实 `toolCallId`；在 prompt、session、compaction 或 settled 回调中调用会立即失败，而不会创建用户看不到的悬空审批。自由 HTML/CSS/JS 只能通过 manifest document 或 `plugin.ui-card@1` 进入专用沙箱，不能借这些结构化对话 API 注入主 Renderer。

## 信任与进程边界

- 本地导入的可执行扩展默认 `untrusted`。从侧栏“插件”打开已安装插件的详情，点击“信任并允许运行”后，扩展才能激活。
- 随应用发布的内置市场是受控来源，安装和升级时自动校验并启用完整包，能力页不会为内置扩展显示手动信任或撤销入口；普通本地更新不会把旧信任转移给变更后的内容。
- Agent 通过 `configure_plugin` 创建或更新扩展时，工具审批会展示完整文本内容和逐文件哈希，并绑定本次动作的完整性 token。批准后只信任并启用该版 Bundle；任何内容更新都必须再次审批。
- `configure_plugin` 的 staged activation 只验证模块加载和注册契约。Agent 创建的扩展还必须通过 `verify_plugin` 执行代表性的工具与 Renderer UI action 处理函数；该检查走真实 network/state bridge，并可断言卡片结果和页面状态路径。结果中的 `checksPassed` 只覆盖已执行的宿主检查；`pageInteractionsVerified:false` 表示未运行页面 JavaScript、点击按钮或验证弹窗，报告时必须保留这个范围。
- 信任绑定整个 Bundle 的确定性 SHA-256：排序后的相对路径、文件大小和文件内容都参与计算。安装会比较源目录与 staged 副本；启动、事件分发和每次工具执行前还会重新校验。
- 任意文件变化都会使状态变成 `modified` 并停止后续执行。本地侧载扩展必须再次明确授权当前哈希；内置扩展需要从受控市场更新或重新安装。信任切换、升级和卸载也会先停止 worker，再变更目录或索引。
- 每个 Plugin 最多一个按需启动的 Node worker。host 与 worker 使用有 16 MiB 单行上限的 JSONL RPC（包含后端 API 响应的编码开销），带启动/请求超时、取消传播、stderr 截断和异常退出回收。
- worker 只继承 PATH、临时目录、locale 等显式允许的环境变量；`SETSUNA_DESKTOP_*`、`NODE_OPTIONS` 和凭据不会继承。需要遵守应用代理和 origin 策略的代码必须使用 `ctx.network.request`。
- marketplace 专用私有桥在 Bundle 安装和 worker 激活两层校验来源；本地扩展不能借用图片服务凭据、视觉模型或线程附件。

独立进程是故障隔离，不是安全沙箱。被信任的扩展仍以当前用户权限运行，可以在激活、事件和工具 handler 中直接访问 Node 文件系统和网络。工具审批不会撤销激活代码已经拥有的 OS 权限，因此只应信任已审查的 Bundle。

## 安装、状态与调试

- 打开侧栏“插件”后，可以从插件目录选择内置插件并安装。
- 在目录的“创建”菜单选择“用对话创建插件”，Agent 会用 `configure_plugin` 写入 runtime 受管草稿并安装。
- 选择同一菜单的“导入本地插件”，由 Electron 主进程选择目录并调用受保护的 Plugin Management operation。也可以通过 `install_plugin_bundle` 工具侧载。renderer REST 不接收任意本地路径。
- `GET /v1/features/plugin-management` 的 `extensions` 字段返回完整管理页初始状态；turn 结算只重读 `GET /v1/features/plugin-management/extensions`，避免为 worker 状态变化重新扫描整个插件市场。两个响应都携带 runtime 全局 `catalogRevision`；版本变化时 renderer 才重读完整快照，因此其他线程安装、更新、移除或配置 Plugin 也能同步到当前页面。两处均返回 worker 的 `stopped | starting | running | failed`、已注册工具、事件和错误。
- `PUT /v1/features/plugin-management/installed/:pluginId/extension-trust` 使用 `{ "trusted": true | false }` 信任或撤销本地开发者侧载的当前安装包；内置市场扩展由安装和升级流程管理。
- worker 的 `console.log/info/debug` 会重定向到 stderr，避免破坏 JSONL 控制通道；异常会显示在 Plugin 详情的运行状态中。

## v1 暂不提供

- 任意第三方扩展 API 或第三方包的通用源码级兼容层；内置工具只使用 Setsuna 已审查的 v1 能力子集。
- 任意主 Renderer React/JavaScript、全局主题/CSS、快捷键、命令面板或模型 provider 注入；HTML/CSS/JS 只允许进入受限 `rendererUi.document` 或 `plugin.ui-card@1` 沙箱。
- 远程扩展仓库、签名验证、依赖安装脚本和自动更新。
- OS 级沙箱或按 Node 模块划分的权限系统。
- 热替换正在运行的代码；升级和内容变化统一停 worker 后重新激活。

后续扩展 `apiVersion` 时应保留 Bundle v2 解析和旧 worker 协议，新增能力必须继续通过 manifest 显式声明。

## 实现与测试入口

- Contract：`packages/contracts/src/plugins.ts`、`http.ts`
- Bundle 与信任：`packages/desktop-runtime/src/adapters/plugin/file-plugin-bundle-{model,store}.ts`
- Worker/RPC/状态/UI：`packages/desktop-runtime/src/extensions/`、`packages/features/ui-card/`
- 动态工具：`packages/desktop-runtime/src/adapters/tool/extension-tool-host.ts`
- 生命周期：`packages/desktop-runtime/src/loop/{core,lifecycle,tools}/`
- 管理 UI：`packages/features/plugin-management/src/renderer/PluginDetail.tsx`
- 回归测试：`packages/desktop-runtime/test/extensions/`、`packages/desktop-runtime/test/integration/agent-loop/extensions.test.ts`
