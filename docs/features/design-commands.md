# 画布编辑命令参考

适用于 Setsuna 内的设计聊天。所有操作都绑定当前稿件。外部客户端请使用[只读设计 MCP](design.md#在外部-agent-中读取设计)。

| 当前任务 | 建议路径 |
| --- | --- |
| 只查图层、尺寸、选区或权限 | [定位图层](#定位图层) |
| 给一个明确目标改名或换色 | [直接更新图层](#更新图层)，沿用保存回执的版本 |
| 换父级、改容器尺寸或自动布局、批量调整、按条件修改、删除 | [结构修改先试排](#结构修改先试排) → [核对影响](#核对试排回执) → [一次保存](#续改保存或放弃) |
| 调查报错或确认写入结果 | [查看回执](#实际保存了什么) · [按错误码排查](#失败后怎么处理) · [核对删除范围](#删除图层) |
| 处理组件、主题、图标和图片 | [组件与复制](#组件变体与复制) · [绑定变量](#绑定变量) · [SVG](#插入和重画-svg) · [静态图片](#绘制和导入静态图片) |
| 保存后核对结果 | [验稿与预览](#验稿与预览) · [版本差异](#版本差异) · [原型与导出](#原型与导出) |

## 定位图层

### 按已知信息选择查询范围

| 想读什么 | `design_inspect` 参数 |
| --- | --- |
| 版本、权限和最近保存位置 | `{mode:"index",ids:[]}`，省略 `scope` |
| 整稿根层，包括散层 | `{mode:"index",scope:"document",maxDepth:0}`，即使传 `ids:[]` 也从根层开始 |
| 当前选区本身 | `{mode:"index",scope:"selection",maxDepth:0,geometry:true}` |
| 画板及其直接子层 | `{mode:"index",ids:[boardId],maxDepth:1}` |
| 指定分支内的同名层 | `{mode:"index",ids:[cardId],name:["price","tax","total"]}` |
| 一层的完整属性、绑定和文本 | `{mode:"layers",ids:[id],maxDepth:0}` |

只查版本时还会得到 `rootCount`、`boardCount` 和前 64 个画板。旧稿可能没有 `lastSaved`。成功保存图层编辑后位置随稿件保存，撤销、重做也会恢复。空选区时可在图层列表用历史图标找回画板和区块。

`index` 的 `text` 包含实例覆盖后的文案。超过 160 个 UTF-16 码元时只显示开头并返回 `textLength`。索引、试排和写入摘要里的布局数值最多保留一位小数，原始属性和计算保留原精度。

### 限定匹配和写入范围

`index`、`layers`、`layout`、`audit` 可组合下列条件。各条件同时生效。

- `name` 匹配单个完整名称或最多 256 个名称中的任意一个。`namePrefix` 匹配前缀，`parentId` 只查直接子层。
- `rect:{x,y,width,height}` 匹配与画布区域相交的边界。按上沿筛选时 `minY <= bounds.y < maxY`。
- `projected:false` 排除实例投影。`locked:false` 排除本身或祖先被锁定的层。

**查询和编辑要用相同的分支 ID。** 带过滤条件的查询默认查整稿，`update` 和 `delete` 的 `where` 默认查任务绑定的分支。跨选区一次性修改可给明确的 `ids` 加 `retarget:true`。要在另一分支连续编辑，先用 `design_view({action:"select",ids:[targetId]})`。

`taskScope` 表示任务范围。`canEditSharedResources` 决定能否修改共享定义。查询整稿、全选或清空选区都不会扩大资源权限。

分页时保留原条件和 `revision`，将 `nextOffset` 作为下一页的 `offset`。`limit` 可指定条数，索引每页最多 256 层，属性最多 64 层，逐层诊断最多 32 层。

### 坐标和尺寸

给 `index` 或 `layers` 传 `geometry:true`。`bounds` 表示画布上的绘制边界，`geometry` 中的坐标表示图层自身旋转前的布局原点。

| 想在哪个坐标系定位 | 读取原点 | `coordinateSpace` |
| --- | --- | --- |
| 直接父框 | `geometry.parent` | `"parent"`，默认值 |
| 所属顶层画板 | `geometry.board`，画板 ID 为 `geometry.boardId` | `"board"`，仅适用于有画板的子层 |
| 整张画布 | `geometry.canvas` | `"canvas"`，可用于顶层画板 |

在 `update`、`insert`、`insertSvg` 命令上指定 `coordinateSpace`，批次可设置默认值，单项可覆盖。插入树只转换最外层，嵌套子层相对各自父框。更新时只给一个轴，另一个轴在所选坐标系中保持原值。

`position:"flow"` 表示位置由父框自动布局决定。先检查父框的排列、`gap` 和内边距，再看子层的 `widthMode`、`heightMode`。需要独立定位时才设置 `absolute:true`。

## 结构修改先试排

`design_edit` 的 `dryRun:true` 使用和正式编辑相同的组件投影、Yoga 布局和文字测量，不保存、不增加撤销记录。**试排通过后仍要核对目标、布局和影响范围。**

通过校验的试排会临时显示在画布上，首次自动聚焦画板。同一画板后续试排保留用户的缩放和平移。空稿从[首张画板](../../skills/design-canvas/SKILL.zh-CN.md#空稿起步)开始。每个区块用一次独立的工具调用，传原始 `revision` 和最新 `trialId` 续改。用 `refs` 或 `ids` 取新层 ID，保存前读取这些层必须传 `trialId`。外部 MCP 仍只读取已保存稿。

在渲染进程用 `performance.getEntriesByName("setsuna.design.first-visible", "measure").at(-1)` 查看最近一次本地首屏记录。`duration` 为毫秒，`detail.source` 区分试排 `trial` 和直接保存 `saved`。设计侧栏从提交开始计时，主聊天从本轮首条用户消息开始计时。每次画布任务首次在前台视口绘完有内容的目标层时记一次，忽略只读操作、空画框和重复绘制。这个指标衡量首次可见反馈，整页是否可评审仍需核对内容。

### 在当前稿件中批量编辑

单项修改直接加 `dryRun:true`。多项修改用 `action:"batch"`，只在最外层传 `revision` 和试排参数。每个图层操作指定 `ids` 或 `where`。后续操作看到前面操作的布局结果。最多 64 项，失败时整批不写入。

选中一个自动布局画框，确保直接子层中只有一个文字层。下面的 `run_code` 把文字调到 28 px，子层间距调到 16 px。先试排，核对回执后再[提交](#续改保存或放弃)。

```js
const {revision, layers, nextOffset} = (await tools.design_inspect({
  mode:"index", scope:"selection", maxDepth:1, geometry:true
})).data;
const [row, ...children] = layers;
const labels = children.filter(layer => layer.kind === "text");
if (nextOffset !== undefined || !row?.geometry.layout || labels.length !== 1
    || children.some(layer => layer.parentId !== row.id)) {
  throw new Error("Select one auto-layout frame with one direct text child");
}
const operations = [
  {action:"update", ids:[labels[0].id], fields:{fontSize:28}},
  {action:"layout", ids:[row.id], fields:{gap:16}}
];
const trial = (await tools.design_edit({
  action:"batch", revision, dryRun:true, fields:{operations}
})).data;
store("layoutTrial", trial.validated && trial.trialId ? {revision, trialId:trial.trialId} : null);
text({revision, trialId:trial.trialId, validated:trial.validated,
  matched:trial.matchedIds, feedback:trial.feedback,
  impact:trial.layout?.impact, issues:trial.layout?.issues.slice(0,5),
  issueCount:trial.layout?.issueCount, error:trial.error});
```

### 核对试排回执

智能体调用 `design_edit` 时，`responseMode` 决定返回哪些明细。错误会保留字段路径和定位信息。

| 模式 | 返回内容 |
| --- | --- |
| `compact`（默认） | 版本、试排状态、本次目标 ID、`refs`、`refCount`、新增数 `created`、检查范围内的问题总数 `issues`、影响范围、最多 5 条问题和默认 2 条布局反馈 |
| `normal` | 另含逐项 `operations`、试排 `layout.layers` 或保存后 `inserted`、`updated` 等明细 |
| `full` | 另列试排明细中的新增层，保存时附带差异。可用 `includeDiff:false` 省略差异 |

首次试排、恢复、提交及 `normal`、`full` 模式返回现存引用。用默认的 `compact` 续改时，只把新增或变更的名称写入 `refs`，失效名称列在 `removedRefs`，`refCount` 始终是现存总数。只改 5 条分隔线时，可能收到 `{refs:{},refCount:62,matchedCount:5}`。合并增量时保留未提到的引用。

需要完整映射时，在续改参数中加 `includeRefs:true`，或只读调用 `design_inspect({mode:"index",ids:[],trialId,includeRefs:true})`。大量图层按 ID 点查或用 `design_inspect` 分页。

| 先看什么 | 字段 | 如何判断 |
| --- | --- | --- |
| 能否执行 | `validated`、`applied` | `validated:true,applied:false` 表示校验通过，尚未写入 |
| 此次命中 | `matchedCount`、`matchedIds`、`operations` | 核对目标。`update` 和 `delete` 按去重后的目标计数，显式 `ids` 和 `where` 都适用。ID 最多列 64 个，长路径可能缩短列表 |
| 实际排布 | `feedback`、`layout.layers` | 看位置、尺寸和父框内容范围。`layers` 只列发生变化的层，包括回流和组件投影 |
| 最终影响 | `layout.impact` | 对比原稿和整份候选稿。看 `changedCount`、`boardCount`、`instanceCount`、`variantCount` 和 `wrapChangedCount` |
| 裁切和溢出 | `layout.issues`、`layout.issueCount` | 结合 `layout.checkedRules` 和 `layout.skippedRules` 判断。问题可能在试排前就存在 |

#### 判断内容是否放得下

`normal` 和 `full` 默认反馈前 8 个结果层和直接父框。用 `feedbackIds` 指定最多 16 层，传 `[]` 省略。`clip` 表示画框是否裁切，`clipped` 表示该层实际受到裁切。`content.outside` 是越界的直接子层数。

`content.requiredWidth` 和 `content.requiredHeight` 按当前排布的右边和下边计算，含流式布局末端内边距。向左和向上越界另列。宽度变化可能引起重新换行，因此先试宽，再看需要多高。参见[可运行的画框试排示例](../../skills/design-canvas/SKILL.zh-CN.md#试排示例)。

#### 区分命中和实际改动

把两层宽度都设为 260，其中一层已经是 260，其他属性不变时会得到 `matchedCount:2`、`layout.impact.changedCount:1`。写入同值或批内改回原值仍算命中。

- 本次操作看 `matchedCount`、`matchedIds`、`operations` 和 `changes`。从开始试排到现在累计执行的项数看 `trialOperations`。
- 整体净变化看 `layout.impact`。其中 `wrapChanged` 表示是否发生自动折行变化，`wrapChangedCount` 是受影响的文本层数，含实例投影。
- 当前范围内的总量看 `layout.layerCount` 和 `layout.issueCount`。明细受回执长度限制。

### 选择检查范围

先选 `validation` 确定需要查什么。一般只返回相关分支的图层变化。需要跨分支的变化明细时再加 `layoutScope:"document"`，它也会把快速检查和压力测试扩到整稿。`layout.scope` 表示图层范围，`layout.auditScope` 表示验稿范围。

默认 `compact` 续改时，快速检查只覆盖本次目标、回流或投影变化的分支，回执标记 `layout.scope`、`layout.auditScope` 为 `"step"`。此时 `layout.impact` 仍与原稿比较。要重查累计修改涉及的分支，可显式指定 `layoutScope:"branch"`。共享样式变更保留原有检查范围。交付前对完成的画板验稿，单次续改没有发现问题不代表整页通过。

| `validation` | 用途 |
| --- | --- |
| 省略或 `"layout"` | 快速检查几何、文字溢出及 `fillInHug` |
| `"stress"` | 用 `update` 或 `batch` 传入实际长文案、大金额或翻译，完整检查受影响画板和同板相邻内容。工具不会生成替换文案 |
| `"audit"` | 按默认整稿规则检查布局、对比度、遮挡及引用 |
| `"full"` | 在整稿检查中增加疑似重叠 |

### 续改、保存或放弃

可批量的命令和 `batch` 试排成功后返回 `trialId`。每个参与者保留一份有效试排，累计最多 64 项。**始终使用原始 `revision` 和最新的 `trialId`。**

| 目的 | 操作 |
| --- | --- |
| 检查候选稿 | 给 `design_inspect`、`design_measure_text`、`design_preview` 或 `design_view` 的 `fit` 传 `trialId`。省略时查看已保存稿。试排预览禁用网络访问 |
| 在候选稿上继续调 | 用 `dryRun:true,trialId` 继续编辑。可引用 `temporary:true` 的临时图层 ID，提交后保留最终存在的 ID |
| 丢弃误选的修改并重来 | 发起新试排，省略 `trialId`。先前的试排在新的可续接试排成功后失效 |
| 放弃候选稿 | `design_edit({action:"discardTrial",revision,trialId})` |

确认布局后，在同一任务的另一次 `run_code` 中用 `load` 取回参数。若有续改，先用最新的试排 ID 更新缓存。提交时无需重发操作。

```js
const proposal = load("layoutTrial");
if (!proposal) throw new Error("Run and verify the layout trial first");
const saved = (await tools.design_edit({action:"commitTrial", ...proposal})).data;
text({applied:saved.applied, revision:saved.revision, feedback:saved.feedback});
```

切换选区、写入、版本变化或任务结束后，不能用旧令牌直接提交。`run_code` 的局部变量不会跨调用保留。连续写入时逐次 `await`，下一次用上一条保存回执里的 `revision`。

### 继续试排或恢复中断的任务

同一选区追加消息会保留试排。需要继续上次工作时，先调用 `design_inspect({mode:"index",ids:[]})`。

| 返回字段 | 接下来怎么做 |
| --- | --- |
| `activeTrial` | 使用 `activeTrial.trialId` 直接续改 |
| `recoverableTrial` | 调用 `design_edit({action:"restoreTrial",revision,trialId:recoverableTrial.trialId})`。核对返回的新 `trialId` 对应的内容，再继续编辑 |
| 两者都没有 | 核对当前稿件、选区和已保存内容 |

主任务的可续接试排会尝试在本机应用数据目录保存最近一份操作记录。回执 `checkpointed:true` 表示成功，`false` 表示当前改动仅在内存中。记录上限 8 MiB，24 小时后失效，后续写入时清理过期记录。恢复要求对话、稿件、版本及操作范围匹配，重新执行布局和权限检查。恢复本身不写入稿件。提交或明确放弃会清除恢复点。子代理独立试排，不读取或覆盖主任务的恢复点。

### 哪些命令需要单独调用

批次不能嵌套。`alternatives`、`paste`、`replace`、`linkLibrary`、`unlinkLibrary`、`addNote`、`convertScript` 和 `retarget:true` 的操作单独调用。它们的试排不返回 `trialId`。校验通过且结果符合预期后，去掉试排参数重新提交原命令。

## 写入回执与常见错误

### 实际保存了什么

| 回执 | 含义 |
| --- | --- |
| `applied:true` | 已产生新版本。`refreshed:false` 说明画布未确认刷新，先重读，避免重复写入 |
| `applied:false` | 这次没有保存。区分试排、校验失败和结果没有变化 |
| `changes`、`count`、`ids` | 编辑操作数、结果根层总数、前 64 个根层 ID。纯删除省略 `count`，`ids` 为空数组 |
| `insertedCount`、`inserted` | 新层总数，`normal` 或 `full` 还会列出前 256 层的 ID、父 ID、名称及实际边界 |
| `updated` | `normal` 或 `full` 下直接执行 `update` 或 `replaceSvg` 后，画布确认的前 64 个目标 |
| `removedCount` | 删除的实际层数，含后代。只删除一个带三个子层的框时，直接执行的回执为 `matchedCount:1`、`changes:1`、`removedCount:4` |

### 失败后怎么处理

| 信号 | 处理方法 |
| --- | --- |
| `REVISION_CONFLICT` | 其他编辑已保存。重读相关分支后重算，保留并发修改 |
| `INVALID_LAYERS` | 按 `issues[].path` 和图层名定位字段。缺失项参考 `suggestedValue`，`omitted` 表示省略的诊断数 |
| `NON_EDITABLE_TARGETS` | 核对[实例投影和锁定层](#处理批量命中的实例和锁定层)。试排的 `validated:false` 表示整批被阻止 |
| `REFERENCED_LAYERS` | 先处理[删除引用](#删除图层)，再重试 |
| `MISSING_OPERATION_IDS` | 补齐[绑定变量](#绑定变量)所需的目标，`path` 会标记遗漏位置 |

批量失败的 `operationIndex` 从 0 开始。`advice` 提示同版本重复读取、连续无变化或布局回到旧值，不会阻止正常编辑。遇到位置反复时，先检查父框和坐标系。

### 处理批量命中的实例和锁定层

例如，`where:{name:"kpi.label"}` 命中一个主组件标签和三个实例投影时，试运行会返回 `matchedCount:4`、`editableCount:1`、`projectedCount:3` 和 `lockedCount:0`。对应的 `editableIds`、`projectedIds` 和 `lockedIds` 各自列出最多 64 个 ID，长路径可能使列表缩短。数量覆盖全部目标。投影层优先归到 `projectedIds`，锁定状态包含祖先层的锁定。

要统一修改共享样式，先确认主组件，再用 `ids:[masterId],where:{name:"kpi.label",projected:false}` 限定到可直接修改的源层。只替换某个实例的文字或图片时，对该实例用 `override`。确定要排除锁定层时加 `locked:false`。`design_inspect` 也接受这两个条件，可先核对范围。

### 删除图层

1. 用 `design_inspect({mode:"references",ids:[targetId]})` 查指向图层、变量、样式或素材路径的引用。
2. 给 `delete` 加 `dryRun:true`，核对 `estimatedRemovedCount`、`descendantCount`、`affectedInstanceCount`、`externalReferenceCount` 和阻塞引用数量 `blockingReferenceCount`。`externalReferences` 优先列出阻塞来源。批次在 `operations[]` 中按每项删除前的状态统计。
3. 删除会破坏跳转或实例时，按回执给出的来源处理依赖。可在同一批次内先修改引用再删除。跳转和浮层的 `interaction.targetId` 必须指向顶层画板。

直接执行混合批次时，各删除项在 `operations[]` 中报告实际删除层数。提交试排后若要核对混合修改，用 `includeDiff:true` 查看保存差异。

## 图层和资源

### 更新图层

不确定哪些属性可改时，先查 `design_inspect({mode:"capabilities",layerKind:"image"})`。`editableFields` 列出 `update` 字段，`supportedActions` 和 `conditions` 说明操作和前提。`unsupportedFields` 提供替代方法，例如给图片加圆角时可给父框设置 `cornerRadius` 和 `clip:true`。

`design_edit({action:"update",revision,ids:[id],fields:{name:"商品标题"}})` 可以直接修改一层。同一组属性可一次更新多个显式 ID。缩放组时先按编辑器规则调整子层，再应用显式子层修改。

### 插入、排序和蒙版

`run_code` 在可用 `design_edit` 时提供 `design`，辅助函数返回普通图层对象。已知 Lucide 名称时，直接把 `{kind:"icon",icon:"trophy",width:18,height:18,color:"#386FFF",strokeWidth:1.8}` 放进 `children`，保存为可编辑矢量层。

```js
const {revision} = (await tools.design_inspect({mode:"index",ids:[]})).data;
const fields = design.column({ref:"board", name:"智能体榜", width:320, padding:20, gap:12, children:[
  design.row({align:"center", gap:8, children:[
    design.icon("trophy",{size:18,color:"#386FFF",strokeWidth:1.8}),
    design.text("智能体榜",{ref:"title",size:20,weight:600,lineHeightPx:28})
  ]})
]});
const operations = [
  {action:"insert",ids:[],fields},
  {action:"insert",ids:["$board"],fields:{layers:[
    design.divider({color:"#E5E7EB"}),
    design.text("1　资料检索",{size:16}), design.text("2　会议纪要",{size:16})
  ]}}
];
const trial = (await tools.design_edit({action:"batch",revision,dryRun:true,fields:{operations}})).data;
text({revision,trialId:trial.trialId,refs:trial.refs,issues:trial.layout?.issues,error:trial.error});
```

`design.frame(options)`、`design.rect(options)` 和 `design.image(assetPath,options)` 也可嵌套使用。`row`、`column` 默认随内容伸缩，可直接传 `padding`、`paddingX`、`paddingY`、`paddingSides`、`gap`、`align`、`justify` 和 `wrap`。例如 `design.row({padding:0,paddingX:16,gap:8})`。`paddingSides: [10, 14, 10, 20]` 的四个值依次对应上、右、下、左。同名参数以 `layout` 中的值为准，方向由行或列决定。`color` 简写生成填充，图标的 `color` 控制描边。

在插入树上用 `ref` 标出需要复用的层。用字母、数字或下划线开头，之后还可用点和连字符，最长 64 字符，每份试排至多 1024 个唯一引用。同一批次的后续操作可用 `$title` 等名称指定 `ids`、`parentId`、`beforeId`、`maskId` 或 `interaction.targetId`，也可用于 `where.parentId` 和 `bindings[].ids`。普通文字中的 `$` 原样保留。跨调用用首次返回并缓存的 `refs.title` 实际 ID。删除子树会移除相应引用，保存后回执仍可取到最终 ID。引用名不写入设计稿。

页面区块和卡片各自使用画框。行、列和徽章可使用自动布局，图层名可独立于显示文案，例如 `card.orders.link`。文本给定 `width` 时默认使用固定宽度，省略宽度时随文字伸缩。徽章文字垂直居中可在定高画框上使用 `layout:{direction:"horizontal",align:"center",justify:"center",padding:0,gap:0}`。

`insert` 用 `children` 创建嵌套层，`fields.layers` 同时插入多棵树。顶层新画板用 `ids:[]` 和 `fields.kind:"frame"`。`insert` 和 `insertSvg` 的 `fields.beforeId` 指向已有同级层。新根按输入顺序排在它之前，自由布局中绘制在它下方。省略时追加到末尾。

画框、闭合形状和文字默认无描边，线段和箭头有可见描边。传描边时给出 `color` 和有限的正数 `width`。`mask` 的 `ids` 包含形状和内容，`fields.maskId` 可指定可见的闭合形状，省略时按画布层序取最上层。

### 方案选择、融合和局部修改

`design_edit` 的 `alternatives` 要求显式目标。以下调用把两棵与 `insert` 相同的可编辑画板树放在已有内容右侧，以一次提交保存。传入 2 到 64 个具名顶层画板。需要试排时加 `dryRun:true`。已有独立画板则直接给 ID，省略 `fields`，位置保持原样。

```js
await tools.design_edit({ action: "alternatives", revision, ids: [], fields: { layers: [first, second] } })
```

用 `design_inspect({mode:"index",ids:[]})` 查最近 32 组 `alternatives`。每组有按比较顺序排列的 `boardIds` 和用户选择的可选 `adoptedId`。删除或移出根层的画板退出分组，少于两个成员的组解散。

融合或再试两版时，调用 `design_edit({action:"alternatives",ids:[baseId],revision,fields:{names:["精简版","大图版"]}})`。每个名称创建一份可编辑的副本，返回的 `ids` 只包含新画板。原画板已有分组时保留原组和采用记录，未分组时与副本组成新组。每组最多 64 张画板。

融合给一个新名称，读取其他引用的画板或局部图层，将所选属性和内容应用于副本。再试两版给两个名称。局部变体要先从副本的子树定位对应元素，不能沿用原图层 ID 进行修改。直接修改选区则只操作消息指定的图层。

### 组件、变体与复制

`design_export({action:"copy",format:"layers",ids})` 后，同稿 `paste` 和 `replace` 保留实例、内容覆盖、尺寸模式和可复用的变量绑定。复制主组件会得到实例。传 `fields:{detached:true}` 可显式粘贴为普通图层。根层位置与旋转按粘贴目标重新计算。

用 `createVariant` 创建变体时，`fields.name` 同时指定变体名和默认图层名。要分开命名时传 `fields.layerName`。新变体默认放到现有顶层画板右侧，也可用 `fields.x` 和 `fields.y` 定位。

AI 可在当前稿件插入已链接库的组件，对单个实例执行 `detach`，再修改拆出的图层。分离保留根层 ID，传 `responseMode:"normal"` 可从保存回执的 `inserted` 获取子层 ID。仍绑定共享颜色的填充或描边可改绑本稿变量，也可改用局部色值。

### 绑定变量

用 `design_resources({kind:"styles"})` 查已有变量。选区任务可绑定现有变量。整稿任务可用 `setStyle` 添加定义，例如 `fields:{styles:{accent:{kind:"color",name:"主色",color:"#4F7CFF"}}}`。建层时用 `fills:[{color:"#4F7CFF",styleId:"accent"}]` 保持引用。

传入操作级 `ids` 时，列表须覆盖所有 `bindings[].ids`。某个绑定项省略 `ids` 时沿用命令目标。支持图层变量、自动布局变量、文字样式 `textStyleId`、纯色填充和描边、阴影颜色。引用按画板变量模式解析。

```json
{"action":"bindTokens","revision":"<刚读取的 revision>","fields":{"bindings":[
  {"ids":["label","amount"],"field":"fills.0.color","tokenId":"muted"},
  {"ids":["amount"],"field":"fontSize","tokenId":"bodySize"},
  {"ids":["card"],"field":"layout.gap","tokenId":"spacing"}
]}}
```

`LOCKED_LAYER`、`PROJECTED_LAYER` 和 `OUTSIDE_TASK_SCOPE` 分别表示锁定、实例投影和任务范围限制。目标越界、被锁定或类型不匹配时整批取消。

### 插入和重画 SVG

批量查询用 `design_resources({kind:"icons",queries:["trophy","bot","book-open"],exact:true,includeDefinitions:true})`。图标、字体和组件一次可查 1 至 64 个词，和单个 `query` 二选一。`results` 保持输入顺序，未命中时对应的 `items` 为空。各词共享 64 条结果额度，按各自的 `nextOffset` 续查。`definitions` 对应图标插入字段、文本字体字段或组件实例字段。

`insertSvg` 优先采用 SVG 声明的尺寸，否则按 viewBox 或路径范围导入。可传 `x/y`、`width/height` 和 `strokes`，只传宽或高时等比缩放。Lucide 图标查询优先精确同名，`exact:true` 只返回同名图标。

#### 按顺序插入

`fields.icons` 可批量传图标，`fields.svgs` 可混排图标和 SVG。两者一起用时先插 `svgs` 再插 `icons`，合计最多 64 项。一项无效就整批取消，错误指出下标。

以下片段假设同一画板中已有标题 `titleId`。`waves` 和 `boat` 是共用视口的 SVG 字符串。插入后船在海浪上方、标题下方。

```js
const saved = (await tools.design_edit({
  action: "insertSvg", revision, ids: [boardId],
  fields: {
    beforeId: titleId,
    svgs: [
      { name: "海浪", markup: waves, x: 0, y: 0, bounds: "content" },
      { name: "船", markup: boat, x: 0, y: 0, bounds: "content" }
    ]
  }
})).data;
const [wavesId, boatId] = saved.ids;
text({ wavesId, boatId, revision: saved.revision });
```

默认 `bounds:"viewport"` 保留 SVG 视口。`bounds:"content"` 按路径边界收紧图层，`x/y` 和 `width/height` 仍指定原始视口。需要视口裁切的 SVG 保留裁切框。图形的 SVG `id` 会成为独立子图层的名称。

`svgPlacement.content` 是内容在原视口中的位置和尺寸，`svgPlacement.viewport` 是原视口在裁边后图层中的位置和尺寸。

#### 保留根层重画

1. 对有 `svgSource` 的根层调用 `design_inspect({mode:"svg",ids:[id]})`。长源码固定首次 `revision`，按 `nextOffset` 续读并拼接 `markup`。
2. 先看 `modified`。若为 `true`，源码未包含手工路径修改。只改局部时直接更新子层。替换会收到 `SVG_MODIFIED`，明确要覆盖时才传 `fields.allowModified:true`。锁定路径和混合内容分组受保护。
3. 调用 `design_edit({action:"replaceSvg",ids:[id],revision,responseMode:"normal",fields:{markup}})`。根 ID、父层、顺序、旋转、翻转和原视口保留。收紧边界的图层随新轮廓更新。旧路径被替换，从保存回执的 `inserted` 获取新 ID。

旧稿中没有源码的 SVG 矢量或纯 SVG 路径组可以直接提供新 `markup` 替换。源码按文本保存，画布和导出都使用解析后的矢量。普通查层和 `design_diff` 中的 `svgSource` 只包含源码长度、修改状态和边界模式。

### 绘制和导入静态图片

用 `design_asset({action:"image",sourcePath:"src/assets/card-blue.png"})` 读取当前工作区内的图片，支持 SVG。也可用 `{action:"image",attachmentId,crop:{x:0,y:0,width:240,height:120}}` 取当前会话中模型可见的用户图片。文件路径、附件 ID 和 Base64 三选一。前两种来源的位图可按校正方向后的整数像素裁成 PNG，矩形须完全在图内。复用返回的素材路径，无需在模型上下文中传图片字节。

放弃试排会撤下候选图层，已导入的素材保留供复用。用 `design_resources({kind:"images",unusedOnly:true})` 只读查询当前稿件导入的闲置图片。结果排除已保存各页、可读取的链接库和当前调用者最新试排结果仍在引用的图片。将 A 换成 B 后，如果没有其他引用，A 会立即重新出现在结果中。恢复记录、其他稿件或参与者仍可能需要同一文件，查询结果不能作为删除依据。

当前设计任务允许 `design_asset` 时，`run_code` 提供 `createCanvas(width,height)`。下面用一块像素缓冲区生成纹理。执行后可将返回的路径传给 `design_edit` 的图片层 `fields.assetPath`。完整的插入示例见[内置设计技能](../../skills/design-canvas/SKILL.zh-CN.md#用-canvas-2d-生成静态素材)。

```js
const c = createCanvas(512, 512), ctx = c.getContext("2d");
const image = ctx.createImageData(c.width, c.height);
for (let i = 0; i < image.data.length; i += 4) {
  image.data[i] = image.data[i+1] = image.data[i+2] = Math.random() * 255;
  image.data[i+3] = 255;
}
ctx.putImageData(image, 0, 0);
text(await c.toImageAsset("grain.png"));
```

支持路径、线性/径向/锥形渐变、变换、裁切、文字和像素读写。用 `getImageData(x,y,w,h)` 读取已画内容，`drawImage` 只能引用同一次执行创建的画布。需要跟随尺寸和参数更新时使用 `script` 图层，保留编辑能力的文字和图形分别用原生文字和 SVG。

一次执行最多 16 个画布、合计 8,388,608 像素和 250,000 次绘图接口调用。每个画布和像素区域的宽高为 1 至 4096 的整数，面积上限为 4,194,304 像素。PNG 文件名仅接受不含路径的 `.png` 名称，单张上限 8 MiB，累计上限 32 MiB。每次导入占用一次工具调用。导入和图层插入分别生效，插入失败时可复用已有的素材路径。

用 `convertScript` 转换脚本输出时，可通过 `ids` 一次指定多个已生成内容的脚本层。任一脚本没有可用输出或无法编辑，整批不保存。

## 验稿与预览

### 验稿范围

整板验稿用 `design_inspect({ids:[boardId],mode:"audit"})`。局部验稿沿用[图层过滤条件](#限定匹配和写入范围)。对比度、遮挡和裁切会参考周围图层与祖先，统计只包含命中范围。单查文字或遮挡它的图层都能定位遮挡问题。

| 想知道什么 | `design_inspect` 参数 |
| --- | --- |
| 总共有多少问题，分布在哪里 | `mode:"audit"` 返回 `checked`、`issueCount`、`summary` 和 `issues`。超出预算时只对问题明细分页 |
| 每一层的检查结果 | `mode:"layout"`，每页最多 32 层 |
| 快速检查越界、文字溢出和填充尺寸冲突 | 加 `preset:"quick"` |
| 同时检查对比度、遮挡和疑似重叠 | 加 `preset:"full"` |
| 只看指定问题 | 用 `checks:["outOfBounds","textOverflow","lowContrast"]`，与 `preset` 互斥 |

两种预设在 `audit` 中还检查引用。核对 `checkedRules` 和 `skippedRules` 后再解释结果。`path` 从顶层开始，超过八级时省略中间部分。

#### 追溯裁切来源

先区分超出父框、实际被裁切和裁切待复核。裁切按 `clipperId` 和参与裁切的蒙版 `maskId` 聚合。裁切框在范围外仍会标明来源，`affectedCount` 和 `examples` 只包含命中层，样例最多四个。内层裁切和文字自身溢出分别计数。

`overflow` 按边给出超出距离（设计像素）及画布坐标系中的起止点。侧边工具条的「检查布局」使用同一报告。点击问题可定位图层并查看标尺，同一边有多层越界时显示最大距离。

### 对比度和重叠

图形组合的画框可声明 `role:"icon"` 或 `role:"illustration"`，把直接子层之间的图形叠放标记为预期重叠。文字、带交互的控件和画框外的相邻元素仍会检查。

| 诊断 | 判断依据与处理 |
| --- | --- |
| `lowContrast` | 比较实测 `ratio` 和阈值 `minimum`，普通文字为 4.5∶1，大字为 3∶1。若提供 `suggestedColor`，可按问题 `id` 调整文字，注意保留主题绑定 |
| `unverifiedContrast` | 缺失图片、动态着色器、透明背景或取样不足，需看预览确认 |
| `possibleOverlap` | `priority:"high"` 优先列出文字排版范围相交或两个控件点击区域相交。`id` 和 `peers` 指向相交的同级层，即使冲突文字在更深的画框中 |
| `expectedOverlap` | 加 `includeExpectedOverlaps:true` 查看，`relations` 与 `peers` 逐项对应。每类每层最多给四个对象及总数 |

**取样。** 叠层、圆角、图片或渐变影响背景时，按字形覆盖处的像素取样，报告低于阈值的最差结果。可利用输入一致的脚本结果和已加载的静态着色器。完全被不透明层遮住的文字单独检查遮挡。仅在文字为单一不透明纯色且能确认新颜色符合背景亮度范围时提供建议色。

**相交。** 文字按分行和富文本片段估算，考虑对齐、换行和裁切。控件使用完整的可见点击区域。`spacing` 表示仅留白相交，`background` 表示背景与前景，`decoration` 表示嵌套装饰，`illustration` 表示同一 SVG 内的路径，`overlay` 表示图片上的半透明色层。若底层已有文字或控件，仍检查它们与前景的冲突。遮挡和对比度独立判断。

### 测量文字

`design_measure_text` 每次可测量 1 至 256 条文本。新文案用 `{text,fontSize}`。试换文案可用 `design_measure_text({items:[{layerId,text:"替换文案"}]})`，直接继承文本层的排版和富文本范围。固定和填充宽度采用解算结果，随内容伸缩时沿用 `maxWidth`。可逐项覆盖属性，省略文案则量原文。结果按顺序给出自然尺寸 `natural` 和有限宽时的折行尺寸 `constrained`。

文本层、文字样式和测量中的数值 `lineHeight` 均为倍率。`fontSize:20` 时，`lineHeight:{value:28,unit:"px"}` 会按当前字号换算为 `1.4` 保存，之后字号变化时按比例缩放。测量回执给出基础像素行高 `lineHeightPx`。倍率超过 4 时，测量的 `warning`、新建或修改文字排版的 `warnings` 都会提示实际像素行高和单位写法。试运行和提交使用同一规则，保留显式输入的倍率。

### 预览限制

`design_preview({ids:[boardId],trialId,fit:true,audit:"quick"})` 用同一份试排聚焦、预览并验稿。`audit:"full"` 还检查可能的重叠。返回 `audit.summary`、问题总数和最多 8 个问题，完整列表用 `design_inspect` 的 `audit` 模式读取。局部预览的 `rect` 只裁图片，验稿范围仍是指定分支。只需聚焦时用 `design_view({action:"fit",ids:[boardId],trialId})`。

调用 `design_preview({ids:[boardId],scale:1})` 按原尺寸预览整板，传 `scale:2` 可整板放大。省略 `scale` 时给出小图预览，整图最长边 1024 像素，局部最长边 2048 像素，均不超过 1024² 像素。要单看局部可加 `rect:{x,y,width,height}`，相对画板左上角。超出画板时取交集，完全在画板外时返回错误。局部回执带 `coordinateSpace:"board"` 和实际裁取的边界。

多画板默认沿用画布位置。用 `design_preview({ids:[desktopId,mobileId],layout:"grid"})` 按传入顺序紧排 2 至 32 个可见顶层画框，保留相对尺寸和描边。回执带 `coordinateSpace:"grid"` 和每个画框在拼图内的 `tiles[].bounds`，乘以实际倍率可换算为图片像素。拼图与局部 `rect` 互斥。

显式指定 `scale` 时，整板和局部均按原图层重绘，最长边 8192 像素，总计最多 1600 万像素，PNG 最多 4 MiB。回执的 `requestedScale` 是请求倍率，`scale`、`pixelWidth` 和 `pixelHeight` 给出实际倍率和尺寸。降低倍率时，`limitedBy` 表明触发了边长（`edge`）、像素总数（`pixels`）或编码体积（`bytes`）上限。

### 版本差异

保存前记下 `revision`。保存后用 `design_inspect({mode:"audit",baseRevision:revision,changesOnly:true})` 核对新增和解决的问题、受影响画板、换行和几何变化。`wrapChanges` 区分显示行数 `beforeLines/afterLines` 和自动折行次数 `before/after`。手动换行只计入显示行数。

`design_diff({baseRevision})` 比较已保存的图层、层级顺序、共享资源、原型起点和标注。省略基准时比较上一次保存。写命令加 `includeDiff:true` 可直接取得本次提交的差异。`summary.updated` 按变化字段计数。翻页时固定两个版本号，超长值以带长度的摘要返回。

历史与撤销共用运行时生命周期，最多缓存 12 份稿件、每份 32 个先前版本。外部改写、缓存淘汰或重启后，失效的基准返回 `BASE_REVISION_UNAVAILABLE`。

## 原型与导出

### 设置原型起点

`design_prototype` 的 `start` 记录 `startBoard`。`restart` 清空历史和浮层并重回起点，编辑选区不影响它。给 `start` 或 `restart` 传 `ids:[boardId]` 可指定新起点。

### 分段读取 HTML

`design_export` 对 `html` 和 `html-tailwind` 支持 `action:"return"`，直接返回 `html`。`copy` 通过桌面剪贴板写入。复制失败时，源码会随 `exported:false` 一同返回。大段源码在首次渲染后提供 `exportId`、`totalChars` 和 `nextOffset`。每个参与者只保留自己最近一次分段导出的快照。后续使用 `return` 和相同的图层、格式及授权范围续读。稿件版本或目标变化时需要重新导出。

```js
const request = {action:"return", format:"html-tailwind", ids:[boardId]};
let page = (await tools.design_export(request)).data;
let html = page.html;
while (page.nextOffset !== undefined) {
  page = (await tools.design_export({...request, exportId:page.exportId, offset:page.nextOffset})).data;
  html += page.html;
}
text(html.length);
```

偏移量按 JavaScript 字符串下标计算。对很大的文件可以逐段处理，或用 `save` 打开保存界面。

## 命令范围与撤销

| 操作范围 | 设计任务可以调用的功能 |
| --- | --- |
| 图层和布局 | 创建、移动、排序、复制粘贴与替换、对齐分布、编组、自动布局、蒙版、布尔运算、锁定与隐藏 |
| 内容与外观 | 编辑文本和局部样式、填充描边、渐变、图片、阴影、矢量节点、画笔和铅笔、SVG 与图标、网页、脚本与着色器 |
| 组件与资源 | 查询可用资源、创建组件和变体、插入与分离实例、覆写内容。整稿任务还可管理本稿的样式、变量、集合与资源库链接 |
| 预览和交付 | 选择或适应图层、缩放和平移、设置像素网格与吸附、读取画布预览、测试原型热点与返回、复制可编辑图层、导出 PNG、SVG、HTML 或 Tailwind HTML |
| 稿件与资产 | 导入项目资产。可查询已安装的字体。稿件管理、字体安装和移除由用户手动操作 |

画布撤销作用于稿件内容。资产文件、系统剪贴板和已保存的导出文件各自沿用原有操作语义。工具和文档契约位于 `packages/features/design/src/contracts`，命令规划和预览在 `renderer/agent`，运行时在持有文件写锁时校验版本及选区范围。
