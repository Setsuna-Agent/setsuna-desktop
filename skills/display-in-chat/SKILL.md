---
name: "对话可视化"
description: "本轮支持 JSX 时，用原生卡片展示天气、行程、订单、项目进度等概况，用表格做对比、图表看趋势。支持步骤、本地搜索、参数试算、模拟和向 Agent 发送追问。"
---

# 对话可视化

优先遵守用户指定的输出格式。简单结论用文字，确有展示或交互价值时用 JSX。先用可用工具取得实际数据，保留依据和单位。只在本轮开发者指令明确允许 `setsuna-ui v1` 时使用下方顶层围栏，解释放在围栏外。讲解源代码时用普通 `jsx` 围栏。通过 `read_skill` 读取时读完全部分块。

## 什么时候用卡片

用户指定卡片时直接用 Card。用户要求“对话可视化”时，按任务选用原生 JSX 组件。未指定格式时，如果用户需要一眼看清同一对象的几项关联信息，主动用一张 Card 汇总。

| 用户想看什么 | 如何展示 |
| --- | --- |
| “杭州今天天气怎么样？” | 天气卡片，突出当前气温和天气，补充高低温、降水概率等已知信息。 |
| “明天的航班安排”“快递到哪了” | 按航班或包裹汇总状态及关键细节，如起降时间和航站楼、最新物流和预计送达。 |
| “推荐几家适合聚餐的餐厅” | 每个候选有独立推荐理由和关键信息时，可用 Grid 并排展示少量卡片。 |
| “现在几度？”“今天要带伞吗？” | 直接给出数字或结论，必要时补一句依据。 |
| “比较三地的气温和降雨”“看今天逐小时气温走势” | 同字段横向比较用 Table，时间趋势用 LineChart。单独一张表或图可直接展示。 |

一张卡片围绕一个主题。用 CardHeader 点明对象，先给关键结果，再放有助于判断的细节。省略缺失字段，避免嵌套卡片、逐项套卡或在正文复述整张卡片。

## 什么时候加交互

- 概况卡片默认直接展示。需要在同一主题下查看趋势和明细时可用 Tabs。只有用户需要改变条件时才加输入控件。
- 选择班次、出发时刻、类别等离散项用 Select，显示实际选项。二元开关用 Toggle，搜索或自由填写用 TextInput。
- 精确输入金额、利率、数量用 NumberInput。仅在用户指定或连续拖动能直观看到变化时用 Slider，例如观察旋转角度。不要把选项序号、时间点或日期映射成滑块。
- 标签写清字段和单位。控件已显示当前值，避免在标签里重复数值或另加“拖动滑块”等操作说明。

## 写法

- 每条回答最多四块，每块最多 64 KiB。块 ID 匹配 `[a-z][a-z0-9-]{0,47}`，同一回答内唯一。只在最终回答正文输出，勿缩进或嵌入引用、列表和其他代码块。
- 每个顶层 `view("region", JSX);` 占一个独立区域，以分号和换行结束。最多 16 个区域。状态和区域键用 1 到 64 个英文字母、数字、下划线或短横线，同类键唯一。
- **纯展示**直接写 JSX。可以用 `const` 定义字面量数据，直接传给属性。标签切换、折叠和图表提示由组件处理，无需编写状态、事件和函数。
- **计算和交互**可写同步 const、let 和函数声明。先声明 `const [n,setN] = state("n", 1);` 和首个可操作的 view，再写依赖它的计算和图表。初值限有限 JSON 字面量。仅在事件内调用 setter，可用 `setN(v => v + 1)`。可定义一次顶层 `const t = clock(20);` 取得可见秒数，频率 1 到 30 Hz。
- 只使用文末目录中的 JSX 标签和命名属性。禁用 HTML、原始 CSS、style 属性、导入、属性展开、异步、DOM、网络、系统时间、随机数、动态执行和敏感输入。每帧最多 600 个节点、4000 个数据点。用 map 生成子节点时补充稳定的 `key`。

## 组件约定

- Stack、Row、Grid、Card 放子节点，gap 为 0 到 32，Grid 最多六列。CardHeader 需要 title。Text、Badge、Callout 的子内容用纯文本。Badge 和 Callout 的 variant 可取 neutral、info、success、warning、danger。Steps 只包含带 title 的 StepsItem，Accordion 只包含带 title 的 AccordionItem。
- Table 和图表使用对象数组。折线、面积、柱状和雷达图用 categoryKey 指定分类列，自动绘制其余数值列。可用 dataKey 指定单列，或用 series 指定一到八个数值列。PieChart、RadialChart、SegmentedBar 需要 categoryKey 和 dataKey。分类列和数值列也可以分别用 x 和 y 指定。Progress 需要 value，max 默认为 100。
- 排名用 BarChart 的 orientation="horizontal"，堆叠柱图用 variant="stacked"。LineChart、AreaChart 可选 linear、natural、step，PieChart 可选 pie 或 donut。按需设置 legend、height（48 到 800）和 customPalette（十六进制颜色数组）。只传组件属性，禁止传图表配置或 HTML。
- 点选用 onClick={(row, index) => ...} 或 onSelect={index => ...}，二选一，行号从零开始并对应原始数据。Scatter 的 x、y 列都用数字。分组用 ScatterChart，data 传多组 {name, data: [{x,y}]}，可用 xAxisDataKey、yAxisDataKey 指定列。它的 onClick 接收 (点, 组名, 组号, 组内序号)，onSelect 按组依次累计点的序号。
- Tabs 和 Select 的 options 为字符串数组，value 用选项或从零开始的索引。Tabs 每个选项一个子节点，可省略 value 和 onChange 让用户本地切换。输入控件提供 label、value 和 onChange，Toggle 使用 checked。Slider 需要 min 和 max，初值从 min 起按 step 取值，step 默认为 1。NumberInput 的 step 控制微调幅度，初值和手填值只需在范围内。Button 使用 onClick。
- Diagram 内可放 Group、Line、Circle、Path 和 Label。颜色用六位十六进制。已登记的本轮图片通过顶层 `const images = resource("images");` 读取，Image 的 target 取 `images[i].ref`。
- 需要用户一键把选择交给当前 Agent 继续处理时，用 `<SendMessage label="分析方案" text={question} />`。label 准确描述请求，text 是要发送的完整纯文本，可由当前表单值生成，最多 4096 个 UTF-8 字节。勿传 onClick、子节点、隐藏指令、敏感信息或结构化引用。仅点击时发送，忙碌时排队。需要编辑后再发送时用 `<Compose text={question} />`。

- 高级卡片用同名 Block 包住 Item。Snippet 横排短信息，Overview 突出指标，Context 放背景说明，Composite 可组合 CardHeader、CardContent 和 CardFooter，Visual 带本轮图片。单张图用已登记的 target，ImageGallery 用同一轮内去重后的 targets 数组。
- EntityList 和 ListBlock 放 ListItem。TagBlock 放 Badge。Buttons 放 Button、IconButton、Compose 或 SendMessage。图标用内置名称，如 check、info、warning、calendar、clock、map-pin、star、heart、refresh、reset、plus、minus。Carousel 的每个子节点占一页，Modal 的 title 必填，label 为打开按钮文字。
- MarkDownRenderer、CodeBlock、BoldText、Caption 和 TextCallout 接收纯文本子节点。MarkDownRenderer 支持文本排版，忽略 HTML、图片和链接跳转。Tooltip 和 Popover 用 label 触发，内容为纯文本。
- RadioGroup、SegmentedControl、WheelPicker 和 OptionCards 与 Select 用法一致，OptionCards 的 descriptions 与选项一一对应。Chips、CheckBoxGroup、SwitchGroup 和 MultiSelect 使用不重复的选项文字数组作为 value，未选时为 []。Checkbox 用 checked。StarRating 的 value 为 0 到 max 的整数，max 默认为 5，最多 10，省略 onChange 时只读。
- 选择一段日期用 DateRangePicker。value 和 onChange 使用 {from, to}，两端都是 YYYY-MM-DD，按先后排列，包含起止日。选完第二个日期才更新，清空后为 null。
- DatePicker 使用 YYYY-MM-DD，TimeInput 使用 HH:mm，都可用空字符串。TextArea 接收多行文本。FormControl 组合标签和控件，Label 在 Diagram 外只放文字。Form 的 label 是提交按钮文字，onSubmit 只做本地计算，禁止嵌套表单。EditableTable 最多 400 个可编辑单元格，各行字段相同，值为字符串、数字或布尔值，onChange 收到 {row,column,value}，行号从零开始。两者均不会自动发送或写入数据。

- 所有标签都接受 Tailwind CSS v4 的 `className` 字符串，可用响应式、深色模式、任意值和随状态变化的表达式。优先选用 bg-card、text-foreground、text-muted-foreground 等主题色。样式只在当前块内生效，不通过 CSS 加载外部资源。
- Table 支持 sortable 和 pageSize，onSelect 仍返回原始行号。Pagination 用从 1 开始的 value 和总页数 totalPages。AdaptiveStepper 与 Slider 的范围约定相同。ColorPicker 返回 #RRGGBB 或 #RRGGBBAA。
- Combobox、DropdownMenu 和 CommandPalette 沿用 Select 的 options 和 value。FileTree 的选项为用 / 分隔的相对文件路径，不访问磁盘。Breadcrumb、FileTree、Timeline、PreviewRail 支持像 Tabs 一样在本地切换。Timeline 的 dates 按选项传入 YYYY-MM-DD 日期，PreviewRail 每项放一个子节点。可选的 descriptions 与选项一一对应。
- TodoList 用不重复的 options，value 为已完成项文字数组。SortableList 的 value 为不重复的有序文字数组，回调返回新顺序。ReactionPicker 用不重复的短选项，如表情，value 为所选文字或 null。AvailabilityScheduler 用 {day,start,end} 数组，周一至周日为 1 到 7，起止时间用本地 HH:mm，每天最多七段，不能重叠。
- AvatarGroup 的 options 为姓名数组。Drawer 与 Modal 一样使用 title 和可选的 label。AspectRatio 的 ratio 是宽除以高的数值。Masonry 用 columns 和 gap。BeforeAfterSlider 的 targets 需要两个不同的本轮已登记图片引用。
- Sparkline、Funnel、Treemap、HeatCalendar 使用 categoryKey 和 dataKey。HeatCalendar 的日期列用不重复的 YYYY-MM-DD，含首尾最多 366 天。Sankey 用无环正数流量，默认列为 source、target、value，用 sourceKey、targetKey、dataKey 改名。点选连线返回对应行。

## 用法示例

每个围栏都是独立示例。只选符合任务的部分，替换示例数据和资源引用。

<!-- Generated JSX reference: pnpm generate:answer-catalog -->

### 天气概况卡片

```setsuna-ui v1 weather
view("weather", <Card>
  <CardHeader title="杭州 · 今天" subtitle="14:00 更新" />
  <MetricIndicatorInline value="18°C" subtext="多云" />
  <Text>今日 13–21°C · 降水概率 20%</Text>
</Card>);
```

### 在同一张卡片里切换趋势和明细

```setsuna-ui v1 traffic
const rows = [{"月份":"01","访问量":120},{"月份":"02","访问量":180},{"月份":"03","访问量":240}];
view("report", <Card>
  <CardHeader title="每月访问量" />
  <Tabs options={["趋势", "明细"]}>
    <LineChart data={rows} categoryKey="月份" dataKey="访问量" />
    <Table data={rows} />
  </Tabs>
</Card>);
```

### 按出发时刻查询到达时间

```setsuna-ui v1 departures
const [slot, setSlot] = state("slot", 0);
view("departure", <Select label="出发时间" options={["08:10","08:40","09:10"]} value={slot} onChange={setSlot} />);
const arrivals = ["08:45","09:20","09:50"];
view("arrival", <Text>{"预计到达 " + arrivals[slot]}</Text>);
```

### 精确输入贷款参数并发起追问

```setsuna-ui v1 mortgage
const [amount, setAmount] = state("amount", 1000000);
const [years, setYears] = state("years", 30);
const [apr, setApr] = state("apr", 3.5);
const [method, setMethod] = state("method", 0);
view("inputs", <Stack>
  <NumberInput label="本金（元）" min={1} max={1e9} value={amount} onChange={setAmount} />
  <NumberInput label="期限（年）" min={1} max={40} step={1} value={years} onChange={setYears} />
  <NumberInput label="年利率（%）" min={0} max={15} step={0.01} value={apr} onChange={setApr} />
  <Select label="还款方式" options={["等额本息","等额本金"]} value={method} onChange={setMethod} />
</Stack>);
const n = Math.round(years * 12);
const fixed = method === 0;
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
view("followUp", <SendMessage label="请 Agent 分析还款方案"
  text={`请分析这笔贷款的还款方案。本金 ${amount} 元，年利率 ${apr}%，期限 ${n} 个月，还款方式为${fixed ? "等额本息" : "等额本金"}。`} />);
```

### 筛选行李清单

```setsuna-ui v1 packing
const [unpacked, setUnpacked] = state("unpacked", false);
const [query, setQuery] = state("query", "");
const items = [{name: "身份证", packed: true}, {name: "充电器", packed: false}];
const matches = items.filter(item => (!unpacked || !item.packed) && item.name.toLowerCase().includes(query.trim().toLowerCase()));
view("packing", <Stack>
  <TextInput label="搜索物品" value={query} onChange={setQuery} />
  <Toggle label="只看未打包" checked={unpacked} onChange={setUnpacked} />
  {matches.map(item => <Text key={item.name}>{item.name}</Text>)}
</Stack>);
```

### 关键指标与进度

```setsuna-ui v1 batch
view("batch", <Stack>
  <Row><Text>批量导入</Text><Badge variant="info">进行中</Badge></Row>
  <Grid columns={2}>
    <MetricIndicatorInline value="4" subtext="并行任务" />
    <MetricIndicatorWithStrikethrough value="12 s" previousValue="18 s" subtext="单批耗时" />
  </Grid>
  <Progress label="已导入 75 / 100 个文件" value={75} max={100} />
</Stack>);
```

### 有序步骤与可选详情

```setsuna-ui v1 import-guide
view("guide", <Stack>
  <Steps>
    <StepsItem title="准备 CSV">第一行填写列名。</StepsItem>
    <StepsItem title="核对预览">确认分隔符和列顺序。</StepsItem>
  </Steps>
  <Separator />
  <Accordion>
    <AccordionItem title="编号开头的零消失了？">
      <Callout variant="warning" title="编号列请用文本格式">数字格式会去掉前导零。</Callout>
    </AccordionItem>
  </Accordion>
</Stack>);
```

### 并列比较多组数据

```setsuna-ui v1 columns
const rows = [{"周":"W1","新增":18,"解决":11},{"周":"W2","新增":14,"解决":19}];
view("issues", <BarChart data={rows} categoryKey="周" variant="grouped" legend />);
```

### 长标签的排名

```setsuna-ui v1 ranking
const rows = [{"任务":"依赖安装","秒":86},{"任务":"编译打包","秒":54},{"任务":"测试","秒":30}];
view("rank", <HorizontalBarChart label="耗时（秒）" data={rows} categoryKey="任务" dataKey="秒" />);
```

### 总量随时间变化

```setsuna-ui v1 volume
const rows = [{"月":"01","GB":8},{"月":"02","GB":13},{"月":"03","GB":17}];
view("volume", <AreaChart variant="natural" label="存储用量（GB）" data={rows} categoryKey="月" dataKey="GB" />);
```

### 同一量表的多维比较

```setsuna-ui v1 profiles
const rows = [{"指标":"续航","A":8,"B":6},{"指标":"性能","A":6,"B":9},{"指标":"便携","A":9,"B":7}];
view("profiles", <RadarChart label="评分（满分 10）" data={rows} variant="area" categoryKey="指标" series={["A","B"]} />);
```

### 少量类别的占比

```setsuna-ui v1 shares
const rows = [{"来源":"搜索","访问":52},{"来源":"直接","访问":33},{"来源":"推荐","访问":15}];
view("shares", <PieChart variant="donut" label="访问来源" data={rows} categoryKey="来源" dataKey="访问" />);
```

### 用同心圆弧比较数量

```setsuna-ui v1 rings
const rows = [{"组":"A","完成":23},{"组":"B","完成":18},{"组":"C","完成":12}];
view("groups", <RadialChart label="各组完成数" data={rows} categoryKey="组" dataKey="完成" />);
```

### 两个数值变量的关系

```setsuna-ui v1 correlation
const rows = [{"并发":2,"耗时":95},{"并发":4,"耗时":55},{"并发":6,"耗时":43},{"并发":8,"耗时":48}];
view("samples", <Scatter label="并发数与耗时（秒）" data={rows} x="并发" y="耗时" />);
```

### 比较两组测量值

```setsuna-ui v1 datasets
const samples = [
  {name:"优化前",data:[{x:2,y:95},{x:4,y:55},{x:6,y:43}]},
  {name:"优化后",data:[{x:2,y:70},{x:4,y:42},{x:6,y:35}]}
];
view("compare", <ScatterChart data={samples} legend />);
```

### 紧凑展示构成

```setsuna-ui v1 storage
const rows = [{"类型":"文档","GB":5},{"类型":"图片","GB":12},{"类型":"视频","GB":25}];
view("storage", <SegmentedBar label="存储构成（GB）" data={rows} categoryKey="类型" dataKey="GB" />);
```

### 连续转动半径观察端点轨迹

```setsuna-ui v1 rotation
const [angle, setAngle] = state("angle", 45);
view("controls", <Row>
  <Slider label="旋转角度（°）" min={0} max={180} value={angle} onChange={setAngle} />
  <Button label="复位" onClick={() => setAngle(45)} />
</Row>);
const a = angle * Math.PI / 180;
const x = 160 + 90 * Math.cos(a);
const y = 110 - 90 * Math.sin(a);
view("rotation", <Diagram width={320} height={132} label="半圆上的端点">
  <Path d="M70 110 A90 90 0 0 1 250 110" />
  <Line x1={70} y1={110} x2={250} y2={110} />
  <Label x={256} y={115}>0°</Label>
  <Group>
    <Line x1={160} y1={110} x2={x} y2={y} />
    <Circle x={x} y={y} r={4} />
  </Group>
</Diagram>);
```

### 引用本轮已有图片并准备可编辑的追问

```setsuna-ui v1 image-draft
const images = resource("images");
view("draft", <Stack>
  <Image target={images[0].ref} />
  <Compose text="保留这张图的构图，把背景换成浅灰色。" />
</Stack>);
```

### 摘要和指标卡

```setsuna-ui v1 service
view("status", <SnippetCardBlock>
  <SnippetCardItem title="网关"><Badge variant="success">正常</Badge></SnippetCardItem>
  <SnippetCardItem title="检索"><Badge variant="warning">延迟升高</Badge></SnippetCardItem>
</SnippetCardBlock>);
view("metrics", <OverviewCardBlock>
  <OverviewCardItem title="请求量"><MetricIndicatorInline value={1820} /></OverviewCardItem>
  <OverviewCardItem title="平均耗时"><MetricIndicatorInline value="38 ms" /></OverviewCardItem>
</OverviewCardBlock>);
```

### 比较方案并展开依据

```setsuna-ui v1 plans
view("plans", <ContextCardBlock>
  <ContextCardItem title="按月"><KeyValue label="月费" value="45 元" /></ContextCardItem>
  <ContextCardItem title="按年"><KeyValue label="折合月费" value="36 元" /></ContextCardItem>
</ContextCardBlock>);
view("terms", <CompositeCardBlock columns={1}>
  <CompositeCardItem>
    <CardHeader title="年度方案" />
    <CardContent><BoldText>一年节省 108 元</BoldText><Caption>按连续使用十二个月计算</Caption></CardContent>
    <CardFooter>
      <TagBlock><Badge>年付</Badge><Badge variant="success">八折</Badge></TagBlock>
      <Modal title="计费明细"><MarkDownRenderer>{"月付 **540 元**，年付 **432 元**。"}</MarkDownRenderer></Modal>
    </CardFooter>
  </CompositeCardItem>
</CompositeCardBlock>);
```

### 项目成员和任务

```setsuna-ui v1 team
view("owners", <Stack>
  <InlineHeader title="发布分工" />
  <EntityList>
    <ListItem><Avatar label="林" /><IconText icon="code" title="林" subtitle="构建" /></ListItem>
    <ListItem icon="shield" title="陈" subtitle="验收" />
  </EntityList>
  <ListBlock ordered><ListItem>冻结版本</ListItem><ListItem>核对校验值</ListItem></ListBlock>
  <Row><Icon name="clock" /><Tooltip label="窗口">周三 14 点至 16 点</Tooltip></Row>
  <Popover label="回滚条件">错误率连续五分钟超过 1%</Popover>
</Stack>);
```

### 对照配置片段

```setsuna-ui v1 config
view("configs", <Carousel label="环境">
  <CodeBlock label="本地">{"PORT=3000"}</CodeBlock>
  <CodeBlock label="预览">{"PORT=8080"}</CodeBlock>
</Carousel>);
```

### 本轮已有图片的几种排法

```setsuna-ui v1 gallery
const images = resource("images");
const ref = images[0].ref;
view("tiles", <ImageGallery targets={images.map(image=>image.ref)} />);
view("photo", <ImageBlock target={ref} label="全景" />);
view("detail", <ImageText target={ref} title="原图" subtitle="横向构图" />);
view("cover", <ImageTextLarge target={ref} title="封面" />);
view("picks", <VisualCardBlock columns={1}>
  <VisualCardItem target={ref} title="候选封面"><Caption>主体居中</Caption></VisualCardItem>
</VisualCardBlock>);
```

### 本地预约草稿

```setsuna-ui v1 booking
const [day,setDay] = state("day","2026-05-01");
const [time,setTime] = state("time","10:00");
const [note,setNote] = state("note","");
const [preview,setPreview] = state("preview","");
view("booking", <Form label="预览" onSubmit={()=>setPreview(day+" "+time+" "+note)}>
  <FormControl><Label>到访时间</Label><Row>
    <DatePicker label="日期" value={day} onChange={setDay} />
    <TimeInput label="时间" value={time} onChange={setTime} />
  </Row></FormControl>
  <TextArea label="备注" value={note} onChange={setNote} />
</Form>);
view("summary", <Text>{preview}</Text>);
```

### 按日期范围筛选

```setsuna-ui v1 date-range
const [range,setRange] = state("range",{from:"2026-12-16",to:"2026-12-22"});
const rows = [{day:"2026-12-15",count:8},{day:"2026-12-16",count:12},{day:"2026-12-22",count:9}];
view("filter", <DateRangePicker label="日期范围" value={range} onChange={setRange} />);
const items = rows.filter(row => !range || (row.day >= range.from && row.day <= range.to));
view("total", <KeyValue label="订单数" value={items.reduce((n,row)=>n+row.count,0)} />);
```

### 选择路线与筛选条件

```setsuna-ui v1 route
const [route,setRoute] = state("route",0);
const [mode,setMode] = state("mode","公交");
const [via,setVia] = state("via",[]);
const [extras,setExtras] = state("extras",["无障碍"]);
view("route", <Stack>
  <OptionCards label="路线" options={["沿江","直达"]} descriptions={["45 分钟","30 分钟"]} value={route} onChange={setRoute} />
  <RadioGroup label="交通" options={["公交","骑行"]} value={mode} onChange={setMode} />
  <Chips label="途经" options={["公园","美术馆"]} value={via} onChange={setVia} />
  <CheckBoxGroup label="要求" options={["无障碍","少换乘"]} value={extras} onChange={setExtras} />
  <Buttons>
    <Button onClick={()=>setRoute(1-route)}>切换路线</Button>
    <IconButton label="清空途经点" icon="reset" onClick={()=>setVia([])} />
  </Buttons>
</Stack>);
```

### 本地筛选与评价

```setsuna-ui v1 filter
const [order,setOrder] = state("order",0);
const [city,setCity] = state("city",["杭州"]);
const [hour,setHour] = state("hour","10:00");
const [notify,setNotify] = state("notify",[]);
const [outdoor,setOutdoor] = state("outdoor",false);
const [rating,setRating] = state("rating",4);
view("filters", <Stack>
  <SegmentedControl label="排序" options={["距离","评分"]} value={order} onChange={setOrder} />
  <MultiSelect label="城市" options={["杭州","宁波","苏州"]} value={city} onChange={setCity} />
  <WheelPicker label="场次" options={["09:00","10:00","11:00"]} value={hour} onChange={setHour} />
  <SwitchGroup label="设施" options={["停车","充电"]} value={notify} onChange={setNotify} />
  <Checkbox label="户外" checked={outdoor} onChange={setOutdoor} />
  <StarRating label="最低评分" value={rating} onChange={setRating} />
</Stack>);
```

### 编辑用量后重算

```setsuna-ui v1 quantities
const [rows,setRows] = state("rows",[{item:"小件",qty:2},{item:"大件",qty:1}]);
function edit({row,column,value}) {
  setRows(rows.map((item,i)=>i===row ? {...item,[column]:value} : item));
}
view("items", <EditableTable data={rows} onChange={edit} />);
view("total", <TextCallout title="件数">{rows[0].qty+rows[1].qty}</TextCallout>);
```

### 筛选场地和设置人数

```setsuna-ui v1 venue
const [room,setRoom] = state("room",0);
const [count,setCount] = state("count",4);
const [color,setColor] = state("color","#1683E9");
const [mode,setMode] = state("mode",0);
view("booking", <Card className="gap-4">
  <Stack className="grid grid-cols-1 gap-3 md:grid-cols-[2fr_1fr]">
    <Combobox label="场地" options={["露台","大厅","包间"]} value={room} onChange={setRoom} />
    <DropdownMenu label="时段" options={["午间","晚间"]} value={mode} onChange={setMode} />
  </Stack>
  <Row>
    <AdaptiveStepper label="人数" min={1} max={12} value={count} onChange={setCount} />
    <ColorPicker label="桌牌颜色" value={color} onChange={setColor} />
  </Row>
  <Text className={count>8 ? "font-medium text-amber-600 dark:text-amber-300" : "text-muted-foreground"}>{count>8 ? "需要拼桌" : "单桌"}</Text>
</Card>);
```

### 团队任务和可约时间

```setsuna-ui v1 team
const [done,setDone] = state("done",[]);
const [order,setOrder] = state("order",["原型","开发","验收"]);
const [hours,setHours] = state("hours",[{day:1,start:"09:00",end:"12:00"}]);
const [reaction,setReaction] = state("reaction",null);
view("team", <Stack>
  <AvatarGroup options={["Lin","Alex","Jules"]} />
  <SortableList label="优先级" value={order} onChange={setOrder} />
  <TodoList label="完成情况" options={order} value={done} onChange={setDone} />
  <Drawer title="可约时间"><AvailabilityScheduler label="每周" value={hours} onChange={setHours} /></Drawer>
  <ReactionPicker label="反馈" options={["👍","❤️","🎉"]} value={reaction} onChange={setReaction} />
</Stack>);
```

### 浏览项目文件和里程碑

```setsuna-ui v1 project-files
const [file,setFile] = state("file",0);
const paths = ["src/index.ts","src/theme.css","README.md"];
view("project", <Stack>
  <Breadcrumb options={["工作区","示例项目"]} />
  <CommandPalette label="查找文件" options={paths} value={file} onChange={setFile} />
  <FileTree options={paths} value={file} onChange={setFile} />
  <Text>{paths[file]}</Text>
  <Timeline options={["设计","测试","发布"]} dates={["2026-06-01","2026-06-15","2026-06-20"]} />
</Stack>);
```

### 分栏预览和图片对比

```setsuna-ui v1 compare-images
const images = resource("images");
view("comparison", <BeforeAfterSlider targets={[images[0].ref,images[1].ref]} />);
view("sections", <PreviewRail options={["原图","候选"]}>
  <AspectRatio ratio={1.5}><Image target={images[0].ref} /></AspectRatio>
  <Masonry columns={2}>{images.map(item=><ImageBlock key={item.ref} target={item.ref} />)}</Masonry>
</PreviewRail>);
```

### 分页浏览和表内排序

```setsuna-ui v1 pages
const [page,setPage] = state("page",1);
const rows = [{date:"2026-06-01",n:8},{date:"2026-06-02",n:12},{date:"2026-06-03",n:10}];
view("daily", <Stack>
  <Text>{rows[page-1].date+" · "+rows[page-1].n}</Text>
  <Pagination value={page} totalPages={3} onChange={setPage} />
  <Table data={rows} sortable pageSize={2} />
</Stack>);
```

### 迷你趋势和日历热力图

```setsuna-ui v1 activity
const rows = [{date:"2026-06-01",n:8},{date:"2026-06-02",n:12},{date:"2026-06-30",n:10}];
view("trend", <Sparkline data={rows} categoryKey="date" dataKey="n" />);
view("days", <HeatCalendar data={rows} categoryKey="date" dataKey="n" />);
```

### 转化、构成和流向

```setsuna-ui v1 flows
view("steps", <Funnel data={[{stage:"访问",n:82},{stage:"注册",n:34},{stage:"购买",n:12}]} categoryKey="stage" dataKey="n" />);
view("sources", <Treemap data={[{channel:"搜索",n:50},{channel:"推荐",n:32}]} categoryKey="channel" dataKey="n" />);
view("flow", <Sankey data={[{source:"搜索",target:"访问",value:50},{source:"推荐",target:"访问",value:32},{source:"访问",target:"注册",value:34}]} />);
```

## 组件目录

所有组件还支持 `className`（Tailwind CSS）和 `key`。

| JSX 组件 | 允许的属性 |
| --- | --- |
| Combobox | label, value, options, onChange |
| DropdownMenu | label, value, options, onChange |
| CommandPalette | label, value, options, onChange |
| ReactionPicker | label, value, options, onChange |
| Breadcrumb | label, value, options, onChange |
| FileTree | label, value, options, onChange |
| Timeline | label, value, options, onChange, dates, descriptions |
| PreviewRail | label, value, options, onChange, descriptions |
| ColorPicker | label, value, onChange |
| AdaptiveStepper | label, value, min, max, step, onChange |
| Pagination | label, value, totalPages, onChange |
| SortableList | label, value, onChange |
| TodoList | label, value, options, onChange |
| AvailabilityScheduler | label, value, onChange |
| AvatarGroup | label, options |
| BeforeAfterSlider | label, targets |
| AspectRatio | ratio |
| Drawer | label, title |
| Masonry | gap, columns |
| Stack | gap |
| Row | gap |
| Grid | gap, columns |
| Card | gap |
| CardHeader | title, subtitle |
| CardContent | gap |
| CardFooter | — |
| SnippetCardBlock | gap, columns |
| SnippetCardItem | title, subtitle |
| OverviewCardBlock | gap, columns |
| OverviewCardItem | title, subtitle |
| ContextCardBlock | gap, columns |
| ContextCardItem | title, subtitle |
| CompositeCardBlock | gap, columns |
| CompositeCardItem | gap |
| VisualCardBlock | gap, columns |
| VisualCardItem | target, label, title, subtitle |
| InlineHeader | title, subtitle |
| BoldText | — |
| Caption | — |
| KeyValue | label, value |
| ListBlock | ordered |
| EntityList | — |
| ListItem | title, subtitle, icon |
| Avatar | label |
| Tooltip | label |
| Popover | label |
| CodeBlock | label |
| MarkDownRenderer | — |
| Callout | title, variant |
| TextCallout | title, variant |
| Separator | — |
| Icon | name, label |
| IconText | title, subtitle, icon |
| TagBlock | — |
| Buttons | — |
| IconButton | label, icon, onClick |
| Carousel | label |
| Modal | label, title |
| Form | label, onSubmit |
| FormControl | label |
| EditableTable | data, onChange |
| Steps | — |
| StepsItem | title |
| Accordion | — |
| AccordionItem | title |
| MetricIndicatorInline | value, subtext |
| MetricIndicatorWithStrikethrough | value, subtext, previousValue |
| Tabs | label, value, options, onChange |
| Text | — |
| Badge | variant |
| Table | data, onSelect, sortable, pageSize |
| Progress | value, max, label |
| Button | label, onClick |
| Slider | label, value, min, max, step, onChange |
| NumberInput | label, value, min, max, step, onChange |
| TextInput | label, value, onChange |
| TextArea | label, value, onChange |
| DatePicker | label, value, onChange |
| DateRangePicker | label, value, onChange |
| TimeInput | label, value, onChange |
| Toggle | label, checked, onChange |
| Checkbox | label, checked, onChange |
| Select | label, value, options, onChange |
| RadioGroup | label, value, options, onChange |
| SegmentedControl | label, value, options, onChange |
| WheelPicker | label, value, options, onChange |
| MultiSelect | label, value, options, onChange |
| CheckBoxGroup | label, value, options, onChange |
| SwitchGroup | label, value, options, onChange |
| Chips | label, value, options, onChange |
| OptionCards | label, value, options, onChange, descriptions |
| StarRating | label, value, max, onChange |
| Sparkline | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y, variant, showDots |
| HeatCalendar | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y |
| Funnel | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y |
| Treemap | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y |
| Sankey | label, height, legend, customPalette, onSelect, onClick, data, sourceKey, targetKey, dataKey |
| BarChart | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y, series, grid, showYAxis, condensed, variant, orientation |
| HorizontalBarChart | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y, series, grid, showYAxis, condensed, variant |
| LineChart | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y, series, grid, showYAxis, condensed, variant, showDots |
| AreaChart | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y, series, grid, showYAxis, condensed, variant, showDots, stacked |
| RadarChart | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y, series, variant, gridShape |
| PieChart | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y, variant |
| RadialChart | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y, variant, grid |
| SegmentedBar | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y |
| Scatter | label, height, legend, customPalette, onSelect, onClick, data, categoryKey, dataKey, x, y, grid, showYAxis, condensed |
| ScatterChart | label, height, legend, customPalette, onSelect, onClick, grid, showYAxis, condensed, data, xAxisDataKey, yAxisDataKey |
| Diagram | width, height, label |
| Group | — |
| Line | x1, y1, x2, y2, color, fill, onClick |
| Path | d, color, fill, onClick |
| Circle | x, y, r, color, fill, onClick |
| Label | x, y, color, fill, onClick |
| Image | target, label |
| ImageBlock | target, label |
| ImageGallery | targets |
| ImageText | target, label, title, subtitle |
| ImageTextLarge | target, label, title, subtitle |
| Compose | text |
| SendMessage | label, text |
