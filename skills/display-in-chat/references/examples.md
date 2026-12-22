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
