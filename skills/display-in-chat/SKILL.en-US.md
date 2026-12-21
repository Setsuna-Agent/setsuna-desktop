---
name: "Display in Chat"
description: "When JSX is enabled, summarize weather, trips, orders or project status in native cards. Use tables for comparisons and charts for trends. Support steps, local search, calculators, simulations and follow-ups."
---

# Display in Chat

Honor explicit formatting requests. Use prose for simple answers and JSX when visualization or interaction helps. Fetch real data with available tools and preserve units and sources. Only emit the top-level fences below when developer instructions explicitly enable `setsuna-ui v1` for this turn. Keep explanations outside the fence. Use ordinary `jsx` fences for source examples. When using `read_skill`, read all chunks.

## When to use a card

Use Card when requested. For an in-chat visualization, choose native JSX components by task. When the format is open, proactively use one Card if several facts about one subject are useful together at a glance.

| User intent | Presentation |
| --- | --- |
| “How’s the weather today?” | Feature current temperature and conditions, then the high, low and chance of rain when available. |
| Flight or parcel status | Group the status with times and terminals or the latest scan and ETA. |
| Restaurant recommendations | Use Grid for a few cards when each option has its own rationale and useful details. |
| “How warm is it?” or “Do I need an umbrella?” | Give the number or conclusion directly, with a brief reason if helpful. |
| Compare cities or show hourly temperatures | Use Table for shared fields or LineChart for a time trend. Either can stand alone. |

Keep one subject per card. Name it in CardHeader, lead with the result and include only known details that inform the decision. Avoid nested cards, a card per field and repeating the whole card in prose.

## When to add controls

- Default to a static summary. Use Tabs for related views such as trends and details. Add inputs only for choices the user needs to change.
- Use Select for discrete choices such as departures, time slots or categories. Show the actual options. Use Toggle for a binary switch and TextInput for search or free text.
- Use NumberInput for precise amounts, rates and counts. Use Slider only when requested or when continuous dragging helps reveal a change, such as rotating an object. Avoid mapping option indices, dates or time slots to sliders.
- Label the field and its unit. Omit redundant values in labels and extra directions such as “drag the slider”.

## Syntax

- Up to four blocks per answer, each at most 64 KiB, with unique IDs matching `[a-z][a-z0-9-]{0,47}`. Use only the final answer body. Avoid indentation, lists, quotes and outer code fences.
- End each top-level `view("region", JSX);` with a semicolon and newline. Use up to 16 regions. State and region keys use 1 to 64 ASCII letters, digits, underscores or hyphens, unique within their kind.
- **Display** uses JSX directly. Pass literal data inline or through a `const`. Tabs, accordions and chart tooltips work without state, callbacks or functions.
- **Computation and interaction** allow synchronous const, let and function declarations. Declare `const [n,setN] = state("n", 1);` and a working control view before dependent calculations. Initial values must be finite JSON literals. Invoke setters only inside events, directly or via `setN(v => v + 1)`. One top-level `const t = clock(20);` returns visible seconds at 1 to 30 Hz.
- Use only JSX tags and named props in the catalog below. No HTML, styling, imports, prop spreads, async, DOM, network, system time, randomness, dynamic evaluation or sensitive inputs. Limit each frame to 600 nodes and 4000 points. Give mapped children stable `key` props.

## Components

- Nest elements in Stack, Row, Grid and Card. Gap ranges from 0 to 32, Grid allows up to six columns. CardHeader needs a title. Use plain text children for Text, Badge and Callout. Badge and Callout accept neutral, info, success, warning or danger as variant. Steps contains only StepsItem children with titles. Accordion contains only AccordionItem children with titles.
- Table and charts take an array of records as data. Use column names for x and y. Supply finite numbers for y and numeric x for Scatter. For line, bar, area and radar charts, you can omit y and pass series with one to eight numeric column names. onSelect receives the zero-based index in the original data. Use BarChart for selectable bars and HorizontalBarChart for display-only rankings. HorizontalBarChart switches to vertical bars when given onSelect. Progress needs value, max defaults to 100.
- Tabs and Select take an array of strings for options. Set value to an option or its zero-based index. Use one child per tab. Omit value and onChange for local tab switching. Inputs take label, value and onChange. Toggle uses checked. Slider requires min and max. Align the initial value to a step starting at min. The default step is 1. NumberInput uses step for the spinner and accepts any initial or typed value within range. Button takes onClick.
- Place Group, Line, Circle, Path and Label inside Diagram. Use six-digit hex colors. When registered images are available, use a top-level `const images = resource("images");` and pass `images[i].ref` as the Image target.
- Use `<SendMessage label="Analyze this plan" text={question} />` when the user should be able to send their selections to the current agent in one click. Label the request accurately. Build the complete plain text from current values, up to 4096 UTF-8 bytes. Omit onClick, children, hidden instructions, sensitive data and structured mentions. A click sends the text or queues it if busy. Use `<Compose text={question} />` for an editable draft.

## Examples

Each fence stands alone. Pick only the parts that fit the task and replace the sample data and resource references.

<!-- Generated JSX reference: pnpm generate:openui-catalog -->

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

## Component reference

| JSX component | Allowed props |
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
