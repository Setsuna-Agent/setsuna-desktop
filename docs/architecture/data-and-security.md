# 数据与安全边界

读文件、执行命令、连接模型分别需要不同的权限。这篇说明本机数据存在哪里、哪个进程持有凭据，以及一次工具调用经过哪些检查。

## 数据根

用户选定的 Setsuna 数据根同时作为 Electron `userData` 和 `sessionData`。Runtime 数据固定在其 `runtime/` 子目录。

```text
<dataRoot>/
├── .setsuna-data-root.json
├── activity-preferences.json
├── network-proxies.json
├── window-preferences.json
├── window-state.json
├── sandbox-trust/          # Windows 受管 curl 信任证书
├── secure-credentials.json
├── update-download-sources.json
├── Chromium / Electron profile data
└── runtime/                # thread、config、Feature settings 与其他领域 store
```

各文件随功能使用按需产生。主进程的[路径定义](../../apps/desktop/main/src/data-root/layout.ts)区分数据根和启动目录。线程数据库、配置、附件与工具结果由各自的 [Runtime 存储](../core/runtime/storage.md)管理。需要释放空间或更换位置时，按[存储清理与迁移](../guide/troubleshooting.md#存储清理与迁移)操作。

## Bootstrap 元数据

主进程需要在打开业务数据之前找到正确的数据根。系统默认 `appData` 下的 `Setsuna Desktop Bootstrap/` 保存启动与恢复所需的信息。

| 名称 | 用途 |
| --- | --- |
| `data-root.json` | 当前数据根位置指针、目录身份和切换信息 |
| `pending-migration.json` | 迁移或导入事务、路径、所有权与恢复阶段 |
| `instance.lock/` | 正常和维护进程共用的实例锁与进程身份 |
| `retained-data-roots.json` | 迁移后保留的旧根和清理登记 |
| `logs/` | [桌面诊断日志](../features/diagnostics.md)，迁移数据根后仍可定位 |
| `design-mcp/` | 主进程为设计 MCP 指定的独立目录，[初始化位置](../../apps/desktop/main/src/index.ts) |

这样 main 可以在 Chromium profile 初始化前定位真正数据根，并从 rename 或崩溃中恢复。详细状态机见 [数据根模块](../desktop/main/data-root.md)。

未打包的开发实例把 bootstrap 与默认数据根一起隔离到
`appData/Setsuna Desktop Development/`，避免与正在运行的正式版争抢实例锁或并发访问同一份数据。
正式版目录保持不变。

## 进程与网络边界

### Runtime

- 只监听 `127.0.0.1`。
- [服务端](../../packages/desktop-runtime/src/server/runtime-server.ts)允许免认证的 `/health` 健康检查。`/v1/*` 需要随机 bearer token。
- Electron main 选择本机端口，并通过子进程环境把 token 交给 runtime 校验。renderer 通过 preload 请求 main 转发。
- Renderer 不能设置任意 URL、header 或 token。
- `RuntimeHost` 只代理 `/health` 和 `/v1/*`。

### 浏览器控制

- 使用与 runtime 不同的 loopback server 和 token。
- token 只通过 runtime 子进程环境注入。
- Runtime 只能调用固定浏览器命令。
- 网页、renderer 和 provider 都拿不到 CDP session。

浏览器控制、[电脑控制](../features/computer-use.md)和[手动截图](../desktop/screenshots.md)有各自的入口。前两者的本机服务使用不同的凭据，聊天截图由主进程管理独立编辑窗口。[子进程环境](../development/environment.md#本机服务与凭据)

### 原生凭据桥

- Main 使用 Electron `safeStorage` 封装凭据加解密。
- Runtime 通过独立的原生 bridge port 访问所需 secret。
- Renderer 只得到 `apiKeySet`、preview 或认证状态，不得到明文。
- Provider key 所在的 `runtime/secrets.json` 和 Feature secret revision 所在的 `runtime/secrets/` 仍是未经过 OS 加密的 JSON 文件，写入后尝试设置 `0600`；它们不通过 main vault 保存。详见 [Runtime 存储](../core/runtime/storage.md#config-与-secrets)。

## Renderer 与 preload

- Renderer 不启用 Node integration。
- Preload 使用 `contextBridge` 暴露 `window.setsunaDesktop`。
- 不向 window 暴露 `ipcRenderer`。
- 每个事件 API 都返回 unsubscribe。
- Main IPC 需要校验 sender 属于可信主窗口；browser guest 还要校验 host 与 partition。

新能力的具体检查表见 [Preload bridge](../desktop/preload/README.md)。

## 路径安全

所有 workspace 文件能力都要区分：

- 用户输入的相对路径。
- 规范化后的候选绝对路径。
- workspace 或 Git root 的 canonical path。
- symlink 解析后的真实目标。

常见规则：

- 使用 `path.resolve`、`path.relative` 和必要的 `realpath` 判定包含关系。
- 项目文件面板以所选项目为根。Agent 的直接文件工具按当前权限分别检查可读和可写根；单个链接附件只授予该文件的读取权。两处都要根据解析后的真实目标判断范围。[工作区与附件](../core/runtime/context-and-environment.md#attachments)
- 写入前后重新校验 canonical target。
- 写入使用同目录 staging、rename、备份和失败回滚。
- Review 的路径始终是 git-root-relative。
- 外部工作区应用只能打开当前 workspace 内文件。
- Plugin Bundle 拒绝 symlink、特殊文件、路径逃逸和与安装目录重叠。

这些检查用于普通本地桌面威胁模型，不承诺隔离同一用户下刻意制造竞态的恶意进程。

## 工具权限与审批

Runtime 在多个层面约束工具：

- `permissionProfile` 决定文件、shell、网络等能力范围。
- `approvalPolicy` 决定何时要求用户批准。
- ToolHost 可以返回 approval requirement 和变更 preview。
- MCP server 的启用状态和允许工具范围是执行授权边界；不再提供逐次调用确认或信任级别配置。
- 文件 mutation、危险 shell、浏览器 click/type 等在执行前进入统一 orchestrator。
- 持久化允许规则有单独 store，不能由工具结果自行修改。
- 外部页面、MCP、Plugin resource 和项目脚本进入模型时标记为不可信上下文。

审批 UI 只是决策入口；最终准入仍在 runtime。

## 线程数据一致性

线程状态的可靠性依赖以下不变量：

1. 线程的持久事件（包括 Feature 事件）先写入 SQLite，再通过 event bus 广播。
2. `seq` 在线程内单调递增，`(thread_id, seq)` 与事件 ID 唯一。
3. Snapshot 带 `snapshot_seq` checkpoint；头部、消息和回合分行持久化，步骤诊断引用事件；恢复只重放 checkpoint 后事件。
4. Runtime ownership lease 与 fencing token 防止两个进程并发写同一数据目录。
5. Renderer 忽略 `seq <= lastSeq` 的事件。
6. 删除、截断、压缩、队列消费都必须由 reducer 可重放地表达。

详见 [线程与事件](../core/contracts/threads-and-events.md)。

## Provider metadata

跨协议历史只持久化经过白名单和 JSON-safe sanitizer 的 metadata：

- 不保存完整 HTTP response、request headers、API key 或未知诊断对象。
- Source 只保存 provider kind/model 和规范化 endpoint fingerprint，不保存 endpoint 副本。
- 只有 provider、协议、模型、endpoint 和 semantic fingerprint 都匹配时才原生回放。
- 不认识或无法安全保存的 envelope 整包降级为 semantic history。
- 单条 metadata 超过限制时省略 metadata，不影响 portable message。

这使切换 provider 时仍有可移植历史，同时避免把厂商原始 payload 当作可信持久化格式。

## Debug trace

Developer features 的 debug trace：

- 只在内存中有界保存。
- 不进入 thread store、RuntimeEvent 或聊天 SSE。
- 使用独立 `D#` 序号和 `afterEventSeq` 锚点。
- 关闭开发者开关后 route 和 renderer 入口都不可用。
- 详情展示前递归隐藏 secret/token、data URL 和超大字段。

Debug trace 不能成为业务恢复所依赖的第二真源。

## 数据迁移安全

数据根迁移遵循“先证明、再复制、后切换”：

1. 预检路径嵌套、目录所有权、文件系统类型、空间和可写性。
2. 正常关闭 runtime，拒绝新工作并排空已进入请求。
3. 复制到目标同级 staging。
4. 校验 checksum、受管 JSON/JSONL、SQLite 和资源数量。
5. 重写明确受管的绝对路径。
6. 同卷原子 rename 提交。
7. 原子更新位置指针。
8. 新根成功正常启动后，才允许用户二次确认删除旧根。

复制和校验阶段失败时，旧指针仍指向源目录。目标已更名提交后若意外退出，恢复程序会核对目标 marker 与事务中的 `targetRootId`。身份匹配时可以登记旧根、补写指针并清除待处理事务。指针写入后到重启前仍可能出错，不能仅凭一次错误提示判断当前使用哪个目录。

[启动判定](../../apps/desktop/main/src/data-root/bootstrap.ts) · [提交与中断恢复](../../apps/desktop/main/src/data-root/coordinator.ts) · [各阶段的恢复方式](../desktop/main/data-root.md#pending-与崩溃恢复)

旧根删除是独立操作。删除前再次核对活动根、路径嵌套、设备号、inode 和所有权 marker，并先重命名到隔离目录。

## 修改安全边界时

至少检查：

- Contract 是否仍隐藏 secret 与本地路径。
- Preload 是否仍是窄 API。
- Main 是否校验 sender、URL、session 和路径。
- Runtime route 是否鉴权并做二次校验。
- Adapter 是否处理 symlink、大小、超时、取消和回滚。
- Renderer 是否只展示脱敏状态。
- 测试是否覆盖非法输入，而不只覆盖成功路径。
