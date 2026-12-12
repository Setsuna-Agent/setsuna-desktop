# 宿主 API、历史分页与设置管理

要在已信任的扩展里读取运行记录，先用 [`ctx.runtime.request`](../../extensions/plugins/extensions.md#宿主后端-api)查询当前后端。已安装的独立应用页面可以使用 `window.setsunaUI.runtime.request`，React 应用也可从 [`@setsuna/app`](../../../packages/app-sdk/src/bridge.ts) 导入 `requestRuntime`。桌面工作台自身的请求、附件上传和实时订阅见[传输契约](../contracts/transport-and-data.md)。

| 想取什么 | 请求 | 继续读取的依据 |
| --- | --- | --- |
| 当前服务公开的常用示例和 Feature 操作 | `GET /v1/runtime-api` | 本次运行中已经注册的操作 |
| 用户可见的消息历史 | `GET /v1/threads/:threadId/messages?limit=50` | 把返回的 `nextBefore` 作为下一次的 `before`，向前读较早的消息 |
| 工具调用、轮次变化等持久事件 | `GET /v1/threads/:threadId/event-history` | `nextSinceSeq`，按事件序号向后读 |
| 截断引用对应的已保存输出 | `GET /v1/threads/:threadId/tool-results/:resultId` | `nextOffset`，按 UTF-8 字节数向后读 |
| Feature 状态和已注册的设置文档 | `GET /v1/feature-management/status` | 按 `featureId` 和 `documentId` 定位文档 |

## 请求与返回值

[请求解析](../../../packages/contracts/src/runtime-api/index.ts)和[宿主转发](../../../packages/desktop-runtime/src/server/runtime-api-client.ts)共同确定边界。下表适用于请求桥。直接在服务端调用路由时，HTTP 状态与响应体由对应处理器写出。

| 字段 | 是否必填 | 规则 |
| --- | --- | --- |
| `path` | 是 | 以 `/v1/` 开始的相对路径，含查询参数最多 8,192 个字符。对路径参数逐个编码，不传 origin、反斜杠、空白或 URL 片段。 |
| `method` | 否 | 默认 `GET`，还支持 `POST`、`PUT`、`PATCH`、`DELETE`、`HEAD`。具体方法由路由决定。 |
| `body` | 否 | 必须可序列化为 JSON。`GET` 和 `HEAD` 不允许请求体。 |

- 桥返回 `{ ok, status, data }`。空响应为 `null`，JSON 会解析，文本直接返回，二进制返回 `{ mimeType, base64 }`。先检查 `ok`，再按接口解释 `data`。
- HTTP 4xx 和 5xx 保留状态与响应内容。参数解析、越权、超时、网络失败和体积超限可能直接抛错。单次 JSON 请求体和后端响应各限 8 MiB，超时 120 秒。响应过大时缩小页长。
- 宿主提供认证，拒绝重定向、递归请求自身和 SSE 流。导入本地插件要用原生目录选择器，设计包传输要经过桌面宿主。删除对话由宿主协调多个窗口，用户取消时返回 `status: 409` 与 `data.cancelled: true`。
- [发现路由](../../../packages/desktop-runtime/src/server/runtime-api-routes.ts)返回 `description`、`coreExamples`、`featureOperations`。核心示例只列常用请求。Feature 列表由运行时注册表生成，过滤本地插件导入与设计包传输。安装预览、对话卡片和 Agent 只读工具各有单独的[访问限制](../../extensions/plugins/extensions.md#宿主后端-api)。

## 分页读取线程事件

`GET /v1/threads/:threadId/event-history?sinceSeq=0&limit=100`

| 参数 | 必填 | 默认值与范围 |
| --- | --- | --- |
| `threadId` | 是 | 路径中的线程 ID。线程不存在返回 404。 |
| `sinceSeq` | 否 | 默认 0，非负安全整数。只读序号严格大于它的事件。 |
| `limit` | 否 | 默认 100，整数 1 到 1,000。 |

后端先取得本次请求看到的 `latestSeq`，再从持久存储读到这个上界，多读一条计算 `hasMore`。`events` 为空时，`nextSinceSeq` 保留请求游标，否则取最后一条事件的 `seq`。非法数值参数返回 400。后续请求的上界可能增长。

下面的函数可放在可执行扩展中，传入 handler 的 `ctx`。每次最多处理一页。只在整页处理成功后保存返回的游标，按需继续请求。若外部处理可能中途失败，可按线程和序号去重。

```js
async function readEventPage(ctx, sinceSeq, onEvent) {
  const id = encodeURIComponent(ctx.threadId)
  const query = new URLSearchParams({ sinceSeq: String(sinceSeq), limit: '100' })
  const response = await ctx.runtime.request({
    path: `/v1/threads/${id}/event-history?${query}`,
  })
  if (!response.ok) throw new Error(`读取事件失败，HTTP ${response.status}`)
  const { events, nextSinceSeq, hasMore, latestSeq } = response.data
  for (const event of events) await onEvent(event)
  return { nextSinceSeq, hasMore, latestSeq }
}
```

第一次传入 `0`。当 `hasMore` 为真时，用 `nextSinceSeq` 继续取下一页。为假时结束这次读取，之后检查新事件仍使用同一个返回游标。不要跳到 `latestSeq`，否则会漏掉尚未消费的页。进程内调试记录使用[独立的 D# 序号](server.md#conversation-debug-数据路由)。

## 分页读取工具输出

`GET /v1/threads/:threadId/tool-results/:resultId?offset=0&limit=32000`

| 参数 | 必填 | 默认值与范围 |
| --- | --- | --- |
| `threadId`、`resultId` | 是 | 分别取自对话和工具输出的存储引用。找不到记录、文件不可读或结果不属于该线程时返回 404。 |
| `offset` | 否 | 默认 0，非负安全整数，单位为字节。 |
| `limit` | 否 | 默认 32,000，整数 1 到 1,000,000，单位为字节。 |

返回 `{ content, nextOffset, totalBytes }`。逐页追加 `content`，直到 `nextOffset === null`。偏移已达或超过文件长度时返回空字符串和空游标。非法数值参数返回 400。`totalBytes` 是本地文件长度，工具输出已经被本地上限裁剪时无法恢复未保存的部分。[保留和回收规则](storage.md#工具输出)

[结果存储](../../../packages/desktop-runtime/src/adapters/store/file-tool-result-store.ts)会处理 UTF-8 字符边界。例如只请求 1 字节，开头却是一个汉字时，可能返回整个汉字以推进游标。始终使用返回的 `nextOffset`，自行累加 JavaScript 的 `content.length` 会使中文内容重复或错位。

## Feature 设置的版本与恢复

先查 `GET /v1/feature-management/status`，返回的 `features` 是功能状态，`settings` 列出已注册设置文档。下列路径均以 `/v1/feature-management/:featureId/settings/:documentId` 为基础。[管理路由](../../../packages/desktop-runtime/src/server/runtime-feature-management-routes.ts) · [设置类型](../../../packages/feature-core/src/settings.ts)

| 操作 | 请求 | 正常返回 |
| --- | --- | --- |
| 读取公开值 | `GET` 基础路径 | `{ value, revision }` |
| 基于已读版本更新 | `PATCH` 基础路径，必填非负安全整数 `expectedRevision`。`patch` 缺省为 `{}`，按文档定义提供可选 `secretPatch`。 | 更新后的 `{ value, revision }` |
| 检查损坏原因 | `GET` 基础路径追加 `/diagnosis` | `featureId`、`documentId`、`diagnosisId`、`status` 及可选 `safeDetails` |
| 明确确认后重置 | `POST` 基础路径追加 `/reset`，提供最新的 `expectedDiagnosisId` 与 `confirmed: true` | `{ revision }` |

- 非法 Feature ID、缺少版本或缺少重置确认返回 400。未注册的 Feature 或文档返回 404。
- 普通更新返回 409 且 `code` 为 `feature_settings_revision_conflict` 时，重新读取并对比用户改动，再基于新版本提交。读写的文档错误也可返回 409，需根据 `code` 区分。
- 诊断状态有 `ok`、`missing`、`schema-invalid`、`migration-failed`、`secret-reference-unavailable`。重置前核对目标、影响和最新诊断。若诊断已变化，[设置存储](../../../packages/desktop-runtime/src/features/settings/file-feature-settings-registry.ts)拒绝旧确认。不要把重置作为普通冲突的自动重试。

## 验证入口

[插件 API 集成场景](../../../packages/desktop-runtime/test/integration/runtime-server/plugin-runtime-api.test.ts)覆盖消息与事件分页、工具输出、访问范围和信任撤销。[设置存储用例](../../../packages/desktop-runtime/test/features/settings/file-feature-settings-registry.test.ts)覆盖文档版本和恢复。

[服务分发与错误映射](server.md#http-分发) · [插件开发指南](../../extensions/plugins/README.md) · [本地运行时](README.md)
