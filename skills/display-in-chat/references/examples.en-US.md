### Weather overview card

```setsuna-ui v1 weather
view("weather", <Card>
  <CardHeader title="Hangzhou · Today" subtitle="Updated at 14:00" />
  <MetricIndicatorInline value="18°C" subtext="Cloudy" />
  <Text>Today 13–21°C · 20% chance of rain</Text>
</Card>);
```

### Switch between trends and details in one card

```setsuna-ui v1 traffic
const rows = [{"Month":"01","Visits":120},{"Month":"02","Visits":180},{"Month":"03","Visits":240}];
view("report", <Card>
  <CardHeader title="Monthly visits" />
  <Tabs options={["Trend", "Details"]}>
    <LineChart data={rows} categoryKey="Month" dataKey="Visits" />
    <Table data={rows} />
  </Tabs>
</Card>);
```

### Look up arrivals by departure time

```setsuna-ui v1 departures
const [slot, setSlot] = state("slot", 0);
view("departure", <Select label="Departure time" options={["08:10","08:40","09:10"]} value={slot} onChange={setSlot} />);
const arrivals = ["08:45","09:20","09:50"];
view("arrival", <Text>{"Estimated arrival " + arrivals[slot]}</Text>);
```

### Enter exact loan terms and send a follow-up

```setsuna-ui v1 mortgage
const [amount, setAmount] = state("amount", 1000000);
const [years, setYears] = state("years", 30);
const [apr, setApr] = state("apr", 3.5);
const [method, setMethod] = state("method", 0);
view("inputs", <Stack>
  <NumberInput label="Principal" min={1} max={1e9} value={amount} onChange={setAmount} />
  <NumberInput label="Years" min={1} max={40} step={1} value={years} onChange={setYears} />
  <NumberInput label="Annual interest (%)" min={0} max={15} step={0.01} value={apr} onChange={setApr} />
  <Select label="Repayment method" options={["Fixed payment","Fixed principal"]} value={method} onChange={setMethod} />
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
  <Text>{(fixed ? "Monthly payment " : "First payment ") + rows[0].payment.toFixed(2)}</Text>
  <LineChart data={rows} x="month" y="balance" label="Remaining balance" />
</Stack>);
view("followUp", <SendMessage label="Ask the agent to analyze this loan"
  text={`Analyze this loan of ${amount} at ${apr}% annually over ${n} months with ${fixed ? "fixed payments" : "fixed principal repayments"}.`} />);
```

### Filter a packing list

```setsuna-ui v1 packing
const [unpacked, setUnpacked] = state("unpacked", false);
const [query, setQuery] = state("query", "");
const items = [{name: "Passport", packed: true}, {name: "Charger", packed: false}];
const matches = items.filter(item => (!unpacked || !item.packed) && item.name.toLowerCase().includes(query.trim().toLowerCase()));
view("packing", <Stack>
  <TextInput label="Search items" value={query} onChange={setQuery} />
  <Toggle label="Unpacked only" checked={unpacked} onChange={setUnpacked} />
  {matches.map(item => <Text key={item.name}>{item.name}</Text>)}
</Stack>);
```

### Key metrics and progress

```setsuna-ui v1 batch
view("batch", <Stack>
  <Row><Text>Batch import</Text><Badge variant="info">In progress</Badge></Row>
  <Grid columns={2}>
    <MetricIndicatorInline value="4" subtext="parallel jobs" />
    <MetricIndicatorWithStrikethrough value="12 s" previousValue="18 s" subtext="time per batch" />
  </Grid>
  <Progress label="75 of 100 files imported" value={75} max={100} />
</Stack>);
```

### Ordered steps and optional details

```setsuna-ui v1 import-guide
view("guide", <Stack>
  <Steps>
    <StepsItem title="Prepare the CSV">Put column names in the first row.</StepsItem>
    <StepsItem title="Review the preview">Check the delimiter and column order.</StepsItem>
  </Steps>
  <Separator />
  <Accordion>
    <AccordionItem title="Missing leading zeros in IDs?">
      <Callout variant="warning" title="Format IDs as text">Numeric formatting removes leading zeros.</Callout>
    </AccordionItem>
  </Accordion>
</Stack>);
```

### Compare multiple series side by side

```setsuna-ui v1 columns
const rows = [{"Week":"W1","Opened":18,"Closed":11},{"Week":"W2","Opened":14,"Closed":19}];
view("issues", <BarChart data={rows} categoryKey="Week" variant="grouped" legend />);
```

### Rank categories with long names

```setsuna-ui v1 ranking
const rows = [{"Task":"Install dependencies","Seconds":86},{"Task":"Compile and package","Seconds":54},{"Task":"Run tests","Seconds":30}];
view("rank", <HorizontalBarChart label="Duration (s)" data={rows} categoryKey="Task" dataKey="Seconds" />);
```

### Show a total over time

```setsuna-ui v1 volume
const rows = [{"Month":"01","GB":8},{"Month":"02","GB":13},{"Month":"03","GB":17}];
view("volume", <AreaChart variant="natural" label="Storage used (GB)" data={rows} categoryKey="Month" dataKey="GB" />);
```

### Compare profiles on the same scale

```setsuna-ui v1 profiles
const rows = [{"Attribute":"Battery life","A":8,"B":6},{"Attribute":"Performance","A":6,"B":9},{"Attribute":"Portability","A":9,"B":7}];
view("profiles", <RadarChart label="Ratings out of 10" data={rows} variant="area" categoryKey="Attribute" series={["A","B"]} />);
```

### Show shares across a few categories

```setsuna-ui v1 shares
const rows = [{"Source":"Search","Visits":52},{"Source":"Direct","Visits":33},{"Source":"Referral","Visits":15}];
view("shares", <PieChart variant="donut" label="Traffic sources" data={rows} categoryKey="Source" dataKey="Visits" />);
```

### Compare counts with concentric arcs

```setsuna-ui v1 rings
const rows = [{"Team":"A","Completed":23},{"Team":"B","Completed":18},{"Team":"C","Completed":12}];
view("groups", <RadialChart label="Completions by team" data={rows} categoryKey="Team" dataKey="Completed" />);
```

### Explore two numeric variables

```setsuna-ui v1 correlation
const rows = [{"Concurrency":2,"Duration":95},{"Concurrency":4,"Duration":55},{"Concurrency":6,"Duration":43},{"Concurrency":8,"Duration":48}];
view("samples", <Scatter label="Concurrency and duration (s)" data={rows} x="Concurrency" y="Duration" />);
```

### Compare two sets of measurements

```setsuna-ui v1 datasets
const samples = [
  {name:"Before",data:[{x:2,y:95},{x:4,y:55},{x:6,y:43}]},
  {name:"After",data:[{x:2,y:70},{x:4,y:42},{x:6,y:35}]}
];
view("compare", <ScatterChart data={samples} legend />);
```

### Show a compact breakdown

```setsuna-ui v1 storage
const rows = [{"Type":"Docs","GB":5},{"Type":"Photos","GB":12},{"Type":"Video","GB":25}];
view("storage", <SegmentedBar label="Storage breakdown (GB)" data={rows} categoryKey="Type" dataKey="GB" />);
```

### Rotate a radius to trace its endpoint

```setsuna-ui v1 rotation
const [angle, setAngle] = state("angle", 45);
view("controls", <Row>
  <Slider label="Angle (°)" min={0} max={180} value={angle} onChange={setAngle} />
  <Button label="Reset" onClick={() => setAngle(45)} />
</Row>);
const a = angle * Math.PI / 180;
const x = 160 + 90 * Math.cos(a);
const y = 110 - 90 * Math.sin(a);
view("rotation", <Diagram width={320} height={132} label="Endpoint on a semicircle">
  <Path d="M70 110 A90 90 0 0 1 250 110" />
  <Line x1={70} y1={110} x2={250} y2={110} />
  <Label x={256} y={115}>0°</Label>
  <Group>
    <Line x1={160} y1={110} x2={x} y2={y} />
    <Circle x={x} y={y} r={4} />
  </Group>
</Diagram>);
```

### Use an existing image from this turn and prepare an editable follow-up

```setsuna-ui v1 image-draft
const images = resource("images");
view("draft", <Stack>
  <Image target={images[0].ref} />
  <Compose text="Keep the composition of this image and give it a light grey background." />
</Stack>);
```

### Status and metric cards

```setsuna-ui v1 service
view("status", <SnippetCardBlock>
  <SnippetCardItem title="Gateway"><Badge variant="success">Healthy</Badge></SnippetCardItem>
  <SnippetCardItem title="Search"><Badge variant="warning">High latency</Badge></SnippetCardItem>
</SnippetCardBlock>);
view("metrics", <OverviewCardBlock>
  <OverviewCardItem title="Requests"><MetricIndicatorInline value={1820} /></OverviewCardItem>
  <OverviewCardItem title="Mean latency"><MetricIndicatorInline value="38 ms" /></OverviewCardItem>
</OverviewCardBlock>);
```

### Compare plans and expand the details

```setsuna-ui v1 plans
view("plans", <ContextCardBlock>
  <ContextCardItem title="Monthly"><KeyValue label="Per month" value="$45" /></ContextCardItem>
  <ContextCardItem title="Annual"><KeyValue label="Per month" value="$36" /></ContextCardItem>
</ContextCardBlock>);
view("terms", <CompositeCardBlock columns={1}>
  <CompositeCardItem>
    <CardHeader title="Annual plan" />
    <CardContent><BoldText>Save $108 a year</BoldText><Caption>Based on twelve months of use</Caption></CardContent>
    <CardFooter>
      <TagBlock><Badge>Annual</Badge><Badge variant="success">20% off</Badge></TagBlock>
      <Modal title="Billing details"><MarkDownRenderer>{"Monthly billing costs **$540** a year. Annual billing costs **$432**."}</MarkDownRenderer></Modal>
    </CardFooter>
  </CompositeCardItem>
</CompositeCardBlock>);
```

### People and tasks

```setsuna-ui v1 team
view("owners", <Stack>
  <InlineHeader title="Release owners" />
  <EntityList>
    <ListItem><Avatar label="Lin" /><IconText icon="code" title="Lin" subtitle="Build" /></ListItem>
    <ListItem icon="shield" title="Chen" subtitle="Acceptance" />
  </EntityList>
  <ListBlock ordered><ListItem>Freeze the release</ListItem><ListItem>Verify checksums</ListItem></ListBlock>
  <Row><Icon name="clock" /><Tooltip label="Window">Wednesday from 2 to 4 pm</Tooltip></Row>
  <Popover label="Rollback condition">Error rate above 1% for five minutes</Popover>
</Stack>);
```

### Compare configuration snippets

```setsuna-ui v1 config
view("configs", <Carousel label="Environment">
  <CodeBlock label="Local">{"PORT=3000"}</CodeBlock>
  <CodeBlock label="Preview">{"PORT=8080"}</CodeBlock>
</Carousel>);
```

### Alternative layouts for a registered image

```setsuna-ui v1 gallery
const images = resource("images");
const ref = images[0].ref;
view("tiles", <ImageGallery targets={images.map(image=>image.ref)} />);
view("photo", <ImageBlock target={ref} label="Panorama" />);
view("detail", <ImageText target={ref} title="Original" subtitle="Landscape" />);
view("cover", <ImageTextLarge target={ref} title="Cover" />);
view("picks", <VisualCardBlock columns={1}>
  <VisualCardItem target={ref} title="Cover candidate"><Caption>Centered subject</Caption></VisualCardItem>
</VisualCardBlock>);
```

### Local booking draft

```setsuna-ui v1 booking
const [day,setDay] = state("day","2026-05-01");
const [time,setTime] = state("time","10:00");
const [note,setNote] = state("note","");
const [preview,setPreview] = state("preview","");
view("booking", <Form label="Preview" onSubmit={()=>setPreview(day+" "+time+" "+note)}>
  <FormControl><Label>Visit</Label><Row>
    <DatePicker label="Date" value={day} onChange={setDay} />
    <TimeInput label="Time" value={time} onChange={setTime} />
  </Row></FormControl>
  <TextArea label="Notes" value={note} onChange={setNote} />
</Form>);
view("summary", <Text>{preview}</Text>);
```

### Filter by date range

```setsuna-ui v1 date-range
const [range,setRange] = state("range",{from:"2026-12-16",to:"2026-12-22"});
const rows = [{day:"2026-12-15",count:8},{day:"2026-12-16",count:12},{day:"2026-12-22",count:9}];
view("filter", <DateRangePicker label="Date range" value={range} onChange={setRange} />);
const items = rows.filter(row => !range || (row.day >= range.from && row.day <= range.to));
view("total", <KeyValue label="Orders" value={items.reduce((n,row)=>n+row.count,0)} />);
```

### Pick a route and preferences

```setsuna-ui v1 route
const [route,setRoute] = state("route",0);
const [mode,setMode] = state("mode","Bus");
const [via,setVia] = state("via",[]);
const [extras,setExtras] = state("extras",["Accessible"]);
view("route", <Stack>
  <OptionCards label="Route" options={["River","Direct"]} descriptions={["45 min","30 min"]} value={route} onChange={setRoute} />
  <RadioGroup label="Transport" options={["Bus","Bike"]} value={mode} onChange={setMode} />
  <Chips label="Via" options={["Park","Gallery"]} value={via} onChange={setVia} />
  <CheckBoxGroup label="Preferences" options={["Accessible","Fewer changes"]} value={extras} onChange={setExtras} />
  <Buttons>
    <Button onClick={()=>setRoute(1-route)}>Switch route</Button>
    <IconButton label="Clear stops" icon="reset" onClick={()=>setVia([])} />
  </Buttons>
</Stack>);
```

### Local filters and ratings

```setsuna-ui v1 filter
const [order,setOrder] = state("order",0);
const [city,setCity] = state("city",["Bath"]);
const [hour,setHour] = state("hour","10:00");
const [notify,setNotify] = state("notify",[]);
const [outdoor,setOutdoor] = state("outdoor",false);
const [rating,setRating] = state("rating",4);
view("filters", <Stack>
  <SegmentedControl label="Order" options={["Distance","Rating"]} value={order} onChange={setOrder} />
  <MultiSelect label="Cities" options={["Bath","Bristol","Oxford"]} value={city} onChange={setCity} />
  <WheelPicker label="Session" options={["09:00","10:00","11:00"]} value={hour} onChange={setHour} />
  <SwitchGroup label="Facilities" options={["Parking","Charging"]} value={notify} onChange={setNotify} />
  <Checkbox label="Outdoors" checked={outdoor} onChange={setOutdoor} />
  <StarRating label="Minimum rating" value={rating} onChange={setRating} />
</Stack>);
```

### Recalculate after editing quantities

```setsuna-ui v1 quantities
const [rows,setRows] = state("rows",[{item:"Small",qty:2},{item:"Large",qty:1}]);
function edit({row,column,value}) {
  setRows(rows.map((item,i)=>i===row ? {...item,[column]:value} : item));
}
view("items", <EditableTable data={rows} onChange={edit} />);
view("total", <TextCallout title="Quantity">{rows[0].qty+rows[1].qty}</TextCallout>);
```

### Choose a venue and party size

```setsuna-ui v1 venue
const [room,setRoom] = state("room",0);
const [count,setCount] = state("count",4);
const [color,setColor] = state("color","#1683E9");
const [mode,setMode] = state("mode",0);
view("booking", <Card className="gap-4">
  <Stack className="grid grid-cols-1 gap-3 md:grid-cols-[2fr_1fr]">
    <Combobox label="Venue" options={["Terrace","Hall","Private room"]} value={room} onChange={setRoom} />
    <DropdownMenu label="Time" options={["Lunch","Dinner"]} value={mode} onChange={setMode} />
  </Stack>
  <Row>
    <AdaptiveStepper label="Guests" min={1} max={12} value={count} onChange={setCount} />
    <ColorPicker label="Place card color" value={color} onChange={setColor} />
  </Row>
  <Text className={count>8 ? "font-medium text-amber-600 dark:text-amber-300" : "text-muted-foreground"}>{count>8 ? "Two tables" : "One table"}</Text>
</Card>);
```

### Team tasks and weekly availability

```setsuna-ui v1 team
const [done,setDone] = state("done",[]);
const [order,setOrder] = state("order",["Prototype","Build","Review"]);
const [hours,setHours] = state("hours",[{day:1,start:"09:00",end:"12:00"}]);
const [reaction,setReaction] = state("reaction",null);
view("team", <Stack>
  <AvatarGroup options={["Lin","Alex","Jules"]} />
  <SortableList label="Priority" value={order} onChange={setOrder} />
  <TodoList label="Completed" options={order} value={done} onChange={setDone} />
  <Drawer title="Availability"><AvailabilityScheduler label="Week" value={hours} onChange={setHours} /></Drawer>
  <ReactionPicker label="Feedback" options={["👍","❤️","🎉"]} value={reaction} onChange={setReaction} />
</Stack>);
```

### Browse files and milestones

```setsuna-ui v1 project-files
const [file,setFile] = state("file",0);
const paths = ["src/index.ts","src/theme.css","README.md"];
view("project", <Stack>
  <Breadcrumb options={["Workspace","Demo"]} />
  <CommandPalette label="Find file" options={paths} value={file} onChange={setFile} />
  <FileTree options={paths} value={file} onChange={setFile} />
  <Text>{paths[file]}</Text>
  <Timeline options={["Design","Test","Release"]} dates={["2026-06-01","2026-06-15","2026-06-20"]} />
</Stack>);
```

### Preview sections and compare two registered images

```setsuna-ui v1 compare-images
const images = resource("images");
view("comparison", <BeforeAfterSlider targets={[images[0].ref,images[1].ref]} />);
view("sections", <PreviewRail options={["Original","Candidates"]}>
  <AspectRatio ratio={1.5}><Image target={images[0].ref} /></AspectRatio>
  <Masonry columns={2}>{images.map(item=><ImageBlock key={item.ref} target={item.ref} />)}</Masonry>
</PreviewRail>);
```

### Page through a series and sort a table

```setsuna-ui v1 pages
const [page,setPage] = state("page",1);
const rows = [{date:"2026-06-01",n:8},{date:"2026-06-02",n:12},{date:"2026-06-03",n:10}];
view("daily", <Stack>
  <Text>{rows[page-1].date+" · "+rows[page-1].n}</Text>
  <Pagination value={page} totalPages={3} onChange={setPage} />
  <Table data={rows} sortable pageSize={2} />
</Stack>);
```

### Compact trend and calendar heatmap

```setsuna-ui v1 activity
const rows = [{date:"2026-06-01",n:8},{date:"2026-06-02",n:12},{date:"2026-06-30",n:10}];
view("trend", <Sparkline data={rows} categoryKey="date" dataKey="n" />);
view("days", <HeatCalendar data={rows} categoryKey="date" dataKey="n" />);
```

### Conversion, composition and flows

```setsuna-ui v1 flows
view("steps", <Funnel data={[{stage:"Visits",n:82},{stage:"Signups",n:34},{stage:"Orders",n:12}]} categoryKey="stage" dataKey="n" />);
view("sources", <Treemap data={[{channel:"Search",n:50},{channel:"Referrals",n:32}]} categoryKey="channel" dataKey="n" />);
view("flow", <Sankey data={[{source:"Search",target:"Visits",value:50},{source:"Referrals",target:"Visits",value:32},{source:"Visits",target:"Signups",value:34}]} />);
```
