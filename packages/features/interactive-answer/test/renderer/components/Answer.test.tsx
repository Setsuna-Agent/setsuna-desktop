// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderAnswerSnapshot } from '../../../src/renderer/export/snapshot.js';
import { ToastProvider } from '@setsuna-desktop/renderer-ui';
import type { FeatureOperationTransport } from '@setsuna-desktop/feature-core/operation';
import { createEngine } from '../../../src/renderer/worker/engine.js';
import type { Run } from '../../../src/renderer/jsx/protocol.js';
import Answer from '../../../src/renderer/components/Answer.js';

const hash = (source: string) => createHash('sha256').update(source).digest('hex');

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

class LocalWorker {
  onmessage?: (event: { data: unknown }) => void;
  private engine = createEngine();
  constructor() { void this.engine.then(() => this.onmessage?.({ data: { type: 'ready' } })); }
  postMessage(input: Run) { void this.engine.then(engine => this.onmessage?.({ data: engine.run(input) })); }
  terminate() { void this.engine.then(engine => engine.dispose()); }
}

beforeEach(() => {
  vi.stubGlobal('Worker', LocalWorker);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private notify: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { this.notify([{ isIntersecting: true }]); }
    disconnect() {}
  });
});

it('switches local tabs and exports the complete display without launching a VM or reading thread data', async () => {
  const worker = vi.fn();
  vi.stubGlobal('Worker', worker);
  const call = vi.fn();
  const code = `const data = [{"季度":"Q1","收入":1200},{"季度":"Q2","收入":1800}];
const total = <MetricIndicatorInline value="3,000" />;
view("report", <Card>
  <Tabs options={["摘要","明细"]}>
    {total}
    <Table data={data} />
  </Tabs>
</Card>);`;
  render(<ToastProvider><Answer threadId="t" turnId="turn" messageId="m" blockId="report" surface="main"
    mode="dark" locale="zh-CN" code={code} closed finished fallback="invalid"
    renderImage={() => null} transport={{ call }} /></ToastProvider>);
  const details = await screen.findByRole('tab', { name: '明细' });
  expect(screen.queryByText('Q2')).toBeNull();
  fireEvent.click(details);
  await screen.findByText('Q2');
  const exported = await renderAnswerSnapshot(code, call);
  const html = renderToStaticMarkup(exported!.content);
  expect(html).toContain('3,000');
  expect(html).toContain('1800');
  expect(call).not.toHaveBeenCalled();
  expect(worker).not.toHaveBeenCalled();
});

it('keeps the original row identity when switching tabs, sorting and paging before selection', async () => {
  const code = `const [tab, setTab] = state("tab", "Summary");
const [row, setRow] = state("row", 0);
const data = [{name:"West", total:200}, {name:"East", total:130}, {name:"North", total:10}, {name:"South", total:165}];
view("report", <Tabs options={["Summary", "Regions"]} value={tab} onChange={setTab}>
  <Text>Overview</Text>
  <Table data={data} sortable pageSize={2} onSelect={setRow} />
</Tabs>);
view("selection", <Text>{tab + " / " + data[row].name + " / " + data[row].total}</Text>);`;
  const call = async () => ({ images: [], blocks: [{ blockId: 'report', digest: hash(code), revision: 0, values: {} }] });
  render(<ToastProvider><Answer threadId="regions" turnId="turn" messageId="m" blockId="report" surface="main"
    mode="light" locale="en-US" code={code} closed finished fallback="invalid" renderImage={() => null}
    transport={{ call } as unknown as FeatureOperationTransport} /></ToastProvider>);
  fireEvent.keyDown(await screen.findByRole('tab', { name: 'Summary' }), { key: 'ArrowRight' });
  fireEvent.click(await screen.findByRole('button', { name: 'total' }));
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  fireEvent.click(await screen.findByText('South'));
  await screen.findByText('Regions / South / 165');
});

it('reorders tasks by keyboard and keeps completion attached to the task when priority changes', async () => {
  const code = `const [items, reorder] = state("items", ["Read", "Review", "Ship"]);
const [done, check] = state("done", []);
view("tasks", <Stack>
  <SortableList label="Priority" value={items} onChange={reorder} />
  <TodoList label="Tasks" options={items} value={done} onChange={check} />
  <Text>{items.filter(item => !done.includes(item)).join(" → ")}</Text>
</Stack>);`;
  const transport = { call: async () => ({ images: [], blocks: [] }) } as unknown as FeatureOperationTransport;
  render(<ToastProvider><Answer threadId="tasks" turnId="turn" messageId="m" blockId="tasks" surface="main"
    mode="light" locale="en-US" code={code} closed finished={false} fallback="invalid"
    renderImage={() => null} transport={transport} /></ToastProvider>);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Review' }));
  await screen.findByText('Read → Ship');
  fireEvent.keyDown(screen.getByRole('button', { name: 'Reorder Ship' }), { key: 'Home' });
  await screen.findByText('Ship → Read');
});

it('submits the latest table edit and multiple choices locally and exports only their initial values', async () => {
  const code = `const [items, setItems] = state("items", [{qty:2}, {qty:123}]);
const [extras, setExtras] = state("extras", ["Express"]);
const [result, setResult] = state("result", "");
function edit({row,column,value}) {
  setItems(items.map((item,i)=>i===row ? {...item,[column]:value} : item));
}
view("order", <Form label="Calculate" onSubmit={()=>setResult(extras.join(" + ")+" = "+(items[0].qty+items[1].qty))}>
  <CheckBoxGroup label="Extras" options={["Express","Gift"]} value={extras} onChange={setExtras}/>
  <EditableTable data={items} onChange={edit}/>
</Form>);
view("result", <Text>{result}</Text>);`;
  const call = vi.fn(async () => ({ images: [], blocks: [{ blockId: 'order', digest: hash(code), revision: 0, values: {} }] }));
  render(<ToastProvider><Answer threadId="cart" turnId="turn" messageId="message" blockId="order" surface="main"
    mode="light" locale="en-US" code={code} closed finished fallback="invalid" renderImage={() => null}
    transport={{ call } as unknown as FeatureOperationTransport} /></ToastProvider>);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Gift' }));
  const quantity = screen.getByRole('spinbutton', { name: 'qty 2' });
  fireEvent.change(quantity, { target: { value: '7' } });
  fireEvent.blur(quantity);
  fireEvent.click(screen.getByRole('button', { name: 'Calculate' }));
  await screen.findByText('Express + Gift = 9');
  expect(call).toHaveBeenCalledTimes(1);
  const snapshot = await renderAnswerSnapshot(code, async () => ({}));
  const html = renderToStaticMarkup(snapshot!.content);
  expect(html).toContain('Express');
  expect(html).toContain('123');
  expect(html).not.toMatch(/Gift|Calculate|<form|<input|<button/);
});

it('submits the selected calendar day and confirmed local time together, excluding cancelled wheel changes', async () => {
  const code = `const [day, setDay] = state("day", "2024-01-31");
const [time, setTime] = state("time", "10:15");
const [result, setResult] = state("result", "");
view("booking", <Form label="Book" onSubmit={() => setResult(day + "@" + time)}>
  <DatePicker label="Arrival" value={day} onChange={setDay}/>
  <TimeInput label="Start" value={time} onChange={setTime}/>
</Form>);
view("result", <Text>{result}</Text>);`;
  const call = async () => ({ images: [], blocks: [{ blockId: 'booking', digest: hash(code), revision: 0, values: {} }] });
  render(<ToastProvider><Answer threadId="booking" turnId="turn" messageId="m" blockId="booking" surface="main"
    mode="dark" locale="en-US" code={code} closed finished fallback="invalid" renderImage={() => null}
    transport={{ call } as unknown as FeatureOperationTransport} /></ToastProvider>);
  fireEvent.click(await screen.findByRole('button', { name: /^Arrival/ }));
  fireEvent.keyDown(document.activeElement!, { key: 'PageDown' });
  fireEvent.click(document.activeElement!);
  fireEvent.click(screen.getByRole('button', { name: /^Start/ }));
  fireEvent.keyDown(screen.getByRole('listbox', { name: 'Hours' }), { key: 'Home' });
  fireEvent.keyDown(screen.getByRole('listbox', { name: 'Minutes' }), { key: 'ArrowUp' });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  fireEvent.click(screen.getByRole('button', { name: 'Book' }));
  await screen.findByText('2024-02-29@00:14');

  fireEvent.click(screen.getByRole('button', { name: /^Start/ }));
  const minutes = screen.getByRole('listbox', { name: 'Minutes' });
  fireEvent.keyDown(minutes, { key: 'End' });
  fireEvent.keyDown(minutes, { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: /^Arrival/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
  fireEvent.click(screen.getByRole('button', { name: 'Book' }));
  await screen.findByText('@00:14');
});

it('submits only complete date ranges, orders reversed endpoints across months and clears both together', async () => {
  const code = `const [range, setRange] = state("range", {from:"2026-12-16",to:"2026-12-22"});
const [result, setResult] = state("result", "");
view("dates", <Form label="Filter" onSubmit={() => setResult(range ? range.from + "/" + range.to : "all")}>
  <DateRangePicker label="Period" value={range} onChange={setRange}/>
</Form>);
view("result", <Text>{result}</Text>);`;
  const call = async () => ({ images: [], blocks: [{ blockId: 'dates', digest: hash(code), revision: 0, values: {} }] });
  render(<ToastProvider><Answer threadId="dates" turnId="turn" messageId="m" blockId="dates" surface="main"
    mode="light" locale="en-US" code={code} closed finished fallback="invalid" renderImage={() => null}
    transport={{ call } as unknown as FeatureOperationTransport} /></ToastProvider>);
  const period = await screen.findByRole('button', { name: /^Period/ });
  const submit = screen.getByRole('button', { name: 'Filter' });
  fireEvent.click(period);
  const start = screen.getByRole('button', { name: /December 20/ });
  fireEvent.click(start);
  fireEvent.keyDown(start, { key: 'Escape' });
  fireEvent.click(submit);
  await screen.findByText('2026-12-16/2026-12-22');

  fireEvent.click(period);
  fireEvent.click(screen.getByRole('button', { name: /December 20/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
  fireEvent.click(screen.getByRole('button', { name: /November 30/ }));
  fireEvent.click(submit);
  await screen.findByText('2026-11-30/2026-12-20');

  fireEvent.click(period);
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
  fireEvent.click(submit);
  await screen.findByText('all');
  const snapshot = await renderAnswerSnapshot(code, async () => ({}));
  const html = renderToStaticMarkup(snapshot!.content);
  expect(html).toContain('2026-12-16 – 2026-12-22');
  expect(html).not.toContain('2026-11-30');
});

it('uses task fields alongside state and keeps the last result without stale actions after a failed update', async () => {
  const code = `const tasks = [{state:"Queued", view:1}, {state:"Ready", view:2}];
const [index,setIndex] = state("index",0);
const task = tasks[index];
view("board", <Card className={index > 0 && "p-4"}>
  <Text>{task.state + " " + task?.view}</Text>
  <Button onClick={() => setIndex(task.view)}>Next</Button>
  <SendMessage label="Share" text={task.state}/>
</Card>) // board`;
  const call = async () => ({ images: [], blocks: [{ blockId: 'board', digest: hash(code), revision: 0, values: {} }] });
  const send = vi.fn();
  render(<ToastProvider><Answer threadId="tasks" turnId="turn" messageId="m" blockId="board" surface="main"
    mode="light" locale="en-US" code={code} closed finished fallback="invalid" renderImage={() => null}
    renderSendMessage={(label, text, disabled) => <button disabled={disabled} onClick={() => send(text)}>{label}</button>}
    transport={{ call } as unknown as FeatureOperationTransport} /></ToastProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  await screen.findByText('Ready 2');
  fireEvent.click(screen.getByRole('button', { name: 'Share' }));
  expect(send).toHaveBeenCalledExactlyOnceWith('Ready');

  // The next selection points beyond the available rows.
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByText('invalid');
  expect(screen.getByText('Ready 2')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
});

it('keeps rich text inert and exports hidden carousel and modal content without host access', async () => {
  const code = `view("context", <Carousel>
    <Modal title="Details"><MarkDownRenderer>{"**Report** [link](https://example.org) ![img](https://example.org/img) <input />"}</MarkDownRenderer></Modal>
    <CodeBlock>{"<script>example()</script>"}</CodeBlock>
  </Carousel>);`;
  const read = vi.fn();
  const snapshot = await renderAnswerSnapshot(code, read);
  const html = renderToStaticMarkup(snapshot!.content);
  expect(html).toContain('Report');
  expect(html).toContain('link');
  expect(html).toContain('example()');
  expect(html).not.toMatch(/https:|<script|<img|<input|<button|<a\b/);
  expect(read).not.toHaveBeenCalled();
});

it('rejects unsafe or amplified display output before requesting resources or starting a Worker', async () => {
  const call = vi.fn();
  const worker = vi.fn();
  vi.stubGlobal('Worker', worker);
  const data = JSON.stringify([{ field: 'x'.repeat(4000) }]);
  for (const code of [
    'view("x", <Text dangerouslySetInnerHTML={{__html:"hi"}} />);',
    'view("x", <Table data={[]} onSelect={0} />);',
    'view("x", <Text>{__h("Action", {})}</Text>);',
    'const x = {tag:"Compose",props:{text:"send"},children:[]}; view("x", x);',
    'view("x", <Text>OK</Text>);\nfetch("https://invalid");',
    `const rows=${data}; view("x", <Stack>${'<Table data={rows}/>'.repeat(70)}</Stack>);`,
  ]) expect(await renderAnswerSnapshot(code, call)).toBeNull();
  expect(worker).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
});

it('keeps form values through streaming and remount, exposing only settled follow-ups to user clicks', async () => {
  const sendMessage = vi.fn();
  const compose = vi.fn();
  const call = vi.fn(async ({ id }: { id: string }) => {
    if (id === 'interactive-answer.message.read') return { images: [], blocks: [
      { blockId: 'quantity', digest: hash(source), values: {}, revision: 0 },
    ] };
    throw Error(id);
  });
  const props = { threadId: 'thread', turnId: 'turn', messageId: 'message', blockId: 'quantity',
    locale: 'zh-CN', surface: 'main', mode: 'light' as const, renderImage: () => null,
    renderCompose: (label: string, text: string, disabled: boolean) =>
      <button disabled={disabled} onClick={() => compose(text)}>{label}</button>,
    renderSendMessage: (label: string, text: string, disabled: boolean) =>
      <button disabled={disabled} onClick={() => sendMessage(text)}>{label}</button>,
    transport: { call } as unknown as FeatureOperationTransport };
  const summary = 'view("summary", <CardHeader title="食谱" />);\n';
  const prefix = summary + `const [n,setN] = state("n",3);
const [grams,setGrams] = state("grams",120);
view("n", <Slider label="份数" value={n} min={1} max={10} onChange={setN}/>);
`;
  const source = prefix + `view("out", <Stack>
  <NumberInput label="每份克数" min={1} max={1000} step={10} value={grams} onChange={setGrams}/>
  <Text>{n*grams+" 克"}</Text><Compose text={n+" 份"}/>
  <SendMessage label="生成清单" text={"请为 "+n+" 份合计 "+n*grams+" 克的食谱生成清单"}/>
</Stack>);`;
  const view = (code: string, final = false) => <ToastProvider>
    <Answer {...props} code={code} closed={final} finished={final} fallback="invalid" />
  </ToastProvider>;
  const { rerender, unmount } = render(view(summary + 'const [n,'));
  await screen.findByText('食谱');
  expect(call).not.toHaveBeenCalled();
  rerender(view(prefix + 'view("out", <Sta'));
  const slider = await screen.findByRole('slider');
  fireEvent.change(slider, { target: { value: '5' } });
  rerender(view(source + '\n  ~~~~'));
  await screen.findByText('600 克');
  expect(screen.queryByRole('button')).toBeNull();
  rerender(view(source, true));
  await screen.findByRole('button', { name: '填入草稿' });
  const grams = screen.getByRole<HTMLInputElement>('spinbutton', { name: '每份克数' });
  fireEvent.change(grams, { target: { value: '125' } });
  fireEvent.click(screen.getByRole('button', { name: '生成清单' }));
  await screen.findByText('625 克');
  expect(sendMessage).not.toHaveBeenCalled();
  fireEvent.change(grams, { target: { value: '0' } });
  fireEvent.blur(grams);
  expect(grams.value).toBe('125');
  unmount();
  const restored = render(view(source, true));
  await screen.findByText('625 克');
  expect(compose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '填入草稿' }));
  expect(compose).toHaveBeenCalledWith('5 份');
  expect(sendMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '生成清单' }));
  expect(sendMessage).toHaveBeenCalledExactlyOnceWith('请为 5 份合计 625 克的食谱生成清单');
  restored.rerender(<ToastProvider><Answer {...props} code={source} closed finished readOnly fallback="invalid" /></ToastProvider>);
  expect(screen.queryByRole('button', { name: '生成清单' })).toBeNull();
  const snapshot = await renderAnswerSnapshot(source, async () => ({}));
  const html = renderToStaticMarkup(snapshot!.content);
  expect(html).toContain('360 克');
  expect(html).not.toMatch(/625 克|填入草稿|生成清单|<button|<input|<script/);
  expect(call.mock.calls.every(([op]) => op.id.endsWith('.read'))).toBe(true);
});

it('resumes a calculation interrupted before its first frame, without another source update', async () => {
  let visible!: (value: boolean) => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(notify: (entries: { isIntersecting: boolean }[]) => void) {
      visible = isIntersecting => notify([{ isIntersecting }]);
    }
    observe() { visible(true); }
    disconnect() {}
  });
  let started!: () => void;
  const running = new Promise<void>(resolve => { started = resolve; });
  vi.stubGlobal('Worker', class extends LocalWorker {
    postMessage() { started(); } // Hold the first requested frame until the Worker is terminated.
  });
  const code = 'const [n,set]=state("n",2); view("n", <Button onClick={()=>set(n+1)}>{n}</Button>);';
  const call = async () => ({ images: [], blocks: [{ blockId: 'n', digest: hash(code), revision: 0, values: {} }] });
  render(<ToastProvider><Answer threadId="paused" turnId="turn" messageId="m" blockId="n" surface="main"
    mode="light" locale="en-US" code={code} closed finished fallback="invalid" renderImage={() => null}
    transport={{ call } as unknown as FeatureOperationTransport} /></ToastProvider>);
  await running;
  visible(false);
  vi.stubGlobal('Worker', LocalWorker);
  visible(true);
  fireEvent.click(await screen.findByRole('button', { name: '2' }));
  await screen.findByRole('button', { name: '3' });
});

it('renders all four visible blocks and can interact again after a Worker has been reclaimed', async () => {
  const ids = ['one', 'two', 'three', 'four'];
  const code = (id: string) => `const [n,set]=state("n",0);
    view("count", <Button onClick={()=>set(v=>v+1)}>{"${id} " + n}</Button>);`;
  const call = vi.fn(async () => ({ images: [], blocks: ids.map(blockId => ({
    blockId, digest: hash(code(blockId)), revision: 0, values: {},
  })) }));
  const props = { threadId: 'four', turnId: 'turn', messageId: 'message', locale: 'en-US', surface: 'main', mode: 'dark' as const,
    renderImage: () => null, finished: true, closed: true, fallback: 'invalid',
    transport: { call } as unknown as FeatureOperationTransport };
  render(<ToastProvider>{ids.map(id =>
    <Answer {...props} key={id} blockId={id} code={code(id)} />)}
  </ToastProvider>);
  for (const id of ids) await screen.findByText(id + ' 0');
  expect(call).toHaveBeenCalledExactlyOnceWith(expect.anything(),
    { threadId: 'four', turnId: 'turn', messageId: 'message', finished: true, images: false }, expect.anything());
  for (const id of ids) {
    fireEvent.click(screen.getByText(id + ' 0'));
    await screen.findByText(id + ' 1');
  }
});

it.each([
  ['siblings', '<Button onClick={()=>set(v=>v+"B")}>B</Button><Button onClick={()=>set(v=>v+"C")}>C</Button>', 'AB!'],
  ['keyed rows', '{["B","C"].map(id => <Row key={id}><Button onClick={()=>set(v=>v+id)}>{id}</Button></Row>)}', 'AB!'],
  ['replaced row', '{[log?"C":"B"].map(id => <Row key={id}><Button onClick={()=>set(v=>v+id)}>{id}</Button></Row>)}', 'A!'],
])('delivers rapid clicks only to controls still present after the first click (%s)', async (scenario, buttons, expected) => {
  const code = `const [log,set]=state("log","");
    view("buttons", <Stack>
      {!log && <Button onClick={()=>set("A")}>A</Button>}
      ${buttons}
      <Button onClick={()=>set(v=>v+"!")}>Done</Button>
      <Text>{log}</Text>
    </Stack>);`;
  const transport = { call: async () => ({ images: [], blocks: [] }) } as unknown as FeatureOperationTransport;
  render(<ToastProvider><Answer threadId={scenario} turnId="turn" messageId="m" blockId="buttons" surface="main"
    mode="dark" locale="en-US" code={code} closed finished={false} fallback="invalid"
    renderImage={() => null} transport={transport} /></ToastProvider>);
  const a = await screen.findByRole('button', { name: 'A' });
  const b = screen.getByRole('button', { name: 'B' });
  const done = screen.getByRole('button', { name: 'Done' });
  // LocalWorker replies asynchronously. The last click confirms the queue has drained.
  fireEvent.click(a);
  fireEvent.click(b);
  fireEvent.click(done);
  await screen.findByText(expected);
});

it('loads images introduced while an earlier prefix is still waiting for thread access', async () => {
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const call = async (_op: unknown, request: { images: boolean }) => {
    if (!request.images) { enter(); await gate; }
    return { images: request.images ? ['chart'] : [], blocks: [] };
  };
  const transport = { call } as unknown as FeatureOperationTransport;
  const prefix = 'const [n,set]=state("n",1);\nview("n", <NumberInput value={n} onChange={set}/>);\n';
  const full = prefix + 'const images=resource("images");\nview("img", <Image target={images[0].ref}/>);';
  const view = (code: string, closed: boolean) => <ToastProvider>
    <Answer threadId="stream" turnId="turn" messageId="m" blockId="plot" surface="main"
      mode="light" locale="en-US" code={code} closed={closed} finished={false} fallback="invalid"
      renderImage={id => <span>{id}</span>} transport={transport} />
  </ToastProvider>;
  const { rerender } = render(view(prefix, false));
  await entered;
  rerender(view(full, true));
  release();
  await screen.findByText('chart');
});

it('recovers an invalid saved range at defaults and allows a reset against its original revision', async () => {
  const code = `const [limit,setLimit]=state("limit",10);
    const [n,set]=state("n",1);
    view("quantity", <NumberInput label="Count" max={limit} value={n} onChange={set}/>);`;
  const call = vi.fn(async ({ id }: { id: string }) => {
    if (id === 'interactive-answer.message.read') return { images: [], blocks: [
      { blockId: 'quantity', digest: hash(code), revision: 4, values: { n: 15 } },
    ] };
    if (id === 'interactive-answer.state.reset') return { revision: 5, values: {} };
    throw Error(id);
  });
  render(<ToastProvider><Answer threadId="invalid" turnId="turn" messageId="m" blockId="quantity" surface="main"
    mode="light" locale="en-US" code={code} closed finished fallback="invalid" renderImage={() => null}
    transport={{ call } as unknown as FeatureOperationTransport} /></ToastProvider>);
  const input = await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Count' });
  expect(input.value).toBe('1');
  fireEvent.contextMenu(input);
  fireEvent.click(await screen.findByText('Reset values'));
  expect(call).toHaveBeenCalledWith(expect.objectContaining({ id: 'interactive-answer.state.reset' }),
    expect.objectContaining({ expectedRevision: 4, digest: hash(code) }));
});
