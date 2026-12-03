# 创建和使用 Skill

## 把自己的工作流程保存为 Skill

例如，你希望每次交接时都能从对话里提取已完成的工作和待办。

1. 在侧栏打开「插件」，选择「Skills → 创建 → 用对话创建技能」。
2. 告诉助手：「创建一个叫『交接笔记』的 Skill，ID 用 `handoff-notes`。当我要求交接时，从当前对话提取已完成事项和待办。待办只写对话中提到的负责人，没有提到就留空。」
3. 如果对话提示审批，核对名称和创建操作后确认。保存后回到「Skills → 个人」，打开「交接笔记」，检查正文和启用状态。在要交接的对话里输入 `$`，选中这个 Skill，再发送「整理本次交接」。对照原对话检查事项和负责人。

已有正文时，也可以在「创建」菜单里选「手动编写技能」。名称可以用中文。纯中文名称需要在「标识」栏另填一个稳定的 ID，例如 `handoff-notes`。以后改名时沿用原 ID。[各类 Skill 的保存位置](#三种-skill-来源)

## 当前内置 Skill

| 目录 | 用途 |
| --- | --- |
| `create-mcp-in-chat/` | 在对话中收集结构化 MCP 配置并调用管理工具 |
| `create-skill-in-chat/` | 在对话中生成完整 Skill 内容并保存为用户 Skill |
| `goal-writer/` | 把用户显式 Goal 请求改写成持久、可验证且无 Token 预算的目标 |
| `display-in-chat/` | 生成对话内的 OpenUI 图表、卡片、表格和本地交互展示 |
| `design-canvas/` | 在设计画布中批量建层、绑定主题变量，按当前改动选择检查或预览 |

具体行为以各目录的 `SKILL.md` 为准。

`display-in-chat` 的组件签名来自 renderer 实际注册的 OpenUI library；升级依赖或调整组件范围后运行 `pnpm generate:openui-catalog`。示例和签名生成到两种语言的 Skill 正文中，Agent 可通过现有 `read_skill` 分块加载，不需要扩大工作区外的文件读取权限。普通回合只注入 Skill 目录元信息。

应用创建与插件创建由两个内置构建器分别提供：`app-builder` 负责侧栏应用，`plugin-builder` 负责 Skill、MCP、Hook、工具与插件配置。两者随应用提供，无需用户安装，源码分别位于 `plugins/{app-builder,plugin-builder}/skills/create-plugin-in-chat/`。应用 Skill 保留 `app-builder.create-plugin-in-chat` 这一既有 ID，以保留用户的编辑和启用设置；插件 Skill 使用独立的 `plugin-builder.create-plugin-in-chat`。

## 内置内容的语言

`FileSkillRegistry` 按已保存的 `desktopSettings.interfaceLanguage` 加载内置内容。采样步骤可显式传入本步语言，让 Skill 目录与系统提示词使用同一份语言快照。优先读取同目录的 `SKILL.zh-CN.md` 或 `SKILL.en-US.md`，没有对应变体时读取 `SKILL.md`。每个内置 Skill 只维护原文和另一语言的变体；脚本和依赖共享同一目录。

名称、描述、详情正文和模型注入使用同一份文档。语言变体的 frontmatter 名称优先于原始 `agents/openai.yaml` 的展示名；正文哈希会随翻译变化，已展开的 Skill 上下文因此可以重新注入。ID 和启用状态不随语言变化。

用户 Skill、额外目录中的 Skill 和本地导入的插件保持原文。市场插件可提供同样的 Markdown 变体；用户编辑形成的独立 override 始终优先，并且不再套用内置翻译。新增语言文件时同时更新插件版本，旧安装副本通过既有市场更新流程取得完整资源。

## 三种 Skill 来源

| Kind | 来源 | 正文是否可编辑 |
| --- | --- | --- |
| Builtin | 应用包 `skills/` | 否 |
| Plugin | `runtime/plugins/<plugin>/skills/` + `runtime/plugin-skill-overrides/` | 是 |
| User | `runtime/user-skills/<id>/SKILL.md` | 是 |

Enable 状态和额外 Skill 目录统一保存在 `runtime/skills.json`。

## 详情预览

独立 Skill 详情和插件内的 Markdown 文档通过宿主 `SettingsViewUi.MarkdownDocument` 共用阅读界面，默认预览正文，源码按需切换。预览隐藏开头的 YAML frontmatter，支持 GFM 表格、任务列表和经过清理的 HTML；源码视图保留原始内容。外部链接只在点击后通过桌面桥打开，标题锚点在文档内定位，长文档由所在页面或弹窗滚动。

Skill detail 的 `sourceContent` 保存实际加载文件的完整文本（含 frontmatter、注释与原始换行），供源码展示和复制按钮使用；`content` 仍是编辑器和模型工具使用的正文。目录摘要不携带完整源码。详情菜单的“在访达／资源管理器中显示”通过宿主桥定位 detail 的实际 `path`，因此也适用于语言变体和 Plugin Skill override；文件定位仅在点击后执行。

Plugin、Skill 和 MCP 详情共用标题与页面间距样式；Skill 元信息、依赖和引用文件使用同一套灰底卡片。

## Runtime 加载链路

```text
main RuntimeHost
  → inject builtin skills directory
  → FileSkillRegistry
      ├── builtins
      ├── installed plugin skills
      ├── user skills
      └── optional extra roots
  → Skills Feature `SkillsControl`
      ├── typed runtime operations
      ├── SWE compatibility notification
      └── renderer service snapshot
  → RuntimeSamplingContextBuilder
  → prompt injection
```

`FileSkillRegistry` 负责：

- 读取 YAML frontmatter 与正文。
- 读取 `agents/openai.yaml` 的标准 `interface.display_name` 和 MCP dependencies。
- 规范化 ID/name/description。
- 读取 MCP dependency manifest。
- 合并状态。
- 以安装时间标识限定 Plugin Skill override；卸载并重新安装后回到 Plugin 原始内容。
- 删除目录型 extra root Skill 时只移除 `SKILL.md`，不递归删除外部目录中的其他文件。
- 监视目录变化并通知 app-server。
- 返回 prompt injection。

运行时设置提供以下用户级 extra root 快捷入口：

- `~/.agents/skills`
- `~/.codex/skills`
- `~/.claude/skills`
- `~/.grok/skills`
- `~/.pi/agent/skills`

这些路径由宿主使用当前用户主目录解析，并由 Skills Feature 的只读 typed operation 统计直接子目录中的 `SKILL.md`。未继承且计数为零的预设不会展示；已继承项始终保留取消入口。继承和手动添加的目录写入 `runtime/skills.json` 的 `extraRoots`，重启或升级后自动恢复；目录暂时不存在也不会清除选择。Skill 列表响应同时返回已保存目录，renderer 刷新时同步恢复继承状态。取消继承只移除目录配置，不删除外部 Skill 文件。Setsuna 自己的 `runtime/user-skills/` 始终由 registry 自动加载，不作为 extra root 重复展示。

Skill 目录页按已继承目录和 Skill 文件路径分组，每个 extra root 单独成组；预设目录沿用运行时设置中的来源名称，自定义目录使用路径。Setsuna 本地创建的 Skill 保留在「个人」，插件与内置 Skill 保留各自分组。分组仅用于目录展示，不改变 Skill 的运行时 kind 或启用、编辑逻辑。

## 选择与按需加载

注入来源：

- 用户在当前输入显式选择的 Skill。
- 用户在当前输入显式引用的已安装 Plugin 所属 Skill。
- 会话创建时绑定的项目默认 Skill，持续参与每轮上下文。
- 已绑定编辑器的设计聊天自动带入内置「画布设计」正文。普通聊天仍按需发现，关闭此 Skill 后，后续设计回合也会跳过。

各来源合并后按 Skill ID 去重，禁用或缺失的项会跳过。其他已启用 Skill 只进入路由元数据目录；模型根据当前请求的目标和 `description` 的适用范围判断是否需要，再通过 `read_skill` 读取完整正文。

提示词目录预算不足时会省略条目或缩短描述，但不会隐藏实际可用的 Skill：`list_skills` 提供全部已启用 Skill 的有界元数据分页，可按 ID、名称或描述中的子串查询。每页最多 20 项、16 KiB，返回准确 ID 与 `content_version`，供后续 `read_skill` 使用；查询目录不会加载正文或记录为插件使用。

runtime 不再用 `auto-activate`、插件/Skill 名称、标签、描述关键词、附件名或 MIME 自动注入正文。旧 Bundle 可以保留这些自定义 frontmatter 字段，但它们不再参与激活。仅提问、引用示例、提到扩展名或明确否定某项操作，不代表要求执行相应 Skill 的工作流；任务变化时需重新判断已加载 Skill 是否相关。

显式选择、默认项和按需加载均不改变 Skill 的信任级别或工具权限。插件使用归因来自实际注入或成功读取正文，不来自目录可见性或关键词命中。

## `SKILL.md` 结构

这是「交接笔记」保存到文件后的样子。直接编写文件时，顶部两个字段分别是显示名称和适用场景。

```markdown
---
name: "交接笔记"
description: "用户要求交接当前对话的工作时，整理已完成事项和待办。"
---

1. 从当前对话找出已经完成的工作和提过的待办，分别列出。
2. 只在对话明确提到负责人时填写姓名，其余留空。
```

`description` 应明确说明适用的任务和必要的排除条件，供模型判断是否需要该工作流，不要把通用技术名词当作自动执行条件。

用户 Skill 的 frontmatter 由 runtime 根据结构化输入生成；管理工具的 `content` 只传正文。

## MCP dependencies

Skill 可以声明 MCP dependency。`SkillMcpDependencyCoordinator`：

- 展示缺失/已安装/需认证状态。
- 安装声明的 server。
- 发起 OAuth。
- 在依赖变化时刷新 Skill detail。

Skill 本身不能把 secret 写入 manifest；认证仍走 MCP/native secret 链路。

## 修改内置 Skill

1. 保持触发描述窄且可判断。
2. 工作流写完整动作，不留 TODO/占位符。
3. 明确哪些动作需要审批或用户输入。
4. 使用当前 runtime 工具名和结构化参数。
5. 不要求用户手写 runtime 私有 JSON。
6. 检查 packaged build 的 `skills/**/*` 仍包含新增资源。
7. 运行 Skill registry integration 和相关 ToolHost tests。

新增适合市场按需安装的能力时，优先创建 Plugin Skill，而不是扩大默认内置 Skill 面。

## 相关源码

- `packages/desktop-runtime/src/adapters/skill/file-skill-registry.ts`
- `skill-mcp-dependency-coordinator.ts`
- `packages/desktop-runtime/src/adapters/tool/skill-management-tool-host.ts`
- `packages/features/skills/src/contracts/`
- `packages/features/skills/src/runtime/`
- `packages/features/skills/src/renderer/`
- `packages/contracts/src/skills.ts`
- Renderer 页面 `packages/features/skills/src/renderer/SkillsCapabilitiesPage.tsx`

## 测试

- `packages/desktop-runtime/test/integration/adapters/skill/file-skill-registry.test.ts`
- `packages/desktop-runtime/test/adapters/skill/skill-mcp-dependency-coordinator.test.ts`
- `packages/desktop-runtime/test/adapters/tool/skill-management-tool-host.test.ts`
- Runtime server capabilities tests。
- `packages/features/skills/test/renderer/`。
