# 工具、内容与能力管理 Features

本页覆盖 Approval Review、Artifact、UI Card、Image Generation、Vision Recognition、Skills 和 Plugin Management。MCP 有独立的[详细文档](mcp.md)；通用工具审批与执行链见 [Runtime 工具宿主](../core/runtime/tools-and-capabilities.md)。

## Approval Review

源码：`packages/features/approval-review/`

Approval Review 拥有“替我审批”中的模型判定闭环：prompt、授权/风险策略、结构化输出解析、超时与重试、拒绝熔断，以及自己的专用模型设置。Runtime Core 仍拥有 `ApprovalGate`、sandbox/policy 判定、人工审批、tool run 事件和持久审计 DTO。

- Runtime optional：通过 `approvalReviewControlCapability` 晚绑定到 Agent loop；Feature 不可用或技术判定失败时，Core 继续走人工审批。
- Runtime host 只注入线程读取、模型解析/采样、时钟和 usage 记录；Feature 不依赖 Runtime Core ports。
- Settings 使用 Feature document 和 typed operations；旧 `taskModels.approvalReview` 只作为一次性迁移输入，成功后删除。
- Renderer optional：向宿主“专用模型”区块贡献设置项。已持久的审批状态仍由 Core tool run 投影和通用 transcript 展示。

## Artifact

源码：`packages/features/artifact/`

Artifact 拥有 `publish_artifact` 工具语义和持久结果展示。Runtime 从宿主获得受 workspace 约束的文件能力，Feature 定义工具 schema、结果 envelope 和安全路径语义；renderer 解码同一 contract 并把结果放到 assistant tail。

- Runtime required：向 CompositeToolHost 提供 `artifactRuntimeToolServiceCapability`。
- Renderer required：注册 `artifact.file` v1 tool-result view，并兼容旧结果格式。
- Result identity 使用 workspace root + path，避免同一文件的旧发布结果重复占据 transcript。
- 产物卡片的“打开方式”提供应用内文件定位、系统文件管理器定位、内置浏览器预览和默认应用打开。系统定位通过 `revealWorkspaceFile` 使用产物自身的 workspace root + 相对路径，独立于当前活动项目；macOS 使用访达，Windows 使用文件夹。
- 打开、预览和原生拖出通过宿主注入的受限文件能力，不把本地绝对路径变成 renderer 权限。拖动产物卡片时以 workspace root + 相对路径调用 `startFileDrag`，由 Main 验证真实文件并发起系统拖拽；文件不存在或越界时沿用卡片错误展示。

Runtime Core 的 `ArtifactToolHost` 只是绑定 Feature service 的薄 adapter，不应复制 schema、审批或结果格式化。

## UI Card

源码：`packages/features/ui-card/`

UI Card 只有 contracts 与 renderer 入口，拥有 `plugin.ui-card@1` 结果的 schema、有界 JSON 数据、Plugin 来源要求和对话卡片展示。Runtime 的 extension 结果归一化复用其 contract；它不提供独立 runtime service。

- Renderer required：通过 Chat tool-result chain 注册卡片解析器，要求工具记录与卡片具有一致的 Plugin 来源。
- 卡片放在对应 tool run 的持久 timeline 位置，历史加载和 SSE 重连复用同一投影。
- `SandboxedUiFrame` 由宿主 `apps/desktop/renderer/src/kernel/sandboxed-plugin-ui/` 持有，经 capability 注入 Feature；独立 Plugin 页面也复用该宿主实现。
- 卡片脚本在独立 `setsuna-plugin-ui://` origin 执行，支持普通浏览器联网、存储及远程资源；没有主窗口 DOM、preload 或 host action 权限。侧栏配置 `webpage.url` 时直接复用 Browser Feature 的原生网页。

Envelope 与 Bundle 声明见 [Plugin Bundles](../extensions/plugins/bundles.md#对话-htmlcssjs-卡片)。

## Image Generation

源码：`packages/features/image-generation/`

Image Generation 拥有图片服务设置、连接测试、生成服务、资产结果与 Plugin 详情设置 contribution。宿主注入网络 fetch、generated image store、线程引用读取和 workspace 文件能力。

- Settings 使用独立 Feature document，并从旧 `RuntimeConfig` 字段一次性迁移。
- API key/secret 不进入 renderer public state；更新走 revisioned typed operation。
- 生成结果引用 runtime 管理的 asset ID，renderer 通过窄 desktop asset bridge 读取、复制、reveal 或原生拖出。对话图片缩略图复用同一图片输入契约；旧内联图片与线程附件沿用受管图片缓存，不拖出 blob URL。
- Plugin 未安装时不在 Plugin 详情显示配置；安装后 renderer contribution 才进入对应详情面。
- Feature optional 失败不能破坏普通 Chat；通用工具结果仍要有 fallback。

## Vision Recognition

源码：`packages/features/vision-recognition/`

Vision Recognition 拥有视觉模型选择、附件识别服务、测试操作和 Plugin 详情 contribution。它复用已启用 Model Provider 的 endpoint、credential、协议和 proxy，而不是维护第二套 provider 配置。

- Settings 只保存 provider/model 引用，并校验所选模型具备图片能力。
- Runtime host 注入附件读取、模型采样、usage 记录、thread 状态和 Plugin 安装状态。
- 支持图片输入的当前模型直接读取会话图片。用户在该轮选中视觉识别插件或其 Skill 时，可以调用已配置的外部视觉模型。文本模型可通过插件识图。
- Renderer 只展示可用视觉模型，并通过 typed operations 读取/更新/测试。
- Plugin 未安装时业务入口不可被 UI contribution 误开放。
- 模型错误、附件错误与 Feature settings 错误要保持可区分，不能统一吞成“识别失败”。

## Skills

[Skills Feature](../../packages/features/skills/) 管理目录、用户编辑、启停、附加目录和 MCP 依赖安装。Runtime 的文件适配器处理扫描和磁盘写入。编辑插件附带的 Skill 会保存独立覆盖副本，使原包仍可校验。Renderer 串行提交修改，让过期的目录刷新无法覆盖新结果。Skill 文件怎么写、正文何时进入模型上下文，见[创建和使用 Skill](../extensions/skills/README.md)。

## Plugin Management

[Plugin Management](../../packages/features/plugin-management/) 管理市场和已安装目录、安装事务、Hook 启停、可执行扩展信任，以及校验过哈希的 UI 文档。目录变更会更新 revision，使其他对话在下一次读取时能刷新扩展快照。

导入本地包时，用户通过固定的 `plugins` 桥打开 Main 的目录选择器。Main 校验窗口身份后通过内部 RuntimeHost 安装。绝对路径只由 Main 传递，通用 runtime proxy 拒绝这个操作。安装、更新、卸载及回滚规则见[Plugin Bundles](../extensions/plugins/bundles.md)，worker 的权限和生命周期见[可执行扩展 API](../extensions/plugins/extensions.md)。

## Core 与 Feature 的分工

```text
Feature service
  ├── tool definition / settings / catalog / result codec
  └── business operation
            │
            ▼
Runtime Core adapter
  ├── CompositeToolHost ordering
  ├── preview / approval / retry / terminal event
  └── thread/toolRun persistence
```

- Feature 决定“能力是什么、返回什么、如何配置”。
- Runtime Core 决定“如何通过统一安全链执行、何时审批、怎样写 toolRun terminal event”。
- Renderer Core 决定 transcript/layout；Feature contribution 决定业务结果的解码和呈现。

## 修改检查表

1. Tool schema、approval、external context 和 result envelope 是否由真实 owner 定义？
2. Secret、绝对路径和 executable command 是否被截在正确的进程边界？
3. Plugin/Skill/MCP 安装事务是否原子，失败后是否能回滚或明确恢复？
4. Renderer mutation 后是否防止迟到 refresh 回退？
5. 未安装/未知/已删除 owner 的持久结果是否仍有通用 fallback？
