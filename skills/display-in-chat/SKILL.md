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
- 只使用文末目录中的 JSX 标签和命名属性。禁用 HTML、样式、导入、属性展开、异步、DOM、网络、系统时间、随机数、动态执行和敏感输入。每帧最多 600 个节点、4000 个数据点。用 map 生成子节点时补充稳定的 `key`。

## 组件约定

- Stack、Row、Grid、Card 放子节点，gap 为 0 到 32，Grid 最多六列。CardHeader 需要 title。Text、Badge、Callout 的子内容用纯文本。Badge 和 Callout 的 variant 可取 neutral、info、success、warning、danger。Steps 只包含带 title 的 StepsItem，Accordion 只包含带 title 的 AccordionItem。
- Table 和图表的 data 为普通对象数组。x、y 是列名，y 对应有限数字，Scatter 的 x 用数字。折线、柱状、面积和雷达图可用 series 指定一到八个数值列，此时省略 y。onSelect 接收原始数据中从零开始的行号。需要点选柱子时用 BarChart，横向排名展示用 HorizontalBarChart。横向柱图传入 onSelect 后会转为纵向。Progress 需要 value，max 默认为 100。
- Tabs 和 Select 的 options 为字符串数组，value 用选项或从零开始的索引。Tabs 每个选项一个子节点，可省略 value 和 onChange 让用户本地切换。输入控件提供 label、value 和 onChange，Toggle 使用 checked。Slider 需要 min 和 max，初值从 min 起按 step 取值，step 默认为 1。NumberInput 的 step 控制微调幅度，初值和手填值只需在范围内。Button 使用 onClick。
- Diagram 内可放 Group、Line、Circle、Path 和 Label。颜色用六位十六进制。已登记的本轮图片通过顶层 `const images = resource("images");` 读取，Image 的 target 取 `images[i].ref`。
- 需要用户一键把选择交给当前 Agent 继续处理时，用 `<SendMessage label="分析方案" text={question} />`。label 准确描述请求，text 是要发送的完整纯文本，可由当前表单值生成，最多 4096 个 UTF-8 字节。勿传 onClick、子节点、隐藏指令、敏感信息或结构化引用。仅点击时发送，忙碌时排队。需要编辑后再发送时用 `<Compose text={question} />`。

## 用法示例

每个围栏都是独立示例。只选符合任务的部分，替换示例数据和资源引用。

<!-- Generated JSX reference: pnpm generate:openui-catalog -->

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
    <LineChart data={rows} x="月份" y="访问量" />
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
view("issues", <BarChart data={rows} x="周" series={["新增","解决"]} />);
```

### 长标签的排名

```setsuna-ui v1 ranking
const rows = [{"任务":"依赖安装","秒":86},{"任务":"编译打包","秒":54},{"任务":"测试","秒":30}];
view("rank", <HorizontalBarChart label="耗时（秒）" data={rows} x="任务" y="秒" />);
```

### 总量随时间变化

```setsuna-ui v1 volume
const rows = [{"月":"01","GB":8},{"月":"02","GB":13},{"月":"03","GB":17}];
view("volume", <AreaChart label="存储用量（GB）" data={rows} x="月" y="GB" />);
```

### 同一量表的多维比较

```setsuna-ui v1 profiles
const rows = [{"指标":"续航","A":8,"B":6},{"指标":"性能","A":6,"B":9},{"指标":"便携","A":9,"B":7}];
view("profiles", <RadarChart label="评分（满分 10）" data={rows} x="指标" series={["A","B"]} />);
```

### 少量类别的占比

```setsuna-ui v1 shares
const rows = [{"来源":"搜索","访问":52},{"来源":"直接","访问":33},{"来源":"推荐","访问":15}];
view("shares", <PieChart label="访问来源" data={rows} x="来源" y="访问" />);
```

### 用同心圆弧比较数量

```setsuna-ui v1 rings
const rows = [{"组":"A","完成":23},{"组":"B","完成":18},{"组":"C","完成":12}];
view("groups", <RadialChart label="各组完成数" data={rows} x="组" y="完成" />);
```

### 两个数值变量的关系

```setsuna-ui v1 correlation
const rows = [{"并发":2,"耗时":95},{"并发":4,"耗时":55},{"并发":6,"耗时":43},{"并发":8,"耗时":48}];
view("samples", <Scatter label="并发数与耗时（秒）" data={rows} x="并发" y="耗时" />);
```

### 紧凑展示构成

```setsuna-ui v1 storage
const rows = [{"类型":"文档","GB":5},{"类型":"图片","GB":12},{"类型":"视频","GB":25}];
view("storage", <SegmentedBar label="存储构成（GB）" data={rows} x="类型" y="GB" />);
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

## 组件目录

| JSX 组件 | 允许的属性 |
| --- | --- |
| Stack | gap |
| Row | gap |
| Card | gap |
| Grid | gap, columns |
| CardHeader | title, subtitle |
| Callout | title, variant |
| Separator | — |
| Steps | — |
| StepsItem | title |
| Accordion | — |
| AccordionItem | title |
| MetricIndicatorInline | value, subtext |
| MetricIndicatorWithStrikethrough | value, subtext, previousValue |
| Tabs | label, value, options, onChange |
| Text | — |
| Badge | variant |
| Table | data, onSelect |
| Progress | value, max, label |
| Button | label, onClick |
| Slider | label, value, min, max, step, onChange |
| NumberInput | label, value, min, max, step, onChange |
| TextInput | label, value, onChange |
| Toggle | label, checked, onChange |
| Select | label, value, options, onChange |
| BarChart | label, data, x, y, onSelect, series |
| HorizontalBarChart | label, data, x, y, onSelect, series |
| LineChart | label, data, x, y, onSelect, series |
| AreaChart | label, data, x, y, onSelect, series |
| RadarChart | label, data, x, y, onSelect, series |
| PieChart | label, data, x, y, onSelect |
| RadialChart | label, data, x, y, onSelect |
| Scatter | label, data, x, y, onSelect |
| SegmentedBar | label, data, x, y |
| Diagram | width, height, label |
| Group | — |
| Line | x1, y1, x2, y2, color, fill, onClick |
| Path | d, color, fill, onClick |
| Circle | x, y, r, color, fill, onClick |
| Label | x, y, color, fill, onClick |
| Image | target, label |
| Compose | text |
| SendMessage | label, text |
