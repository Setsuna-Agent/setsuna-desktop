# Setsuna 对话内可编程界面技术方案

**已接入桌面普通对话。** 本文记录 v1 的设计、示例与验收目标。实际支持的组件、字段和语言限制见[模型协议](../../../skills/display-in-chat/SKILL.md)，运行入口和停用方法见[可编程回答](../../desktop/renderer/chat.md#可编程回答)。

用户问“贷款 100 万，30 年，利率 3.5%，换成 4% 会怎样”，助手在回答里先给出可调参数，再画出余额曲线。用户在曲线生成前调到 4%，曲线首次出现时就应按 4% 计算。

**核心决策**是让模型只学习一种 JSX 格式。客户端从纯展示 JSX 直接构建组件树。需要计算、状态或资源时，程序在隔离的 QuickJS 中执行。两条路径共用组件校验和 React 渲染器，复用宿主 beUI 控件与 ECharts 图表。文件、PR 等业务卡片通过已有工具结果通道交付，业务 Feature 持有操作权限。

| 读者关心的问题 | 从这里读 |
| --- | --- |
| 模型拿到什么，怎样写一个能运行的回答 | [生成协议](#生成协议) · [完整示例](#完整示例) |
| 用户能否边生成边操作，后续内容会不会重置输入 | [流式编译](#流式编译) · [交互与渲染](#交互与渲染) |
| 任意代码可以接触哪些数据，按钮怎样产生真实效果 | [执行隔离](#执行隔离) · [数据与操作](#数据与操作) |
| 重启、复制、删消息和导出时如何处理 | [状态与恢复](#状态与恢复) |
| 改哪些模块，怎样证明可以交付 | [代码归属](#代码归属) · [验收与回滚](#验收与回滚) |

## 总体架构

[OpenAI 的工程文章](https://openai.com/index/how-we-built-intelligent-ui/)介绍了混合回答格式、流式编译、隔离执行和原生渲染。Setsuna 的 macOS 和 Windows 客户端共用 Electron 与 React，模型服务又有多种来源。编译放在本机，两个平台使用同一份随应用发布的引擎、组件和主题。供应商只需按顺序返回文本。

```mermaid
flowchart TB
  subgraph runtime["Setsuna Runtime"]
    Prompt["本轮输出能力与语法"] --> Model["模型适配器"]
    Model --> Store["线程事件写入与投影"]
    Control["读写保存的参数"] --> Store
  end
  subgraph client["可信桌面 Renderer"]
    Stream["现有 SSE 与快照"] --> Doc["助手正文与围栏识别"]
    Doc --> Prose["Markdown"]
    Doc --> Session["每个程序块的会话"]
    Session --> Parse["共享 JSX 解析与语法校验"]
    Parse -->|"纯展示"| Validate["组件树校验"]
    Validate --> React["beUI 控件与 ECharts 图表"]
    React -->|"局部输入"| Session
    React -->|"用户点击"| Chat["填入草稿或发送消息"]
  end
  subgraph worker["按需创建的专用 Web Worker"]
    Compiler["JSX 解析与转换"] --> VM["QuickJS WASM"]
  end
  Store --> Stream
  Parse -->|"需要执行的完整前缀"| Compiler
  Session -->|"状态与控件事件"| VM
  VM -->|"有界 JSON"| Validate
  Session <-->|"显式保存与恢复"| Control
```

- **普通回答**沿用现有 Markdown 快速路径。插件的 [UI Card](../../../packages/features/ui-card/src/renderer/feature.tsx) 继续要求已验证的插件来源。这些入口保持各自的权限边界。
- **可编程回答**在消息内运行。模型可以写公式、循环、数组变换、局部函数、条件渲染、事件处理和绘图逻辑。外部数据已经由工具取回，拖动滑块不会触发模型调用、IPC、网络请求或线程写入。
- **边界**限定到对话区域。安装依赖、自由网页、常驻后台任务和任意 DOM 访问仍属于独立应用或插件。模型没有 Electron、文件、网络、终端、MCP 或供应商客户端对象。

## 生成协议

### 模型怎样获得能力

1. 桌面宿主在[发送、排队和重新生成](../../../packages/contracts/src/threads.ts)时通过可选的 `acceptedResponseFormats` 声明支持的格式。[轮次路由](../../../packages/desktop-runtime/src/server/runtime-turn-routes.ts)和[重新生成路由](../../../packages/desktop-runtime/src/server/runtime-thread-routes.ts)共用输入校验，旧客户端省略时按空集处理。立即指引沿用原轮次的格式。Runtime 在[组装采样上下文](../../../packages/desktop-runtime/src/loop/core/runtime-sampling-context-builder.ts)时取客户端声明、已启用 Feature、当前任务策略和输出契约的交集。无头任务、结构化 JSON 输出、标题生成和工具内部采样不注入。自然语言中的纯文本或源码要求由模型遵循，不能靠关键词猜测权限。
2. 在[提示词组装器](../../../packages/desktop-runtime/src/loop/context/runtime-prompt-context-assembler.ts)里按需附加一段开发者级指令。常驻部分只包含触发条件、最小语法、一个交互示例和安全约束。场景、控件选择和组件用法集中在按需读取的 [display-in-chat](../../../skills/display-in-chat/SKILL.md)。
3. 同一份版本化目录定义控件名、属性类型、取值范围、事件、和子节点。构建时生成中英文参考和示例，校验样例确实能解析和执行。目录中只包含本版实现的接口。
4. 在[创建助手消息](../../../packages/desktop-runtime/src/loop/core/runtime-model-sampler.ts)时由 Runtime 写入可选的通用元数据 `responseFormats: ["setsuna-ui@1"]`，用于授权线程资源、保存状态和宿主操作。助手正文中的顶层 `setsuna-ui` 围栏直接渲染。没有这些元数据的回答仍可展示卡片和运行自包含计算，沙箱拿到的线程资源为空。

建议给模型的核心指令如下，具体签名由目录生成。

> 简单结论直接用文字回答。展示或交互统一在正文生成自包含的 `setsuna-ui v1` 顶层代码块。纯展示只写 JSX 和字面量数据。交互时先写必要状态和第一组可操作的控件，再写依赖这些状态的计算和图表。每个 `view` 调用以分号和换行结束。只使用目录中的组件和显式资源引用。用户要求展示源代码时使用普通 `jsx` 围栏。不要创建网页文件，不要声称按钮里的操作已经执行。

纯展示和交互可以出现在同一条消息中。

````markdown
```setsuna-ui v1 summary
view("summary", <Card><CardHeader title="面粉" /><Text>每份 120 克</Text></Card>);
```

```setsuna-ui v1 quantity
const [n, setN] = state("n", 3);
view("input", <Slider label="份数" min={1} max={12} step={1} value={n} onChange={setN} />);
view("output", <Text>{n * 120 + " 克面粉"}</Text>);
```
````

### 语言约定

助手可见正文中的顶层 Markdown 围栏使用 `setsuna-ui v1 <id>`，也可简写为 `setsuna-ui v1` 或 `setsuna-ui`。省略版本时使用 v1，省略块名时按源码位置区分。显式 `id` 满足 `^[a-z][a-z0-9-]{0,47}$`，同一消息内唯一。版本不支持或 ID 冲突时，该块不可用，正文不显示源码。外层代码、引用、列表、思考、用户输入、工具结果和文档预览里的同名文字都不激活。普通 `jsx`、`js`、`html` 代码块没有执行语义。

| 接口 | 约定 |
| --- | --- |
| `state(key, initial)` | 顶层解构得到 `[value, setValue]`。`key` 是唯一字符串字面量，初值为有限 JSON 字面量。只在首次出现时取初值。setter 接收新值或同步更新函数，只能在局部事件中调用。 |
| `view(key, jsx)` | 顶层调用，按源码顺序追加一个具名区域。首个参数为唯一字面量。每个区域可包含任意层级的受支持组件，所有区域共享本块状态。 |
| `resource("images")` | 只读本轮已登记的图片引用，不触发查询。 |
| `clock(fps)` | 可选的顶层逻辑时钟，返回可见期间累计的秒数。宿主在可见且允许动态效果时以 1 至 30 Hz 发 tick。离屏、导出、减少动态效果时停表。程序不能注册系统定时器。 |
| `<Compose text={value} />` | 把用户可检查的纯文本交给当前对话的草稿流程。不会自动发送，不随程序运行触发。 |
| `<SendMessage label="分析方案" text={question} />` | 由用户点击，在当前对话发送一条纯文本消息。可以用最新表单值计算正文。 |

支持同步 JS 的变量、运算、函数、分支、循环、数组和对象。顶层仅允许声明和 `view` 调用。`state`、`resource`、`clock` 必须在顶层直接声明，禁止重名、动态键及运行中改变状态结构。局部函数可返回 JSX，列表用 `map` 和稳定的 `key`。JSX 标签只取组件目录中的名称。禁止模块导入、异步任务、宿主对象、JSX 属性展开、原始 HTML 和全局样式。编译器提供位置明确的诊断，安全边界由隔离运行时和宿主共同执行。

## 完整示例

### 调整还款参数

下面是模型的一次完整输出。第一条 `view` 结束时四个控件就能工作。后续代码根据同一块里的状态生成还款明细，支持零利率和两种还款方式。示例按固定年利率和月度等间隔试算，展示时四舍五入。

````markdown
```setsuna-ui v1 loan
const [amount, setAmount] = state("amount", 1000000);
const [years, setYears] = state("years", 30);
const [apr, setApr] = state("apr", 3.5);
const [fixed, setFixed] = state("fixed", true);
view("inputs", <Stack>
  <NumberInput label="本金（元）" min={1} max={1e9} value={amount} onChange={setAmount} />
  <Slider label="年限" min={1} max={40} step={1} value={years} onChange={setYears} />
  <Slider label="年利率（%）" min={0} max={15} step={0.05} value={apr} onChange={setApr} />
  <Toggle label="等额本息" checked={fixed} onChange={setFixed} />
</Stack>);
const n = years * 12;
const r = apr / 1200;
const annuity = r === 0 ? amount / n : amount * r / -Math.expm1(-n * Math.log1p(r));
function schedule() {
  let balance = amount;
  return Array.from({ length: n }, (_, i) => {
    const interest = balance * r;
    const principal = i === n - 1 ? balance : fixed ? annuity - interest : amount / n;
    balance -= principal;
    return { month: i + 1, payment: principal + interest, balance };
  });
}
const rows = schedule();
view("result", <Stack>
  <Text>{(fixed ? "月供 " : "等额本金首月 ") + rows[0].payment.toFixed(2) + " 元"}</Text>
  <LineChart data={rows} x="month" y="balance" label="剩余本金（元）" />
</Stack>);
```
````

## 流式编译

### 先确定谁有权发出程序

[模型采样](../../../packages/desktop-runtime/src/loop/core/runtime-model-sampler.ts)已经区分 `content` 和 `reasoning`。[事件发布器](../../../packages/desktop-runtime/src/loop/core/runtime-model-stream-event-publisher.ts)写入 `message.created → message.delta → message.completed`。继续用原文和[现有线程事件](../../core/contracts/threads-and-events.md)恢复源码。无需给每个 token、每帧组件树或每次拖动增加一条事件。

有两个容易漏掉的条件。

- [消息时间线](../../../apps/desktop/renderer/src/features/chat/conversation/chatAssistantTimeline.ts)在流式阶段按不同通道分段。发现 `setsuna-ui` 后，直接使用消息投影中已合并的可见正文解析围栏。思考内容保留原来的展示逻辑，永远不交给编译器。
- [事件投影](../../../packages/contracts/src/thread-events.ts)允许 `message.completed.content` 替换增量正文。终态以持久化的可见正文为准，按完整 Markdown 重新解析。若最终文本与拼接文本不同，必须重新确认围栏和程序身份。只对完全相同的块或严格追加的同一前缀沿用输入。无法证明一致时清空旧绑定，旧帧不获得操作权。

[围栏识别](../../../packages/features/interactive-answer/src/contracts/format.ts)用 Markdown 词法结果和源码偏移定位顶层代码节点，在平滑、转义和自动修复前处理。聊天和导出共用[文档分区](../../../apps/desktop/renderer/src/features/chat/generative-ui/answerMarkdownScopes.ts)，在同一棵 Markdown 文档树中解析引用和脚注。Runtime 复核终态时使用同一套定位规则。

如果工作记录处于折叠状态，首个可操作帧通过[工作记录分段](../../../apps/desktop/renderer/src/features/chat/conversation/ChatMessageItem.tsx)里的独立可见位置呈现，不强制展开整段历史。展开与折叠时同一时刻只保留一个可交互实例。转入正文时移交原会话、焦点和输入缓冲。未知阶段的内容保持真实时间线顺序，不提前标记为最终回答。

### 以完整的 view 语句提交

交互单位是一个完整的 `view`。用户不必等整条消息、整个程序甚至外层围栏结束。一个仍未写完的 JavaScript 表达式不会被补全后执行。

1. 每个块保存源码、已提交的前缀和已检查的行末位置。发现新的 `view` 结束候选时合并 50 ms 内的更新，围栏闭合立即处理。关闭围栏时只要已提交部分不变，Markdown 解析器去掉的分隔符、缩进和换行都不会清除输入。
2. 流式阶段从新到旧最多尝试 16 个以右括号或右括号加分号结束的候选。只有 [Babel Parser](https://babeljs.io/docs/babel-parser) 在严格模式下确认前缀合法且最后一条语句为顶层 `view` 调用时才提交。允许省略分号和在程序末尾添加注释。API 调用位置的校验区分绑定与静态字段名，数据对象可使用 `state` 等同名字段。
3. [共享编译器](../../../packages/features/interactive-answer/src/renderer/jsx/compiler.ts)检查顶层结构、调用位置、键、组件和属性，把 JSX 降为受控的 `__h` 节点。模型不能直接使用这个标识符。[纯展示读取器](../../../packages/features/interactive-answer/src/renderer/jsx/display.ts)只读取常量、有限字面量数据及 JSX 节点，并限制常量复用后的展开尺寸。形似组件的普通对象不能充当节点。帧通过目录校验后直接交给 React，这条路径无需 Worker、QuickJS、动态求值、状态或资源读取。
4. 需要计算、状态、资源或回调时，Worker 独立重验完整前缀，用 [Babel Generator](https://babeljs.io/docs/babel-generator) 生成 JS，在隔离的 QuickJS 上下文中求值。输入为最近一次成功提交的状态和资源。流式纯展示区域之后可以追加计算，已有区域持续可见，直到新的整帧通过两侧校验。
5. 真闭合时必须验证全部源码，禁止忽略最后一个 `view` 后的非法尾部。失败时停止执行、撤销交互和宿主动作，按只读方式保留最近通过校验的内容。没有历史帧时，只有纯展示读取器可以恢复完整的展示前缀，不能把失败的程序交给 Worker 部分执行。加载或渲染失败时可以单独重新加载该块，取消时静默卸载。其他块和正文照常显示。

### 何时允许交互

| 消息状态 | 本地计算和控件 | 宿主动作与保存 |
| --- | --- | --- |
| 收到开头，尚无可执行区域 | 继续解析文字和程序 | 禁止 |
| 流式前缀验证成功 | 可操作已完成区域，待生成部分不影响它 | 禁止，包括资源刷新和写草稿 |
| 围栏闭合，消息或轮次仍未结束 | 可操作通过全量校验的程序 | 禁止 |
| `message.status = complete`、`phase = final_answer`、所属轮次 `completed`，程序终检成功 | 完整交互 | 有本轮格式授权时可申请，执行前还要重新验权 |
| 同轮收到追问等原因使已闭合的回答归为 `commentary` | 保留校验通过的组件和本地交互 | 禁止 |
| 失败、取消或越界 | 停止执行该块，保留其余正文 | 禁止并撤销未提交的请求 |
| 历史回放 | 只恢复合格回答的本地状态和已保存数据 | 不自动执行。新的真实操作必须经过当下的校验 |

## 交互与渲染

### 谁持有状态

每个可见块拥有独立的 [AnswerSession](../../../packages/features/interactive-answer/src/renderer/session/session.ts)，负责源码、输入队列和 Worker 调度。取消、重写和释放 Worker 时推进 `epoch`，迟到的异步结果会被忽略。组件通过 `useSyncExternalStore` 订阅帧更新。

- [临时缓存](../../../packages/features/interactive-answer/src/renderer/session/answerCache.ts)按展示位置、线程、轮次、消息和块隔离。重新挂载时复核源码和保存版本。Worker 重建成功后，源码没有变化就直接复用这一帧。
- [保存和恢复](../../../packages/features/interactive-answer/src/renderer/session/answerPersistence.ts)合并同消息的并发读取。Runtime 从线程中选择目标消息、轮次和按需请求的图片引用，每次初始化只读取一次状态投影。各块独立核对源码摘要，纯展示跳过读取。
- `state` 使用块内的字面量键。动态列表应提供同级唯一且稳定的 `key`。输入法组合期间保留宿主编辑缓冲。

### Worker 与宿主只交换数据

[消息类型](../../../packages/features/interactive-answer/src/renderer/jsx/protocol.ts)只在 Renderer 和 Worker 间传递。请求带源码、状态、资源、时间及可选的输入事件。Worker 返回经过校验的组件树、控件与状态的绑定和已提交源码。原生事件、DOM 和宿主对象不会进入 VM，函数闭包留在当前 QuickJS 上下文。

### 一次交互如何提交

1. 每块最多执行一个请求。连续调整同一输入只保留待发送的最新值，点击按顺序处理。
2. 回调编号只在当前帧有效。排队期间若帧已更新，使用视图标识、祖先节点的列表键、原 JSX 的位置和控件类型查找目标。目标消失或匹配不唯一时放弃该事件。输入控件重新检查绑定和范围，数据选择重新核对数据集。
3. Worker 执行回调并以更新后的状态重新求值。两侧都校验树、状态和资源，再由宿主发布新帧。超时的事件不会自动重放。

### 组件如何落到真实界面

[JSX 适配器](../../../packages/features/interactive-answer/src/renderer/components/Tree.tsx)共用 [renderer-ui](../../../packages/renderer-ui/src/) 的 beUI 控件，同类卡片和选项组复用布局与输入处理。[图表](../../../packages/features/interactive-answer/src/renderer/components/Chart.tsx)按需加载 ECharts，使用 SVG 渲染和宿主主题色。适配器按组件目录传入属性。组件签名和中英文使用示例由 `pnpm generate:answer-catalog` 同步到内置技能。

所有组件都支持 `className` 字符串。两条渲染路径只收集当前帧实际使用的类名，有样式时才加载 [Tailwind CSS 编译器](../../../packages/features/interactive-answer/src/renderer/components/tailwind.ts)。编译器使用 Tailwind v4 默认主题和 [beUI 语义主题](../../../packages/renderer-ui/src/styles/theme.css)，支持任意值、变体及随状态变化的类名。每块的 CSS 通过 `@scope` 应用到本块及它打开的面板。模型不能提供样式表、插件或通过 CSS 请求外部资源。静态导出用同一编译器生成独立的样式。

| 组件族 | 可表达的内容 | 强制约束 |
| --- | --- | --- |
| `Stack / Row / Grid / Card / Tabs / Accordion / Steps / Drawer / Masonry / AspectRatio` | 排列、分组、响应式分栏、切换 | 布局工具类在当前回答内生效。弹窗、抽屉和触发器由共享控件管理。 |
| `Text / Table / Badge / Progress / CardHeader / Callout / MetricIndicatorInline` | 文本、数组、进度、行选择 | 表格可用 `sortable`、`pageSize` 排序和分页，选中时返回原始行号，导出保留全部行。普通文本直接显示。`MarkDownRenderer` 只允许文本排版，禁用 HTML、导航、媒体加载和图表执行。`CodeBlock` 展示转义后的代码。 |
| `Button / Slider / NumberInput / TextInput / Toggle / Select` 等 | 局部事件及受控输入 | 每个事件有具体值类型。宿主校验上下界、步长、有限数、输入长度和选项集合。禁止密码、文件、自动提交和剪贴板接口。 |
| `Breadcrumb / FileTree / Timeline / PreviewRail / AvatarGroup` | 浏览路径、里程碑、预览和成员 | 路径来自选项文字，禁止本地文件访问。头像只使用姓名生成。 |
| `Combobox / DropdownMenu / CommandPalette / ReactionPicker / AdaptiveStepper / Pagination / ColorPicker` | 搜索、选项和数值调整 | 命令执行范围限于程序内的选择回调。取色器只编辑传入的颜色。 |
| `SortableList / TodoList / AvailabilityScheduler` | 优先级、完成情况、每周时间段 | 排序必须保留原有条目，完成项是选项子集。同一天的时段不能重叠。 |
| `Form / FormControl / EditableTable` | 本地提交和单元格编辑 | 表单只调用沙箱回调。可编辑表格限制为 400 个同结构的单元格，每次提交单个行号、列名和同类型值。任何操作均不自动发送消息或保存数据。 |
| `LineChart / AreaChart / BarChart / HorizontalBarChart / RadarChart / Scatter / ScatterChart / PieChart / RadialChart / SegmentedBar` | 数据列、序列、坐标轴和选点 | `categoryKey` 指定分类，数值列可自动推断或通过 `dataKey`、`series` 选择。横向柱图点选保留方向。宿主仅传原始行号，沙箱从本地数据恢复 `onClick` 的行对象和分组信息。宿主生成图表配置，不透传 ECharts option、tooltip HTML、formatter 函数或外部图标。 |
| `Sparkline / HeatCalendar / Funnel / Treemap / Sankey` | 趋势、活跃度、转化、占比和流向 | 日历按天去重，范围最多 366 天。桑基图的连线为正数流量，渲染前校验无环。 |
| `Diagram / Group / Line / Path / Circle / Label` | 几何画图、算法演示、时间变化和点选 | 只接收有限坐标与有界绘图指令，由宿主绘制。禁止任意 SVG、外部引用、滤镜和着色器源码。 |
| `Image / ImageGallery / ImageBlock / ImageText / ImageTextLarge / VisualCardItem / BeforeAfterSlider` | 线程已授权资源的缩略图 | 接受本轮已登记的不透明资源引用。宿主复核线程和资源归属，禁止路径、data URL、任意 HTTP 请求及图片读取回传。 |
| `Compose / SendMessage` | 填入草稿和发送追问 | 宿主处理用户点击，程序无法自行触发发送。 |

## 执行隔离

### 引擎与信任边界

仓库的 [QuickJS 工具 Worker](../../../packages/desktop-runtime/src/adapters/tool-program/quickjs-worker.ts)已经使用 QuickJS WASM，并提供 `tools`、`__call` 和跨调用存储。它适合有授权的工具执行。回答代码需要独立环境，不能连接该 Worker，也不复用 [插件 HTML 页面](../../../apps/desktop/renderer/src/kernel/sandboxed-plugin-ui/sandbox-document.ts)的脚本、网络和存储环境。

- 桌面 Renderer 按需加载固定的本地 Web Worker 入口。Worker 的可信代码负责解析、编译、调度、VM 生命周期和消息限额。使用 `quickjs-emscripten-core` 与配套的[浏览器单文件变体](https://github.com/justjake/quickjs-emscripten/blob/main/doc/@jitl/quickjs-singlefile-browser-release-sync/README.md)，将 WASM 随包分发。Worker URL 不能来自回答。无需远程脚本、在线编译服务或新的本机监听端口。
- 每个活动程序独占 Worker 和 QuickJS runtime。候选上下文与已提交上下文不交换对象引用，只复制有界 JSON。禁止把模型源码交给宿主的 `eval`、`Function`、脚本标签、动态 import 或 Electron 的脚本执行接口。QuickJS 不安装 module loader、网络、文件、标准库 I/O、宿主函数、工具桥或通用消息桥。所有程序内函数都由 VM 内的引导代码实现。
- 引擎仅接收随包引导代码、经过 AST 转换的源码和序列化数据。通过 `vm.newString` 与 `vm.callFunction` 向固定入口传数据，禁止把事件、工具结果和用户值拼进执行字符串。保留宿主调用 `vm.evalCode` 所需的引擎能力，收紧来宾可见的动态求值入口和构造器，关闭不需要的日期、异步任务、代理、共享内存等能力。业务逻辑禁止依赖真实时间和非确定随机数，动画只读逻辑时钟。权限设计假定语法检查可能被绕过，因此不能向 VM 传入其他块的数据、凭据或任何具有宿主权限的对象。
- VM 内把输出编码成限定大小的 JSON 字符串。编码也受执行预算限制。可信 Worker 只读原始字符串或受控错误码，不遍历任意来宾对象，不把异常堆栈、访问器或可执行对象转给页面。Worker 和宿主在解析前限制字节数，解析后限制深度、节点和字段，拒绝危险属性名、非有限值、重复键位、未知组件和未知事件。宿主按明确字段重建 props，禁止任意对象展开到 DOM。
- [主窗口配置](../../../apps/desktop/main/src/index.ts)当前使用 `contextIsolation: true`、`nodeIntegration: false` 和 `sandbox: false`。必须保持 Worker 的 Node 集成关闭。Web Worker 提供调度与强制终止能力，本身不构成独立的操作系统沙箱。此设计依赖 QuickJS、WASM、Chromium 和可信适配器，无法承诺抵抗这些引擎自身的漏洞或进程级 OOM。依赖安全更新、版本锁定、快速停用和资源压力验证是发布条件。[Electron 安全指南](https://www.electronjs.org/docs/latest/tutorial/security) · [Worker 设置](https://www.electronjs.org/docs/latest/tutorial/multithreading)

### 初始预算与失效处理

下表是提议的初值，需要在 macOS 和 Windows 的正式包中测量后校准。使用 [QuickJS 的内存、栈和中断接口](https://github.com/justjake/quickjs-emscripten#runtime)，并由 Worker 外的宿主独立计时。

| 对象 | 建议限额 | 超限行为 |
| --- | --- | --- |
| 一条消息 | 4 个程序，每块 64 KiB UTF-8，最多 16 个区域 | 超出限制的块显示不可用标记，保留其余回答 |
| 解析与输出 | AST 12,000 节点，深度 64，单树 600 节点、深度 24，图表总计 4,000 个点 | 校验前后均设上限，超限拒绝整帧 |
| 数据 | 资源快照合计 128 KiB，状态 32 KiB，单帧 256 KiB，事件值 4 KiB | 拒绝异常数据，不在错误日志包含正文 |
| 单个 runtime | JS 堆 16 MiB，栈 512 KiB，包含候选上下文 | 触发中断或分配失败后释放实例 |
| 执行 | 首次求值 100 ms，输入处理和重算合计 40 ms，动画每帧 12 ms | 超时停止本次执行。外部看门狗对已就绪 Worker 的单任务设 300 ms 上限，逾期直接终止 |
| 调度 | 每窗口最多 3 个活动 Worker，冷加载超时 3 秒，后台不跑动画 | 优先激活聚焦和可见块。其余仅保留已验证树和状态，重新激活后先重建事件表再接收输入 |

QuickJS 的堆限制没有覆盖解析器、WASM 全部线性内存、结构化克隆和图表自身开销。单独测量 Renderer 进程峰值，限制并发、输入和输出，不让一份超大程序占满观察队列。执行失败时撤销回调，显示重试入口，保留其余回答。取消、切换窗口和应用关闭立即解除订阅并清理迟到的 Worker。

## 数据与操作

通用 JSX 可使用本地数据和本轮已登记的图片。业务工具的原生卡片由各自的 Feature 通过 [registerChatToolResult](../../../packages/renderer-contracts/src/chat.ts) 注册，直接消费对应的工具结果。渲染器不向程序提供业务操作入口。

### Agent 与 MCP 的入口

`Compose` 只填入空白输入框，用户可编辑后再发送。`SendMessage` 的 `label` 描述请求，`text` 为最多 4096 个 UTF-8 字节的纯文本。回答完成并校验来源后，宿主渲染带发送图标的按钮，悬停可查看正文。按钮由用户点击触发。沙箱不能取得发送函数、指定接收线程、注入插件或线程等结构化引用，也不能通过 `onClick`、时钟或恢复过程自动发送。

表单输入等待计算时暂停发送，以免提交旧参数。用户点击后沿用当前模型和思考设置，保留草稿、附件、Skill、编辑上下文和目标模式。请求在途时禁用重复提交。只读、消息多选、导出和未完成的回答不提供发送操作。

用户主动提交后走 [useChatTurnActions](../../../apps/desktop/renderer/src/features/chat/hooks/useChatTurnActions.ts) 的 `sendTurn / queueTurnInput` 和原有 `clientId` 对账，忙碌时遵守原队列规则。新的工具调用经过 [Tool Router](../../../packages/desktop-runtime/src/loop/tools/tool-router.ts)、[工具编排](../../../packages/desktop-runtime/src/loop/tools/tool-orchestrator.ts)及对应执行器，使用当前服务启停、允许范围、路径策略和审批规则。模型可以选择获准工具，无法通过按钮绕开这些限制。需要直接操作业务对象时，由所属 Feature 的原生界面处理。

## 状态与恢复

### 持久化选择

| 内容 | 持有者 | 生命周期 |
| --- | --- | --- |
| 模型源码、可见正文、原始工具结果 | 已持久化的线程事件 | 用既有 SQLite、旧历史读取和 SSE 重建，不复制第二份程序 |
| 当前控件值、焦点、输入法、选择、时钟和回调 | Renderer 会话与 Worker | 同一次浏览中的重排和离屏恢复。VM 被回收后只用宿主保留的值和源码重建 |
| 用户主动保存的控件值 | `interactive-answer` Feature 的状态事件 | 按消息和程序版本恢复，保留到显式重置或消息失效 |

保留交互与持久保存有不同的边界。会话表按最近使用情况回收，保留至多 32 份脱离 Worker 的状态，总计最多 1 MiB。焦点所在块不驱逐。完整退出或超过缓存预算后，未保存的交互回到初始值。用户可通过消息现有的按需操作菜单保存或重置某块的状态，模型无权自动开启持久化。

保存采用保守规则。控件直接绑定到顶层 `state` 的 setter 时，编译器可取得稳定的状态键。只允许宿主核对过的有限数字、布尔和固定枚举索引。多选数组、日期、时间和表格编辑内容只留在本地交互状态中。保存值从可信控件最近一次确认的输入里提取，不接受虚拟机提交的任意状态包。带自由文本、来自外部资源的敏感字段以及无法确认来源的派生值不保存。金额也可能敏感，保存前由宿主明确列出本次字段，只有用户主动确认后入库。模型上下文、记忆、普通日志和默认导出均不读取这些值。

### 状态身份和写入规则

`BlockRef = { threadId, turnId, messageId, blockId, digest }`。`digest` 为按 LF 统一行尾后、去除外层围栏但保留其余空白的程序正文的 SHA-256。它只用于判断版本一致，不能证明来源可信。终态由 Runtime 重新计算。流式期间以临时会话键保留输入，不能用每次变化的摘要作为 React key。

新增事件都走 [StoredFeatureEventEnvelope](../../../packages/contracts/src/events.ts)，`featureId` 为 `interactive-answer`，`schemaVersion` 为 1。表中列出业务载荷，线程和轮次字段复用外层信封。

| 事件 | 最小载荷 | 投影语义 |
| --- | --- | --- |
| `interactive-answer.state-saved` | 消息、块、源码摘要、requestId、revision、已批准字段 | 替换该版本的已保存值，不合并其他版本 |
| `interactive-answer.state-reset` | 同一块身份、requestId、revision | 清空当前投影并保留版本，拒绝旧保存迟到覆盖 |

在 [Feature 投影](../../../packages/feature-core/src/runtime/events.ts)中为每类事件定义 codec、迁移和 reducer。查询读取到开始时已落盘的最大序号 `throughSeq`，再通过 [RuntimeEventWriter.appendBatch](../../../packages/desktop-runtime/src/loop/lifecycle/runtime-event-writer.ts) 的原子条件检查 `lastSeq === throughSeq`、消息存续和终态。仅当线程序号已经变化且确定写入未发生时，重新读取来源和投影，并重新核对该块的版本。每个写入至多检查三次。若该块已被其他窗口修改或写入结果不确定，保留本地输入，不自动重提写入。

[保存校验](../../../packages/features/interactive-answer/src/runtime/bindings.ts)根据提交的值和未保存字段的默认值复核数值范围。无法静态确认的限制不允许按无限范围保存。若已存参数使首次求值失败，尝试用默认值渲染一次并保留原版本，用户仍可以主动重置或重新保存。

### 生命周期和导出

- **重开与重连**。复核最终源码和权限，先读快照再生成首个可操作帧。迟到快照只在用户尚未修改且版本相同的情况下应用。SSE 重连按原序号和 `resync` 替换，不能重放一次用户点击。
- **重试、重写和分支**。不同消息、不同线程或不同摘要使用独立状态。分支复制的消息和缺少原轮次的历史消息可以本地计算和导出，不继承原轮次的图片、已保存参数或发送权限。程序文本被修改后取消旧资源及授权，不把用户粘贴的代码升级成模型产物。重新生成时使用新请求的能力声明。停用执行后，纯展示 JSX 仍可阅读。
- **删除与清空**。消费 `messages.deleted`、`messages.truncated` 的实际删除清单和 `thread.context_cleared`，撤销实例、回收资源并使相应投影失效。删除线程时清理其检查点。重置和消息删除只改变可见投影，不能承诺物理擦除追加式历史。外部写入不会因消息消失被重新发起。
- **复制与导出**。Markdown 保留助手原始程序，复制到用户输入时仍为代码。HTML 和 PNG 沿用[静态导出链路](../../../apps/desktop/renderer/src/features/chat/export/conversationExportHtml.ts)，直接读取纯展示树，计算类内容使用初值和已有展示快照，在离屏渲染中带上共享样式并保留 SVG，展开标签页、折叠区、预览栏、轮播、抽屉和弹窗，用静态值替代输入，移除事件、操作和脚本。禁止载入用户保存值、重新取数、外部写入或启动时钟。静态导出跳过无法生成快照的 JSX 组件块，保留其余内容。
- **压缩与诊断**。保留提供给模型的原始消息语义和供应商协议配对，遵循现有上下文预算。派生树和本地输入不添加到后续模型请求。调试仅记版本、阶段、错误码、字节数、节点数与耗时，禁止记录程序内容、输入值、原始异常、完整工具结果。

## 代码归属

新增一个可选的 `packages/features/interactive-answer`，只含 `contracts / renderer / runtime`。宿主提供聊天位置和受控通道，Feature 管理程序运行和可恢复状态。无需新的 Main 或 Preload 子桥。以下为当前接入点。

| 模块 | 需要完成的工作 |
| --- | --- |
| [消息契约](../../../packages/contracts/src/threads.ts)与[线程投影](../../../packages/contracts/src/thread-events.ts) | 增加可选的通用回答格式标记，保持兼容读取。覆盖消息创建、分页、缓存、恢复和编辑使标记失效的路径。私有协议、数据字段和操作名留在 Feature。 |
| [Runtime 上下文](../../../packages/desktop-runtime/src/loop/context/runtime-prompt-context-assembler.ts)与[基础指令](../../../packages/desktop-runtime/src/loop/context/runtime-base-instructions.ts) | 在同一采样步骤确定可用格式和指令，明确声明式展示与可编程交互的选择规则。新增双语协议参考，不向每轮加载全部目录。 |
| [Chat 时间线](../../../apps/desktop/renderer/src/features/chat/conversation/ChatMessageItem.tsx)、[MarkdownRenderer](../../../apps/desktop/renderer/src/features/chat/markdown/MarkdownRenderer.tsx) | 传递可信消息身份、来源和阶段，按偏移映射只挂载一次。保留纯 Markdown 路径及失效回退。 |
| [Renderer 契约](../../../packages/renderer-contracts/src/chat.ts)与[Renderer 装配](../../../apps/desktop/renderer/src/composition/renderer-feature-composition.ts) | 通过一个 `ChatAnswerService` 提供格式、视图和静态导出。缺少服务时，已识别的 JSX 块使用现有的不可用标记。 |
| 新 Feature 的 `contracts` | 定义格式、块定位与摘要规范、状态 DTO、操作 codec、事件定义和版本迁移。纯定位逻辑复用同一 Markdown 词法实现，避免 Runtime 和 Renderer 分别解释围栏。 |
| 新 Feature 的 `renderer` | `session` 持有调度和局部状态，`jsx` 持有解析、纯展示读取和组件目录，`worker` 持有代码生成与 QuickJS，`components` 持有类型适配器，`export` 输出静态树。Worker 协议留在 Renderer 内部。 |
| 新 Feature 的 `runtime` 与 [Runtime 装配](../../../packages/desktop-runtime/src/composition/runtime-feature-composition.ts) | 注册类型化操作、受控的线程读写端口、Feature 投影。只按请求定位持久记录、检查权限并读写保存的参数。Runtime 不执行回答 JS。 |
| [Vite](../../../vite.config.ts)、[根构建配置](../../../package.json)与[功能登记](../../features/adding-a-feature.md) | 把实际使用的 Babel 与 QuickJS 浏览器依赖显式声明在所属包，锁定匹配版本，核对离线资源、许可声明、TypeScript 引用与打包产物。禁止从 Renderer 导入 Node Worker 或依赖传递安装路径。 |

### Runtime 接口

所有操作经现有 Feature transport 进入 Runtime，使用 `defineFeatureOperation` 注册。以下为逻辑名称和参数，`block` 均指前述 `BlockRef`。宿主把动作请求交给对应的业务适配器，禁止模型选择 HTTP 路径。

| 操作 | 输入 | 响应和重试 |
| --- | --- | --- |
| `message.read` | 线程、轮次、消息、是否已完成、是否需要图片 | 只有已协商的终态消息返回按块区分的源码摘要、保存值和版本。流式期可以按需读取本轮在该消息之前生成的图片引用。 |
| `state.save / state.reset` | block、expectedRevision、requestId，保存时附批准值 | 返回新 revision。重复 ID 先核对摘要，冲突重新读取，不覆盖。 |

保存发生冲突时保留本地输入，当前版本重新读取后再由用户决定是否保存。

### 实现依赖

先冻结格式、宿主控件目录和测试样本。编译器、VM、消息接入可按这些契约分别实现。将状态、交互和导出接到同一组端到端样本后整体验收。任何开发分支都不能以临时放开宿主脚本执行、网络或工具权限来演示效果。

## 验收与回滚

### 早期原型核对

原型用本地 Babel 7.29.8 将文中的 JSX 样例转换成函数调用，在仓库已安装的 QuickJS WASM 0.32.0 **Node 单文件变体**中，用最小内存实现模拟 `state / view / resource` 和回调。没有编辑应用代码、连接模型服务或启动 Electron。

| 输入 | 观察到的输出 |
| --- | --- |
| 房贷程序只生成首个区域，调用利率回调改到 4%，再用该状态运行完整程序 | 月供 4,774.15 元，360 个余额点，末期余额为 0 |
| 默认 3.5%、零利率、切换等额本金 | 月供分别为 4,490.45 元、2,777.78 元，等额本金首月为 5,694.44 元 |
| 在上述 QuickJS 版本将 `intrinsics.Eval` 设为 false，再从宿主调用 `vm.evalCode` | 收到 `eval is not supported`。生产实现须在选定浏览器变体上核实引导方式，不能以这个开关代替能力隔离。 |

这些结果验证了语法、分段求值和状态传递的可行性。浏览器 Worker 的隔离、真实 UI 交互、跨进程权限、输出成功率和性能仍需要下面的工程验收。

### 必须跑通的行为

| 场景 | 可观察的通过条件 |
| --- | --- |
| 从真实模型流到正文 | 同一问题独立覆盖支持工具和仅输出文本的模型。模型可按需生成 JS 交互，普通提问只输出文字，源码解释不会误激活。 |
| 流式交错 | 在输入区完成后暂停来源，操作控件，再放行图表、思考分段、脚注和终态。首帧图表与最新输入一致。工作记录转正文、重新排序、SSE 重连均不丢输入、不重复挂载。 |
| 错误与取消 | 故意截断 JSX、制造无效尾部、重复 ID、取消或切换会话。其他消息继续可用，旧回调、草稿和动作无法影响新线程。 |
| 沙箱和越权 | 用受控数据验证异常递归、内存耗尽、超大树、恶意资源引用和同形工具结果。作业可终止，宿主无越权请求、数据外传或审批绕过。 |
| 状态恢复 | 显式保存后重启恢复相同版本。跨窗口并发保存有冲突结果。删除、截断、编辑、分支、清空和迟到响应不能复活状态。输入值不进入模型请求或导出。 |
| Agent 与 MCP | 草稿不会自动发出或覆盖原输入。用户发送后进入正常队列。切换服务启用状态或工具范围后以最新策略为准。 |
| 打包和启动 | macOS、Windows 正式包离线打开已有计算器。Worker 缺失、加载失败或永久挂起时，普通聊天、runtime ready、`desktop.whenReady()`、首帧和 splash 揭示均不受阻。 |

行为验证按[仓库测试规范](../../development/writing-tests.md)选择能覆盖实际后果的入口。覆盖真实解析器、Worker 调度、事件恢复和业务副作用，避免样式或组件排列断言。实现后先执行[定向检查](../../development/testing.md#定向测试)，再按影响面执行 `pnpm typecheck`、`pnpm test`、`pnpm lint`。实际引入 Worker 和 WASM 后才需要正式打包验证。

### 性能、模型质量与停用

- **启动**。Feature 初始化只注册轻量工厂和协议。消息块按需加载 JSX 编译器，实时展示图表时才加载 ECharts，首次需要计算或动作时才创建 QuickJS Worker 并读取状态。比较新旧版本的[启动时序](../../architecture/runtime-flows.md#应用启动)与首屏依赖图。分别阻塞、失败和同时挂起多个外围任务，确认核心阶段没有新增等待。
- **交互**。建议在两平台固定样本上分别统计冷加载、首次有效前缀到可操作帧、稳态输入到下一帧的 p50/p95、卡顿、峰值内存和回收。用本页 360 点样本作为基准，提出预热后首个区域 p95 不高于 150 ms、输入响应 p95 不高于 50 ms 的初始目标。单独报告模型生成耗时和冷加载成本，避免把本机测量当作所有设备的保证。
- **生成质量**。准备明确需要交互、由模型判断、只需文字、仅展示代码和不支持场景的固定问题集。分别记录每个供应商的触发率、误触发率、首份程序可执行率、操作后结果正确率、额外输入输出 token 和首个可用区域耗时。以可核对的任务结果判定，语法通过不能代替业务正确。真实模型评测使用合成数据并单独计费。
- **发布**。设置 `SETSUNA_DISABLE_INTERACTIVE_ANSWERS=1` 停用脚本执行和新格式协商，保留普通正文、纯展示 JSX 和原始围栏。

[设计索引](../README.md) · [聊天现有实现](../../desktop/renderer/chat.md) · [功能装配](../../architecture/feature-composition.md)
