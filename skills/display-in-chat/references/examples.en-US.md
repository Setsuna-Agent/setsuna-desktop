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
    <LineChart data={rows} x="Month" y="Visits" />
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
view("issues", <BarChart data={rows} x="Week" series={["Opened","Closed"]} />);
```

### Rank categories with long names

```setsuna-ui v1 ranking
const rows = [{"Task":"Install dependencies","Seconds":86},{"Task":"Compile and package","Seconds":54},{"Task":"Run tests","Seconds":30}];
view("rank", <HorizontalBarChart label="Duration (s)" data={rows} x="Task" y="Seconds" />);
```

### Show a total over time

```setsuna-ui v1 volume
const rows = [{"Month":"01","GB":8},{"Month":"02","GB":13},{"Month":"03","GB":17}];
view("volume", <AreaChart label="Storage used (GB)" data={rows} x="Month" y="GB" />);
```

### Compare profiles on the same scale

```setsuna-ui v1 profiles
const rows = [{"Attribute":"Battery life","A":8,"B":6},{"Attribute":"Performance","A":6,"B":9},{"Attribute":"Portability","A":9,"B":7}];
view("profiles", <RadarChart label="Ratings out of 10" data={rows} x="Attribute" series={["A","B"]} />);
```

### Show shares across a few categories

```setsuna-ui v1 shares
const rows = [{"Source":"Search","Visits":52},{"Source":"Direct","Visits":33},{"Source":"Referral","Visits":15}];
view("shares", <PieChart label="Traffic sources" data={rows} x="Source" y="Visits" />);
```

### Compare counts with concentric arcs

```setsuna-ui v1 rings
const rows = [{"Team":"A","Completed":23},{"Team":"B","Completed":18},{"Team":"C","Completed":12}];
view("groups", <RadialChart label="Completions by team" data={rows} x="Team" y="Completed" />);
```

### Explore two numeric variables

```setsuna-ui v1 correlation
const rows = [{"Concurrency":2,"Duration":95},{"Concurrency":4,"Duration":55},{"Concurrency":6,"Duration":43},{"Concurrency":8,"Duration":48}];
view("samples", <Scatter label="Concurrency and duration (s)" data={rows} x="Concurrency" y="Duration" />);
```

### Show a compact breakdown

```setsuna-ui v1 storage
const rows = [{"Type":"Docs","GB":5},{"Type":"Photos","GB":12},{"Type":"Video","GB":25}];
view("storage", <SegmentedBar label="Storage breakdown (GB)" data={rows} x="Type" y="GB" />);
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
