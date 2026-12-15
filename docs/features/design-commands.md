# 画布编辑命令参考

这些命令用于 Setsuna 内的设计聊天。以下按一次编辑的顺序说明怎样确定目标、提交版本和检查结果。需要连接 Codex、Claude Code 等外部客户端时，使用[外部设计 MCP 的只读接口](design.md#在外部-agent-中读取设计)。

## 组织图层和批量写入

不确定图层能改哪些属性时，先查 `design_inspect({mode:"capabilities",layerKind:"image"})`。`editableFields` 对应 `update`，`supportedActions` 列出该类型可能使用的命令，`conditions` 说明前置条件。`unsupportedFields` 提示替代操作，例如给图片加圆角可在父画框设置 `cornerRadius` 和 `clip:true`。用 `mask` 时，`ids` 包含形状和内容，`fields.maskId` 可指定可见的闭合形状。省略时按画布层序取最上层。

需要共用颜色或随主题变化时，用 `design_resources({kind:"styles"})` 查已有变量。整稿任务可用 `setStyle` 添加变量，例如 `fields:{styles:{accent:{kind:"color",name:"主色",color:"#4F7CFF"}}}`。建层时用 `fills:[{color:"#4F7CFF",styleId:"accent"}]` 绑定，之后改变量值会同步到引用它的图层。通过 `design_inspect` 返回的 `taskScope` 查看任务范围，用 `canEditSharedResources` 判断能否修改共享定义。选区任务可绑定已有变量。查询整稿、全选或清空选区不会扩大权限。

页面区块和卡片各自使用画框。行、列和徽章可使用自动布局，图层名可独立于显示文案，例如 `card.orders.link`。文本给定 `width` 时默认使用固定宽度，省略宽度时随文字伸缩。徽章文字垂直居中可在定高画框上使用 `layout:{direction:"horizontal",align:"center",justify:"center",padding:0,gap:0}`。

用 `design_edit` 的 `insert` 在画框上写 `children`，或用 `fields.layers` 一次插入多棵树。`insert` 和 `insertSvg` 的 `fields.beforeId` 指定目标父层下已有的同级层。新根层按输入顺序排在它之前，在自由布局里绘制于其下方。省略时追加到末尾。一次提交对应一次撤销。使用 `run_code` 时按顺序 `await` 每次写入，下一次传入上一次的 `result.data.revision`。

| 要确认的事 | 读哪个回执 |
| --- | --- |
| 还没写入，布局排得下吗？ | 传 `dryRun:true`。成功会返回 `validated:true, applied:false`。在 `layout` 里看布局解算后的实际宽高、边界，以及裁切、文本溢出和 `fillInHug`；`layerCount` 与 `issueCount` 是完整数量，明细有长度限制。标有 `temporary:true` 的 ID 只在试算中有效。 |
| 哪些匹配层不能直接写？ | `update`、`delete` 试运行遇到实例投影或锁定目标会返回 `code:"NON_EDITABLE_TARGETS", validated:false, applied:false`。查看 `matchedCount`、`matchedIds` 和分组结果。正式提交会拒绝整批操作并在错误中提供同样的诊断。 |
| 一批命令为何被拒绝？ | `INVALID_LAYERS` 的 `issues` 指向无效字段，给出原因和已知图层名。每条描边都需要 `color` 和有限的正数 `width`。缺少描边宽度或必填布局字段时可取 `suggestedValue`。`omitted` 表示省略的诊断数。预检与正式提交共用字段校验。 |
| 实际写入了哪些层？ | 回执带当前 `revision` 和编辑操作数 `changes`。除删除外，`count` 是结果根层总数，`ids` 最多列出前 64 个根层 ID。画布确认保存后，`insertedCount` 是新层总数，`inserted` 列出前 256 个新层的 ID、父 ID、名称与实际边界。还可用 `design_inspect({mode:"index",name:"card.orders.link"})` 查全部同名目标，必要时翻页。 |
| 该重新读稿还是重试？ | `REVISION_CONFLICT, applied:false` 表示版本冲突，先读取当前版本再决定如何合并。`applied:true, refreshed:false` 表示已经保存，重新检查稿件即可。 |

`update` 和 `delete` 的 `matchedCount` 统计去重后的目标层数。用显式 `ids` 或 `where` 试运行都能看到 `matchedCount` 和前 64 个 `matchedIds`。删除回执省略 `count`，`ids` 为空数组。正式执行后的 `removedCount` 包含随父层一起删除的子层。例如只指定一个带三个子层的画框，回执为 `matchedCount:1`、`changes:1`、`removedCount:4`。

预检在临时稿上使用与编辑器相同的组件投影、Yoga 布局与文字测量。`layout.impact` 按编辑前和整批操作结束后的差异统计直接修改层数 `changedCount`、受影响的画板数 `boardCount`、实例数 `instanceCount` 和变体数 `variantCount`。写入同值或在批内改回原值仍计入 `matchedCount`，最终没有变化的层不计入 `changedCount`。`layout.layers` 只列发生变化的层，包括因布局和组件投影受到影响的层。`wrapChanged` 和 `wrapChangedCount` 反映自动折行数发生变化的文本层，包含投影。默认只列出编辑分支内的图层变化和问题。传 `dryRun:true,layoutScope:"document"` 可检查全部画板和投影。正式写入时 runtime 在文件锁内复查版本与任务选区。

### 在当前稿件中批量编辑

设计工具绑定当前稿件。用户在设计界面管理稿件和全局字体。新建画板用 `insert` 和 `ids:[]`，修改现有页面时直接使用目标图层。测试操作优先用 `dryRun:true`。

不同类型的修改可以一次提交，失败时整批不保存，成功时一次撤销。仅在最外层传版本和试排参数，每个图层操作单独指定 `ids` 或 `where`。后续操作使用前面操作的结果。最多 64 项，嵌套批次、剪贴板、库链接、批注、脚本转换和单次跨选区操作请单独调用。

```js
const fields = { operations: [
  { action: "update", ids: [titleId], fields: { fontSize: 28 } },
  { action: "layout", ids: [rowId], fields: { gap: 16 } },
  { action: "update", ids: [buttonId], fields: { fills: [{ color: "#006C58" }] } }
] }
const trial = (await tools.design_edit({ action: "batch", revision, fields, dryRun: true, validation: "audit" })).data
text(trial.layout)
```

快速试排在 `layout.checkedRules` 和 `layout.skippedRules` 列出检查范围。加 `validation:"audit"` 后按默认整稿验稿规则检查对比度、遮挡、引用和布局，`layout.auditScope` 标记检查范围，图层明细仍按 `layoutScope` 返回。`validation:"full"` 增加疑似重叠检查。试换长文案、大金额或多语言内容时，在 `update` 或 `batch` 的 `fields` 中提供实际数据，加 `dryRun:true,validation:"stress"`，完整检查受影响的画板及同板相邻内容。工具不会生成替换文案。保存后用 `design_inspect({mode:"audit",baseRevision:revision,changesOnly:true})` 比较最近版本，查看新增和解决的问题、受影响画板、自动换行和几何变化。`wrapChanges` 同时给出显示行数 `beforeLines/afterLines` 和自动折行次数 `before/after`。手动换行只计入显示行数。用同一版本和 `nextOffset` 继续读取。

`design_inspect({mode:"references",ids:[targetId]})` 查询指向图层、变量、样式或素材路径的直接引用。删除试排列出 `estimatedRemovedCount`、`descendantCount`、`affectedInstanceCount` 和 `externalReferenceCount`。批量操作在 `operations[]` 中按每次删除前的状态给出这些数据，保存后补上实际删除层数 `removedCount`。若删除会破坏跳转或实例，回执返回 `REFERENCED_LAYERS` 和来源。批量操作遇到引用保护或不可编辑的目标时，`operationIndex` 给出从 0 开始的操作序号。可在一次批量编辑中先修改引用再删除。跳转和浮层的 `interaction.targetId` 必须指向顶层画板。旧稿可以在验稿后修复无效跳转和变量别名。

`insertSvg` 使用 SVG 声明的尺寸，省略尺寸时按 viewBox 或路径范围导入。可在同次调用传入父层坐标 `x/y`、`width/height` 和 `strokes`，只传宽或高时等比缩放。图标查询按名称子串匹配，精确同名优先，`exact:true` 只返回同名图标。`fields.icons` 可一次插入最多 64 个带各自位置和样式的 Lucide 图标，共用一次撤销。也可在 `fields.svgs` 中按顺序混排图标和 SVG，同时提供两个数组时先插入 `svgs` 再插入 `icons`。裁边时 `svgPlacement.content` 是内容在原视口中的位置和尺寸，`svgPlacement.viewport` 是原视口在裁边后图层中的位置和尺寸。插入画框、闭合形状和文本时默认无描边，线段和箭头有可见描边。

### 绘制和导入静态图片

当前设计任务允许 `design_asset` 时，`run_code` 提供 `createCanvas(width,height)`。下面用一块像素缓冲区生成纹理。执行后可将返回的路径传给 `design_edit` 的图片层 `fields.assetPath`。完整的插入示例见[内置设计技能](../../skills/design-canvas/SKILL.zh-CN.md)。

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

### 插入和重画 SVG

下面的 `run_code` 示例把海浪和船插入同一画板，海浪在最下方，船在海浪和标题之间。`waves` 和 `boat` 是两个使用相同视口的 SVG 字符串。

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

`svgs` 最多 64 项。任意一项无效时整批取消，错误指出对应下标。

默认 `bounds:"viewport"` 保留 SVG 视口。`bounds:"content"` 按路径边界收紧图层，`x/y` 和 `width/height` 仍指定原始视口。需要视口裁切的 SVG 保留裁切框。图形的 SVG `id` 会成为独立子图层的名称。

1. 从回执的 `ids` 或 `design_inspect` 找到 SVG 根层。有 `svgSource` 时，调用 `design_inspect({mode:"svg",ids:[id]})` 读取上次导入的 `markup`。长源码按 `nextOffset` 续读，固定首次的 `revision`，按顺序拼接各页 `markup`。
2. 修改源码后调用 `design_edit({action:"replaceSvg",ids:[id],revision,fields:{markup}})`。根 ID、父层、顺序、旋转、翻转和原视口保留。收紧边界的图层随新轮廓更新。旧子路径由新路径取代，使用回执的 `inserted` 获取新 ID。可用 `dryRun:true` 先试排。
3. 如果 `modified:true`，源码未包含导入后的路径修改，直接替换会收到 `SVG_MODIFIED`。先检查当前图层。只需局部修改时直接更新对应子层。确认重画可以覆盖这些修改时，才传 `fields.allowModified:true`。锁定的路径和混入非 SVG 内容的分组受保护。

旧稿中没有源码的 SVG 矢量或纯 SVG 路径组可以直接提供新 `markup` 替换。源码按文本保存，画布和导出都使用解析后的矢量。普通查层和 `design_diff` 中的 `svgSource` 只包含源码长度、修改状态和边界模式。

### 更新图层

用 `createVariant` 创建变体时，`fields.name` 指定变体名，也作为默认图层名。可用 `fields.layerName` 单独指定图层名。新变体默认放到现有顶层画板右侧，也可以通过 `fields.x` 和 `fields.y` 定位。用 `convertScript` 转换脚本输出时，可通过 `ids` 一次指定多个已生成内容的脚本层。任一脚本没有可用输出或无法编辑，整批不保存。

`design_edit` 的 `update` 会处理每个显式指定的 ID。`update` 和 `replaceSvg` 在画布确认保存后通过 `updated` 返回前 64 个目标的 ID、名称及实际边界。组缩放先按编辑器规则更新子层，再应用显式子层修改，整批共用一个 revision 和撤销步骤。可用 `design_resources({kind:"styles"})` 查找 token。使用 `bindTokens` 可一次为不同图层绑定不同属性。

### 处理批量命中的实例和锁定层

例如，`where:{name:"kpi.label"}` 命中一个主组件标签和三个实例投影时，试运行会返回 `matchedCount:4`、`editableCount:1`、`projectedCount:3` 和 `lockedCount:0`。对应的 `editableIds`、`projectedIds` 和 `lockedIds` 各自列出最多 64 个 ID，长路径可能使列表缩短。数量覆盖全部目标。投影层优先归到 `projectedIds`，锁定状态包含祖先层的锁定。

要统一修改共享样式，先确认主组件，再用 `ids:[masterId],where:{name:"kpi.label",projected:false}` 限定到可直接修改的源层。只替换某个实例的文字或图片时，对该实例用 `override`。确定要排除锁定层时加 `locked:false`。`design_inspect` 也接受这两个条件，可先核对范围。

### 绑定变量

显式传入操作级 `ids` 时，该列表需要覆盖所有 `bindings[].ids`。`MISSING_OPERATION_IDS` 的 `ids` 列出遗漏目标，`path` 标明出错的绑定，批量命令还带从零开始的 `operationIndex`。`LOCKED_LAYER`、`PROJECTED_LAYER` 和 `OUTSIDE_TASK_SCOPE` 分别表示锁定、实例投影和任务范围限制。

```json
{"action":"bindTokens","revision":"<刚读取的 revision>","fields":{"bindings":[
  {"ids":["label","amount"],"field":"fills.0.color","tokenId":"muted"},
  {"ids":["amount"],"field":"fontSize","tokenId":"bodySize"},
  {"ids":["card"],"field":"layout.gap","tokenId":"spacing"}
]}}
```

绑定项省略 `ids` 时使用命令的目标图层；显式传入命令级 `ids` 时，每项只能取其中的图层。支持图层变量字段、自动布局变量字段、文字样式 `textStyleId`、纯色填充和描边、阴影颜色。引用按画板变量模式解析。目标越界、被锁定或类型不匹配时整批取消。

## 长稿怎样验收

需要检查整板时用 `audit`，需要看某一段的实际外观时给预览传 `rect`。在摆放相邻文字前测量文本，修改后用版本差异复核影响范围。

整板验稿使用 `design_inspect({ids:[boardId],mode:"audit"})`。`audit` 和 `layout` 通过 `checkedRules`、`skippedRules` 列出实际检查范围。`preset:"quick"` 查越界、文字溢出和填充尺寸冲突，`preset:"full"` 加查对比度、遮挡和疑似重叠。两种预设在 `audit` 中还检查引用。自选 `checks` 和 `preset` 互斥。一次检查所有可见图层，返回 `checked`、`issueCount`、按类别计数的 `summary` 及带图层 ID 和路径的 `issues`。超出传输预算时只对问题明细分页。侧边工具条的「检查布局」使用同一报告，点击条目会选中并缩放到图层。报告区分裁切、仅超出父框、裁切待复核及对比度无法判定。问题路径 `path` 从顶层开始，超过八级时省略中间部分。裁切按实际裁切框 `clipperId` 和参与裁切的蒙版聚合。即使裁切框在范围外也会给出来源，`checked`、`affectedCount` 和最多四个样例 ID（`examples`）限于本次查询。越界项的 `overflow` 按边给出超出距离（设计像素）与画布坐标系下的起止点。点击条目时画布显示标尺，同一边有多层越界时取最大距离。独立的内层裁切、文字自身溢出分别计数。`mode:"layout"` 保留逐层明细。

设计聊天中的 `design_inspect` 在 `index`、`layers`、`layout`、`audit` 模式下可组合精确名称、`namePrefix`、直接父层 `parentId` 和画布矩形 `rect:{x,y,width,height}`。匹配条件同时生效，区域按解算后的画布边界相交判断。验稿和布局只检查区域内的匹配层。对比度和遮挡会参考同一画板中的周围内容，单查被遮挡文字或遮挡层都能定位问题。`name` 可传单个名称或最多 256 个精确名称，命中其中任意一个即可。比如 `where:{name:["price","tax","total"]}` 一次选中三种名称。`scope:"document",maxDepth:0` 枚举顶层，深度 1 包含直接子层。显式指定整稿时，空 `ids` 也从所有根层开始。可用 `limit` 控制每页条数，索引最多 256 条，属性最多 64 条，逐层诊断最多 32 层。分页时沿用相同条件和版本，将 `nextOffset` 作为下一页的 `offset`。可用 `minY` 和 `maxY` 匹配上沿坐标，前者含下界，后者不含上界。将同一组条件传给 `design_edit` 的 `where` 即可一次更新或删除匹配层。显式 `ids` 限定分支，缺省时查询绑定范围。跨选区的一次性更新或删除使用明确的分支 ID 和 `retarget:true`；连续切换编辑目标可用 `design_view` 选择分支。

索引、试排与写入摘要中的解算边界最多保留一位小数。源属性、布局与过滤计算保留原精度。`mode:"index"` 下，文本层的 `text` 包含实例覆盖后的文案。超过 160 个 UTF-16 码元时只显示开头并给出 `textLength`，用 `mode:"layers"` 查看完整属性。

文本层、文字样式和测量中的数值 `lineHeight` 均为倍率。`fontSize:20` 时，`lineHeight:{value:28,unit:"px"}` 会按当前字号换算为 `1.4` 保存，之后字号变化时按比例缩放。测量回执给出基础像素行高 `lineHeightPx`。倍率超过 4 时，测量的 `warning`、新建或修改文字排版的 `warnings` 都会提示实际像素行高和单位写法。试运行和提交使用同一规则，保留显式输入的倍率。

`design_measure_text` 每次可测量 1 至 256 条文本。新文案用 `{text,fontSize}`。试换文案可用 `design_measure_text({items:[{layerId,text:"替换文案"}]})`，直接继承文本层的排版和富文本范围。固定和填充宽度采用解算结果，随内容伸缩时沿用 `maxWidth`。可逐项覆盖属性，省略文案则量原文。结果按顺序给出自然尺寸 `natural` 和有限宽时的折行尺寸 `constrained`。

`design_diff({baseRevision})` 比较已保存的图层、层级顺序、共享资源、原型起点和标注。省略基准时比较上一次保存。写命令使用 `includeDiff:true` 可直接取得本次提交的同格式差异。`summary.updated` 按变化字段计数。明细较长时按两个版本号翻页，超长值以带长度的摘要返回。与撤销历史共用运行时生命周期，至多缓存 12 份稿件、每份 32 个先前版本；外部改写、缓存淘汰或重启后，已失效的基准返回 `BASE_REVISION_UNAVAILABLE`。

调用 `design_preview({ids:[boardId],scale:1})` 按原尺寸预览整板，传 `scale:2` 可整板放大。省略 `scale` 时给出小图预览，整图最长边 1024 像素，局部最长边 2048 像素，均不超过 1024² 像素。要单看局部可加 `rect:{x,y,width,height}`，相对画板左上角。超出画板时取交集，完全在画板外时返回错误。局部回执带 `coordinateSpace:"board"` 和实际裁取的边界。

多画板默认沿用画布位置。用 `design_preview({ids:[desktopId,mobileId],layout:"grid"})` 按传入顺序紧排 2 至 32 个可见顶层画框，保留相对尺寸和描边。回执带 `coordinateSpace:"grid"` 和每个画框在拼图内的 `tiles[].bounds`，乘以实际倍率可换算为图片像素。拼图与局部 `rect` 互斥。

显式指定 `scale` 时，整板和局部均按原图层重绘，最长边 8192 像素，总计最多 1600 万像素，PNG 最多 4 MiB。回执的 `requestedScale` 是请求倍率，`scale`、`pixelWidth` 和 `pixelHeight` 给出实际倍率和尺寸。降低倍率时，`limitedBy` 表明触发了边长（`edge`）、像素总数（`pixels`）或编码体积（`bytes`）上限。

任意选区下的 `design_inspect({ids:[],mode:"index"})` 同时返回根图层数量、画板数量和前 64 个画板。较早的稿件可能没有 `lastSaved`。下一次成功保存图层编辑后，该位置随稿件持久化，撤销或重做也会恢复对应的位置。空选区的图层列表用历史图标标记最近保存的画板和区块。

`design_inspect({mode:"layout"})` 默认检查越界、文字裁切或溢出、低对比度，以及被不透明同级矩形或画框完全盖住的文字。越界项包含图层名与从顶层开始的路径。对比度按普通文字 4.5:1、大字 3:1 检查，遇到叠层、圆角、图片或渐变等无法直接算出背景色的情况，会按字形覆盖处的实际像素取样，报告低于对应阈值的最差结果。`audit` 和 `layout` 的 `lowContrast` 项返回实测 `ratio` 和阈值 `minimum`。对单一不透明纯色文字，能确认新颜色满足背景亮度范围时，提供 `suggestedColor`。可直接用问题的 `id` 修改，保留主题变量的绑定。能确认被不透明图层完全遮住的文字跳过对比度检查。聊天和外部 MCP 还可利用画布已生成且输入一致的脚本结果和已加载的静态着色器取样。缺失图片、动态着色器、背景透明或无法可靠取样时列入 `unverifiedContrast`。使用 `checks:["outOfBounds","textOverflow","lowContrast"]` 可只检查指定项目。

在 `checks` 中加入 `possibleOverlap` 后，审稿会对相交的同级图层检查可见内容，包括嵌套画框中的文字。文字按分行和富文本片段的排版范围估算，考虑对齐、换行与裁切。文字间相交或两个控件的完整可见点击区域相交时，标为 `priority:"high"`，在同层 `peers` 中优先列出。跨画框冲突的 `id` 和 `peers` 仍指向相交的同级图层。

传入 `includeExpectedOverlaps:true` 可同时查看 `expectedOverlap`，`relations` 与 `peers` 一一对应。`spacing` 表示图层边界相交，但相交处只有留白。`background` 表示前景落在底板或背景图内，`decoration` 表示嵌套装饰，`illustration` 表示同一个 SVG 分组内的路径，`overlay` 表示图片上叠放的半透明色层。海报画框内已有的文字或控件与新前景相交时仍需检查。遮挡和对比度独立检查。每类相交每层最多列出 4 个对象并给出总数。每页检查 32 层，使用返回的 `revision` 和 `nextOffset` 翻页。

## 命令范围与撤销

| 操作范围 | 设计任务可以调用的功能 |
| --- | --- |
| 图层和布局 | 创建、移动、排序、复制粘贴与替换、对齐分布、编组、自动布局、蒙版、布尔运算、锁定与隐藏 |
| 内容与外观 | 编辑文本和局部样式、填充描边、渐变、图片、阴影、矢量节点、画笔和铅笔、SVG 与图标、网页、脚本与着色器 |
| 组件与资源 | 查询可用资源、创建组件和变体、插入与分离实例、覆写内容。整稿任务还可管理本稿的样式、变量、集合与资源库链接 |
| 预览和交付 | 选择或适应图层、缩放和平移、设置像素网格与吸附、读取画布预览、测试原型热点与返回、复制可编辑图层、导出 PNG、SVG、HTML 或 Tailwind HTML |
| 稿件与资产 | 导入项目资产。可查询已安装的字体。稿件管理、字体安装和移除由用户手动操作 |

`design_export({action:"copy",format:"layers",ids})` 后，同稿 `paste` 和 `replace` 保留实例、内容覆盖、尺寸模式和可复用的变量绑定。复制主组件会得到实例。传 `fields:{detached:true}` 可显式粘贴为普通图层。根层位置与旋转按粘贴目标重新计算。

`design_prototype` 的 `start` 记录 `startBoard`。`restart` 清空历史和浮层并重回起点，编辑选区不影响它。给 `start` 或 `restart` 传 `ids:[boardId]` 可指定新起点。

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

AI 可在当前稿件插入已链接库的组件，对单个实例执行 `detach`，再修改拆出的图层。分离保留根层 ID，保存回执的 `inserted` 提供新子层 ID。仍绑定共享颜色的填充或描边可改绑本稿变量，也可改用局部色值。

画布撤销作用于稿件内容。资产文件、系统剪贴板和已保存的导出文件各自沿用原有操作语义。工具和文档契约位于 `packages/features/design/src/contracts`，命令规划和预览在 `renderer/agent`，运行时在持有文件写锁时校验版本及选区范围。
