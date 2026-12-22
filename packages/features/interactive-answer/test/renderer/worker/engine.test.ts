import { readFileSync } from 'node:fs';
import { locateAnswerFences } from '../../../src/contracts/format.js';
import { displayAnswer } from '../../../src/renderer/jsx/display.js';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createEngine } from '../../../src/renderer/worker/engine.js';
import { catalog, type ElementNode, type Run } from '../../../src/renderer/jsx/protocol.js';

let engine: Awaited<ReturnType<typeof createEngine>>;
beforeEach(async () => { engine = await createEngine(); });
afterEach(() => engine.dispose());

function run(source: string, options: Partial<Run> = {}) {
  return engine.run({ source, final: true, state: {}, resources: {}, seconds: 0, ...options });
}

function examples(locale: 'zh-CN' | 'en-US') {
  const file = locale === 'zh-CN' ? 'SKILL.md' : 'SKILL.en-US.md';
  const skill = readFileSync(new URL(`../../../../../../skills/display-in-chat/${file}`, import.meta.url), 'utf8');
  // Each example is a separate answer. The four-block limit applies per answer.
  return skill.split(/^### /mu).flatMap(locateAnswerFences);
}

function example(locale: 'zh-CN' | 'en-US', id: string) {
  const block = examples(locale).find(item => item.id === id && item.closed);
  if (!block) throw Error(`Missing ${id} example in ${locale}`);
  return block.content;
}

it.each(['zh-CN', 'en-US'] as const)('executes the %s Skill examples through both rendering paths and covers every component', locale => {
  const resources = { images: [{ ref: 'image1' }, { ref: 'image2' }] };
  const missing = new Set(Object.keys(catalog));
  function visit(node: ElementNode) {
    missing.delete(node.tag);
    for (const child of node.children) if (typeof child === 'object') visit(child);
  }
  for (const { id, content, closed } of examples(locale)) {
    if (!closed) throw Error(`Invalid example at ${id}`);
    const display = displayAnswer(content, true);
    const result = display.type === 'display' ? display : run(content, { resources });
    if (!('frame' in result)) throw Error(`${id}: ${result.type}`);
    for (const { node } of result.frame.views) visit(node);
  }
  expect([...missing]).toEqual([]);
});

it.each(['zh-CN', 'en-US'] as const)('renders the %s display example identically before and after a computed view is appended', locale => {
  const source = example(locale, 'traffic');
  const display = displayAnswer(source, true);
  if (display.type !== 'display') throw Error(display.type);
  const program = source + '\nview("total", <Text>{rows.length}</Text>);';
  expect(displayAnswer(program, true).type).toBe('program');
  const computed = run(program);
  if (computed.type !== 'frame') throw Error(computed.type);
  expect(computed.frame.views[0]).toEqual(display.frame.views[0]);
  expect(computed.frame.views[1].node.children).toEqual([3]);
});

it.each(['zh-CN', 'en-US'] as const)('keeps live inputs across an incomplete view in the %s mortgage example', locale => {
  const source = example(locale, 'mortgage');
  const prefix = source.slice(0, source.indexOf('const n ='));
  expect(run(prefix + 'view("unfinished", <', { final: false }).type).toBe('frame');
  const adjusted = run(prefix, { final: false, event: { handler: 2, value: 0 } });
  if (adjusted.type !== 'frame') throw Error(adjusted.type);
  const result = run(source, { state: adjusted.frame.state });
  if (result.type !== 'frame') throw Error(result.type);
  expect(result.frame.views[1].node.children).toMatchObject([
    { children: [expect.stringContaining('2777.78')] }, { props: { data: expect.any(Array) } },
  ]);
  expect(result.frame.state.apr).toBe(0);
});

it('keeps the last committed handlers while a view references a later declaration, then rejects an invalid final tail', () => {
  const prefix = 'const [n,set]=state("n",0);\nview("n", <Button onClick={()=>set(v=>v+1)}>{n}</Button>);\n';
  expect(run(prefix, { final: false }).type).toBe('frame');
  const partial = prefix + 'view("extra",<Text>{later()}</Text>);\n';
  expect(run(partial, { final: false }).type).toBe('pending');
  const changed = run(prefix, { final: false, event: { handler: 0, value: true } });
  expect(changed).toMatchObject({ type: 'frame', frame: { state: { n: 1 } } });
  expect(run(partial + 'const bad = (').type).toBe('failed');
});

it('resolves chart selections to the original row or grouped point inside the guest', () => {
  const source = `const [selection, set] = state("selection", "");
const rows = [{day:"Mon",amount:25}, {day:"Tue",amount:3}];
const samples = [{name:"A",data:[{x:1,y:9}]},{name:"B",data:[{x:2,y:4},{x:3,y:2}]}];
view("bars", <BarChart data={rows} categoryKey="day" orientation="horizontal"
  onSelect={undefined} onClick={(row,i) => set(row.day + ":" + i)} />);
view("points", <ScatterChart data={samples}
  onClick={selection.startsWith("B:") ? undefined : (point,name,group,i) => set([name,group,i,point.y].join(":"))} />);
view("selection", <Text>{selection}</Text>);`;
  const initial = run(source);
  if (initial.type !== 'frame') throw Error(initial.type);
  const [bars, points] = initial.frame.views;
  const click = (node: ElementNode, index: number) =>
    run(source, { event: { handler: node.props.onSelect!, value: index } });
  expect(click(bars.node, 1)).toMatchObject({ frame: { state: { selection: 'Tue:1' } } });
  expect(click(points.node, 2)).toMatchObject({ frame: { state: { selection: 'B:1:1:2' } } });
});

it('rechecks image access against the current resources on replay', () => {
  const source = 'view("chart", <Image target="image1"/>);';
  expect(run(source, { resources: { images: [{ ref: 'image1' }] } }).type).toBe('frame');
  expect(run(source, { resources: { images: [] } }).type).toBe('failed');
});

it('rejects host access, invalid trees and runaway computation without breaking the next answer', () => {
  for (const source of [
    'view("x", <Action kind="write" target="other"/>);',
    'const obj = {state}; view("x", <Text>hidden API</Text>);',
    'const obj = {[view]:1}; view("x", <Text>computed key</Text>);',
    'view("x", <Text>{fetch("https://invalid")}</Text>);',
    'view("x", <Text>{({}).constructor.constructor("return this")()}</Text>);',
    'view("x", <Text style="position:fixed">a</Text>);',
    'view("x", <Form label="Go" action="https://invalid" onSubmit={()=>1}/>);',
    'view("x", <VisualCardBlock><VisualCardItem title="Remote" target="https://invalid"/></VisualCardBlock>);',
    'view("x", <CheckBoxGroup label="Items" options={["A"]} value={["B"]} onChange={()=>1}/>);',
    'view("x", <DatePicker label="Day" value="2025-02-29" onChange={()=>1}/>);',
    'view("x", <DateRangePicker label="Days" value={{from:"2026-03-01",to:"2026-02-28"}} onChange={()=>1}/>);',
    'view("x", <DateRangePicker label="Days" value={{from:"2026-02-26",to:"2026-02-29"}} onChange={()=>1}/>);',
    'view("x", <AvailabilityScheduler label="Hours" value={[{day:1,start:"09:30",end:"13:00"},{day:1,start:"09:00",end:"10:00"}]} onChange={()=>1}/>);',
    'view("x", <Sankey data={[{source:"a",target:"b",value:1},{source:"b",target:"a",value:1}]} />);',
    'view("x", <HeatCalendar categoryKey="d" dataKey="v" data={[{d:"1000-01-01",v:1},{d:"9999-12-31",v:1}]} />);',
    'view("x", <BarChart categoryKey="day" data={Array(2001).fill({day:"A",a:1,b:2})}/>);',
    'view("x", <PieChart data={[{name:"A",qty:4}]} categoryKey="name" dataKey="qty" option={{}}/>);',
    'view("x", <BarChart categoryKey="day" data={[{day:"A",n:1}]} onClick={()=>1} onSelect={()=>1}/>);',
    'view("x", <EditableTable data={Array(401).fill({qty:0})} onChange={()=>1}/>);',
    'view("x", <Button onClick={()=>1}><Compose text="x" /></Button>);',
    'view("x", <SendMessage label="Retry" text="go" onClick={()=>1}/>);',
    'view("x", <SendMessage label="Retry" text="go" threadId="other"/>);',
    'view("x", <SendMessage label="Retry" text={"界".repeat(1400)}/>);',
    'function spin(){while(true){}} view("x", <Text>{spin()}</Text>);',
  ]) expect(run(source).type).toBe('failed');
  expect(run('view("x", <Text>OK</Text>);').type).toBe('frame');
});
