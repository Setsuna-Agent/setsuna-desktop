# Shared UI、i18n 与样式

源码：`apps/desktop/renderer/src/shared/`、`packages/renderer-ui/src/`

`shared/` 只放无单一业务归属、可被多个 app/feature 使用的代码。把 feature helper 过早放进 shared 会模糊依赖方向。

视觉层级、组件选型、交互与验收目标见 [UI/UX 设计规范](../../design.md)；本文维护当前实现与样式所有权。

应用与项目图标、内置应用模板、插件/Skill 图标、Git 分支图和终端 ANSI 彩色输出共用鲜亮色板。TypeScript 色值由 `renderer-ui/src/styles/palette.ts` 的 `VIVID_PALETTE` 提供，CSS 使用同目录 `palette.css` 的 `--sd-palette-*`；两份定义保持一致。明暗主题保留相同的识别色，背景、正文、分隔线与禁用态继续使用宿主的中性 token；终端由 xterm 的最小对比度调整保证彩色文字可读。应用生成指南与 Documents 插件预设同步采用相同配色。

项目图标选择器使用 `shared/ui/project-icon-presets.ts` 的 24 个精选图案，避开系统功能按钮使用的符号；各项目入口统一通过 `ProjectIcon` 展示。候选清单独立于 contracts 的完整图标键集合，旧项目图标继续支持显示、改色、保存和同步，恢复默认仍使用文件夹。

图标颜色选择和有格式/大小限制的本地图片读取由 `renderer-ui/src/icons/` 复用，项目图标、内置应用头像和子代理智能体设置沿用相同交互。宿主只注入本地化标签；各业务的 contracts 继续负责图案键及图片数据校验，图库和保存逻辑不进入共享 UI。

Skill 列表、详情、命令菜单和聊天引用统一通过 `shared/ui/SkillIcon` 展示固定的魔杖图标，插件来源的 Skill 也沿用同一图标。`SettingsViewUi.SkillIcon` 只接收尺寸变体和样式类名，不接收 Skill 或插件元数据。

插件、Skill 和 MCP 在目录主区和详情使用 `plugin-icons.css` 的纯白底。侧栏、菜单、应用导航和聊天引用中的图标使用透明底。线条采用浅亮色，Skill 使用亮紫色，MCP 使用亮蓝色。插件图片优先使用浅色主题图稿，侧栏功能入口图标使用中性色。

插件默认头像与内置应用复用 `shared/ui/IconAvatar` 的线条图标和尺寸变体。`plugin-icon-presets.ts` 集中维护内置插件的图标与配色，未知插件使用紫色的 Box 图标。用户的插件图标覆盖优先于插件提供的图片和默认图标。未覆盖时，设置页使用已有内置应用的头像回退，并优先使用该应用选择的颜色。

已安装插件的详情页图标可点击编辑，复用 `shared/ui/icon-avatars/` 的图库、配色与图片上传控件，编辑器按需加载。`shared/preferences/pluginIconAppearance.ts` 按稳定插件 ID 保存本机偏好，`PluginIcon` 统一订阅同窗口通知及跨窗口 storage 事件，因此目录、聊天引用与工具归属图标同步更新。插件覆盖与内置应用按页面保存的外观相互独立；保存、取消和恢复默认不修改 Bundle、信任哈希或业务数据，插件更新也不会覆盖用户选择。

## 子目录

| 目录 | 职责 |
| --- | --- |
| `ui/` | 通用 primitive 与字段控件 |
| `find/` | 对话与工作区共用的搜索栏、内容匹配、分面板高亮与快捷键目标 |
| `code/` | Pierre 代码与差异渲染、虚拟行搜索和定位适配 |
| `hooks/` | 与业务无关的请求 guard |
| `i18n/` | Renderer 文案、provider 和领域 message catalog |
| `preferences/` | Local-only 外观偏好 |
| `branding/` | Provider/model 品牌和图标投影 |
| `lib/` | Clipboard、平台、访问模式、portal 定位等 helper |
| `styles/` | Token、reset、primitive、icon、code theme |
| `assets/` | 多处复用的只读资源 |

## UI primitives

宿主与 Feature 共用 [renderer-ui 的公共导出](../../../packages/renderer-ui/src/index.ts)，宿主通过 `SettingsViewUi` 把控件注入 Feature。独立 React 应用由 `@setsuna/app` 获得同一套 UI 和样式，只打包纯 UI。[应用 SDK](../../extensions/plugins/react-apps.md)

| 要实现的交互 | 复用入口与职责 |
| --- | --- |
| 弹窗、确认与通知 | `Dialog` 管理焦点、Esc 与浮层。按钮用 `ConfirmDialogTrigger`，流程用 `useConfirm`，调用方卸载会取消等待。宿主与 Feature 共享 `ToastProvider`；跨页保存失败及重试动作由常驻服务持有。 |
| 设置表单和模型选择 | `SettingsViewUi.PageLayout` 提供导航，`SelectField`、`MultiSelectField` 和 `ModelPicker` 接收受控值。候选范围、字段校验和保存归各功能。 |
| 文件树、面包屑与工具栏 | `FileTreeSurface`、`FileTreeRow`、`FilePathBreadcrumb` 与 [panel-toolbar.css](../../../packages/renderer-ui/src/styles/panel-toolbar.css) 提供展示和键盘交互。目录加载、选择、拖放和 Git 操作由对应 Feature 维护。 |
| Markdown 与图表 | `DocumentMarkdown` 提供工作区和 SDK 的通用排版，聊天持有流式块与文件动作。`MermaidDiagram` 按需串行渲染并丢弃过期结果；采用 strict 模式，SVG 以图片显示。HTML 导出复用同一渲染器。 |

厂商和模型选择共用 `Dropdown` 的搜索框、滚动列表与键盘交互。滚动条使用菜单右侧留白，搜索框与列表行共用内容宽度。各功能提供候选项和筛选规则，设置页的模型字段通过 `SettingsViewUi.ModelPicker` 接入。

共用样式读取宿主 token，OpenUI 通过 [openui-theme.ts](../../../packages/renderer-ui/src/openui-theme.ts) 映射基础字号和字体。页面缩放已处理应用密度，组件无需再乘一次比例。控件用法、反馈和无障碍约定见[界面设计规范](../../design.md)。

## Chat prompt

聊天输入框的富文本编辑器由 [Chat](chat.md#composer-state) 维护。`composerDocument.ts` 在 DOM 与引用文档之间转换，发送时使用引用的序列化文本，确保文件同名时仍能定位。编辑器处理 IME、选区、结构化剪贴板和本机撤销。队列、附件、模型与提交由 ChatComposer 和对应 hook 管理。

## Request guards

按资源选择[身份或最新请求保护](app-and-runtime-state.md#request-guards)。它们只判断返回值是否还能采用；离开页面仍需显式取消 SSE、终端等订阅。

## I18n

`I18nProvider.tsx` 持有 interface language 与 `t()`；各领域 message 文件按功能拆分：

- Chat / tool run。
- Capabilities management。
- Data-root cleanup。
- Workspace。
- Task model。
- Runtime access mode。

规则：

- 不在组件中堆长的中英文条件表达式。
- 参数化文案保留结构，不通过字符串拼接改变词序。
- Main 原生菜单的少量文案位于 `apps/desktop/main/src/i18n/`，两边共享 language contract，但不是同一运行时 catalog。
- 安全确认文本的语义由可信代码决定，不能直接展示外部工具/网页给出的 markup。

## Preferences

`preferences/` 管理 renderer localStorage 中的 UI-only 状态：

- Appearance。
- Accent color。
- Code appearance。
- Sidebar background。
- Theme transition。

这些偏好不应进入 runtime config，除非需要跨设备/进程或影响 Agent 行为。Hook 负责 default、normalize、DOM side effect 和 storage event。

显式切换日间与夜间沿用 beUI Theme Toggle 的 circle 动画，持续 700ms：进入夜间时深色画面从触发按钮中心展开，回到日间时深色画面收回按钮中心。始终让不透明的深色快照位于上层，避免日间半透明快照与旧画面叠色、转场结束后亮度跳变。显式切到日间时先同步原生底色再揭示浅色画面，切到夜间则等深色完全覆盖后同步。切回系统时先解除原生主题覆盖，用原生返回的实际主题直接更新，不做快照叠加；真实系统变化再通过媒体事件更新。`theme-transition.css` 持有 View Transition 样式，`useThemeTransition` 负责偏好保存和切换生命周期，初始化不等待原生同步。侧栏与设置共用这条链路，主题未改变、减少动态效果或不支持 View Transition 时直接应用主题。

## Branding

`branding/providerBranding.ts` 把 provider/model 信息映射到内置 token 或用户 data URL 图标。`BrandIconMark.tsx` 负责安全渲染。

- 厂商自动匹配按名称、预置厂商 ID、API 域名依次查询完整图库；模型按模型 ID、名称匹配，未命中时沿用厂商图标。手动指定的预设或上传图标优先。
- `brandNameMatcher.ts` 从图库名称和中文别名生成词边界匹配规则，复用既有品牌别名；API URL 只检查域名，模型命名空间从模型本身向外匹配。
- SVG provider assets 是随应用构建的可信资源。
- 用户图标只接受受限 PNG/JPEG/WebP data URL。
- 未知品牌使用稳定 fallback。
- Settings 和 Chat model picker 应复用同一映射。

## 样式分层

### 全局

- `tokens.css`：颜色、间距、字体、圆角、层级等 token。
- `base.css`：reset、字体和 root 基础。
- `scrollbars.css`：全局原生滚动条固定宽/高 `8px`；亮色模式默认 `#E4E4E5`、hover/active `#585A5B`，暗色模式默认 `#585A5B`、hover/active `#8A8C8D`。颜色不透明且不随强调色变化；由 `base.css` 引入，同一份规则也注入 Pierre 的 Shadow DOM。终端与 `ScrollOverlay` 的自绘滑块复用相同 token，不用透明边框缩小可见厚度。
- `beui.css`：Tailwind 语义色、字体和圆角到宿主 token 的映射，不定义第二套主题。
- `packages/renderer-ui/src/styles/index.css`：通用控件样式唯一入口，按 controls、select、overlays、media、toast 拆分；只在 `main.tsx` 导入一次。
- `primitives.css`：宿主页面标题、Panel、状态徽章和滚动条，不重复定义基础表单控件。
- `brand-icons.css`：共用品牌图标。
- `code-theme.css`：代码高亮 token。
- `file-icons.css`：文件图标。
- `loading-indicators.css`：通用加载动画。

### App shell

- `app/styles/shell.css`
- `app/styles/app.css`
- `app/styles/sidebar.css`
- `app/styles/sidebar-search.css`

### Feature

每个 feature 的 `styles/<feature>.css` 是稳定 import 入口，再用 `@import` 按 shell、message、dialog、tool-run 等职责拆分。

## CSS 规则

- 共享控件维护颜色、状态和焦点样式。业务 CSS 维护自己的 flex/grid 布局、尺寸与状态。共享布局默认值使用 `:where()` 降低优先级。
- 弹层统一挂到 `#setsuna-ui-overlays`，该容器抵消页面缩放，再对内容应用密度。文件坐标菜单用 `PointMenu`，选择器用 `SelectField`；业务浮层沿用视口坐标和这套换算。
- 圆角与阴影引用 `--app-radius-*`、`--app-shadow-*`。弹窗标题、正文和 footer 的左右内边距由 `--sd-dialog-gutter` 控制，表单外的提交按钮通过原生 `form` 属性关联表单。

颜色、交互反馈和减少动态效果的要求见[界面设计规范](../../design.md)。

## Assets

品牌选择器通过 `@lobehub/icons-static-svg` 的完整静态图库提供图标；品牌名称和中文搜索别名由 `pnpm sync:brand-icons` 从已安装版本的源码提交生成。`shared/assets/provider-logos/` 保留目录元数据、本地覆盖图标和 license/README。新增资源时：

- 保留来源与许可。
- 优先构建期静态 asset。
- 不从 runtime Plugin 路径直接渲染任意 SVG。

Workspace app 图标属于 Workspace Apps Feature，保留在 `packages/features/workspace-apps/src/renderer/assets/`。

## 测试

`apps/desktop/renderer/test/unit/shared/` 镜像 branding、hooks、i18n、lib、preferences 和 UI。测试只覆盖业务行为、状态、数据和实际交互，不新增 CSS、类名、图标、布局或动画断言。验证按改动影响选择 lint/typecheck，涉及资源或打包时才构建；只有用户明确要求时才打开浏览器做视觉确认。
