# 画布编辑命令参考

这些命令用于 Setsuna 内的设计聊天。以下按一次编辑的顺序说明怎样确定目标、提交版本和检查结果。需要连接 Codex、Claude Code 等外部客户端时，使用[外部设计 MCP 的只读接口](design.md#在外部-agent-中读取设计)。

## 组织图层和批量写入

生成整页时，先用 `design_resources({kind:"styles"})` 查主题变量。整稿任务可以用一次 `setStyle` 建立缺少的变量，例如 `fields:{styles:{accent:{kind:"color",name:"主色",color:"#4F7CFF"},surface:{kind:"color",name:"卡片底色",color:"#FFFFFF"}}}`。建层时填充或描边直接引用 `styleId`，例如 `fills:[{color:"#4F7CFF",styleId:"accent"}]`。选区任务可以绑定已有变量。变量面板会列出已建的变量，编辑变量值后引用它的图层会一起更新。

页面区块和卡片各自使用画框。行、列和徽章可使用自动布局，图层名可独立于显示文案，例如 `card.orders.link`。文本给定 `width` 时默认使用固定宽度，省略宽度时随文字伸缩。徽章文字垂直居中可在定高画框上使用 `layout:{direction:"horizontal",align:"center",justify:"center",padding:0,gap:0}`。

`design_edit` 的 `insert` 可以在画框上写 `children`，也可以用 `fields.layers` 一次插入多棵树。传 `dryRun:true` 会校验同一批命令和版本，成功返回 `validated:true, applied:false` 和 `layout`。编辑器在临时稿上复用组件投影、Yoga 布局和文字测量，返回目标层与重排层的实际宽高、画布边界，以及试算后任务范围内的裁切、文本溢出和 `fillInHug` 警告。`layout.layerCount`、`issueCount` 给出完整数量，尺寸和问题明细有长度限制。新层 ID 标记为 `temporary:true`，提交后以正式回执为准。运行时仍在文件锁内校验版本和选区。预检和正式建层共用字段校验。无效批次以 `INVALID_LAYERS` 返回 `applied:false` 和 `issues`，每项含字段路径、错误原因，有图层名时含 `layer`。布局缺少必填字段时给出编辑器默认值 `suggestedValue`。诊断超过传输预算时，`omitted` 给出省略条数。正式提交一批只需一次撤销。结果返回当前 `revision`、根图层 `ids`（最多 64 个）、根数量 `count` 和编辑条数 `changes`。画布确认保存版本后，`inserted` 还会返回最多 256 个新图层的 ID、父 ID、名称和最终边界，`insertedCount` 给出新层总数。用 `design_inspect({mode:"index",name:"card.orders.link"})` 可在任务范围内精确找层，同名图层会分别列出。

在 `run_code` 中依次 `await` 写入，下一次使用上一次的 `result.data.revision`。已保存、画布未确认刷新时返回 `applied:true,refreshed:false`；这时应重新检查稿件。版本冲突的错误包含 `code:"REVISION_CONFLICT",applied:false`。

`insertSvg` 使用 SVG 声明的尺寸，省略尺寸时按 viewBox 或路径范围导入。可在同次调用传入父层坐标 `x/y`、`width/height` 和 `strokes`，只传宽或高时等比缩放。图标查询按名称子串匹配，精确同名优先，`exact:true` 只返回同名图标。`fields.icons` 可一次插入最多 64 个带各自位置和样式的 Lucide 图标，共用一次撤销。Harness 插入画框、闭合形状和文本时默认无描边，线段和箭头有可见描边。

`design_edit` 的 `update` 会处理每个显式指定的 ID。组缩放先按编辑器规则更新子层，再应用显式子层修改，整批共用一个 revision 和撤销步骤。可用 `design_resources({kind:"styles"})` 查找 token。使用 `bindTokens` 可一次为不同图层绑定不同属性。

### 绑定变量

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

整板验稿使用 `design_inspect({ids:[boardId],mode:"audit"})`。一次检查所有可见图层，返回 `checked`、`issueCount`、按类别计数的 `summary` 及带图层 ID 和路径的 `issues`。超出传输预算时只对问题明细分页。侧边工具条的「检查布局」使用同一报告，点击条目会选中并缩放到图层。报告区分裁切、仅超出父框、裁切待复核及对比度无法判定。同一裁切边界的报告提供定位用的 `id`、范围内的 `clipperId`、受影响层数 `affectedCount` 和最多四个样例 ID（`examples`）。独立的内层裁切、文字自身溢出分别计数。`mode:"layout"` 保留逐层明细。

设计聊天中的 `design_inspect` 在 `index`、`layers` 模式下可组合精确名称、`namePrefix`、直接父层 `parentId` 和画布矩形 `rect:{x,y,width,height}`。匹配条件同时生效，区域按解算后的画布边界相交判断。用 `scope:"document",maxDepth:0` 并省略 `ids` 可枚举顶层。分页时沿用相同条件和版本，将 `nextOffset` 作为下一页的 `offset`。可用 `minY` 和 `maxY` 匹配上沿坐标，前者含下界，后者不含上界。将同一组条件传给 `design_edit` 的 `where` 即可一次更新或删除匹配层。显式 `ids` 限定分支，缺省时查询绑定范围。跨选区的一次性更新或删除使用明确的分支 ID 和 `retarget:true`；连续切换编辑目标可用 `design_view` 选择分支。

`design_measure_text` 在当前编辑器中使用画布的测量和换行逻辑，一次可测量 1 至 256 条文本。各项必传 `text`、`fontSize`，可指定字体、字重、字间距、行高和富文本 `runs`。结果按请求顺序返回自然尺寸和指定 `maxWidth` 时的受限尺寸，单位为画布像素。

`design_diff({baseRevision})` 比较已保存的图层、层级顺序、共享资源、原型起点和标注。省略基准时比较上一次保存。写命令使用 `includeDiff:true` 可直接取得本次提交的同格式差异。`summary.updated` 按变化字段计数。明细较长时按两个版本号翻页，超长值以带长度的摘要返回。与撤销历史共用运行时生命周期，至多缓存 12 份稿件、每份 32 个先前版本；外部改写、缓存淘汰或重启后，已失效的基准返回 `BASE_REVISION_UNAVAILABLE`。

查看长画板的局部时，调用 `design_preview({ids:[boardId],rect:{x,y,width,height}})`。矩形相对画板左上角，回执带 `coordinateSpace:"board"` 和实际裁取的边界。区域超出画板时取交集，完全在画板外时返回错误。省略 `rect` 时使用原有的图层选集预览。

任意选区下的 `design_inspect({ids:[],mode:"index"})` 同时返回根图层数量、画板数量和前 64 个画板。较早的稿件可能没有 `lastSaved`。下一次成功保存图层编辑后，该位置随稿件持久化，撤销或重做也会恢复对应的位置。空选区的图层列表用历史图标标记最近保存的画板和区块。

`design_inspect({mode:"layout"})` 默认检查越界、文字裁切或溢出、低对比度，以及被不透明同级矩形或画框完全盖住的文字。越界项包含图层名与选区内的层级路径。对比度按普通文字 4.5:1、大字 3:1 检查，无法确定背景色时列入 `unverifiedContrast`。使用 `checks:["outOfBounds","textOverflow","lowContrast"]` 可只检查指定项目。需要排查模糊的相交时，在 `checks` 中加入 `possibleOverlap`，传入 `includeExpectedOverlaps:true` 可同时查看文字、图标与底板的预期叠层。每类相交每层最多列出 4 个对象并给出总数。每页检查 32 层，使用返回的 `revision` 和 `nextOffset` 翻页。

## 命令范围与撤销

| 操作范围 | 设计任务可以调用的功能 |
| --- | --- |
| 图层和布局 | 创建、移动、排序、复制粘贴与替换、对齐分布、编组、自动布局、蒙版、布尔运算、锁定与隐藏 |
| 内容与外观 | 编辑文本和局部样式、填充描边、渐变、图片、阴影、矢量节点、画笔和铅笔、SVG 与图标、网页、脚本与着色器 |
| 组件与资源 | 查询可用资源、创建组件和变体、插入与分离实例、覆写内容。整稿任务还可管理本稿的样式、变量、集合与资源库链接 |
| 预览和交付 | 选择或适应图层、缩放和平移、设置像素网格与吸附、读取画布预览、测试原型热点与返回、复制可编辑图层、导出 PNG、SVG、HTML 或 Tailwind HTML |
| 稿件与资产 | 导入项目资产。整稿任务可管理导入字体、新建稿件，以及在设计工作区中移动或删除当前稿件。移动、删除和移除字体保留人工确认 |

AI 可在当前稿件插入已链接库的组件，对单个实例执行 `detach`，再修改拆出的图层。分离保留根层 ID，保存回执的 `inserted` 提供新子层 ID。仍绑定共享颜色的填充或描边可改绑本稿变量，也可改用局部色值。

画布撤销作用于稿件内容。资产文件、已安装字体、稿件移动或删除、系统剪贴板和已保存的导出文件各自沿用原有操作语义。工具和文档契约位于 `packages/features/design/src/contracts`，命令规划和预览在 `renderer/agent`，运行时在持有文件写锁时校验版本及选区范围。
