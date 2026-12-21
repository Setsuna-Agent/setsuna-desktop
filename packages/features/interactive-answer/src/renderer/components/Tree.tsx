import {
  Accordion, AccordionContent, AccordionItem, AccordionTrigger, Callout, Card, CardHeader,
  MetricIndicatorInline, MetricIndicatorWithStrikethrough, Separator, Steps, StepsItem,
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tabs, TabsContent, TabsList, TabsTrigger,
  Tag, TextContent,
} from '@openuidev/react-ui';
import { Button, SelectField, Slider, Switch, TextField } from '@setsuna-desktop/renderer-ui';
import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Frame, ElementNode, Props, Scalar } from '../jsx/protocol.js';
import { Chart } from './Chart.js';

export type Controls = {
  dispatch(node: ElementNode, handler: number, value: Scalar): void;
  image(id: string): ReactNode;
  compose(text: string): ReactNode;
  sendMessage(label: string, text: string): ReactNode;
};

function Editor({ p, numeric, change }: { p: Props; numeric: boolean; change(value: Scalar): void }) {
  const [draft, setDraft] = useState<string>();
  const composing = useRef(false);
  const send = (text: string) => {
    if (!numeric || text.trim()) change(numeric ? Number(text) : text);
  };
  return <TextField type={numeric ? 'number' : 'text'} autoComplete="off" aria-label={p.label}
    value={draft ?? String(p.value)} min={p.min} max={p.max} step={p.step ?? 'any'} maxLength={4096}
    onChange={e => {
      setDraft(e.target.value);
      if (!composing.current) send(e.target.value);
    }} onBlur={() => setDraft(undefined)}
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={e => { composing.current = false; send(e.currentTarget.value); }} />;
}

function DataTable({ rows, interactive, select }: {
  rows: NonNullable<Props['data']>; interactive: boolean; select?: (i: number) => void;
}) {
  const columns = Object.keys(rows[0] ?? {}).map(key => {
    const numeric = rows.every(row => row[key] == null || typeof row[key] === 'number');
    return { key, align: numeric ? 'right' : 'left' } as const;
  });
  return <Table containerClassName={interactive ? 'answer-panel answer-table' : 'answer-panel'} className={select && 'answer-selectable'}>
    <TableHeader><TableRow>{columns.map(({ key, align }) =>
      <TableHead key={key} align={align}>{key}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{rows.map((row, i) => <TableRow key={i} onClick={select && (() => select(i))}>
      {columns.map(({ key, align }) =>
        <TableCell key={key} align={align}>{Object.hasOwn(row, key) ? String(row[key] ?? '') : ''}</TableCell>)}
    </TableRow>)}</TableBody>
  </Table>;
}

function NodeView({ node, controls, index }: { node: ElementNode; controls?: Controls; index?: number }): ReactNode {
  const { tag, props: p, children } = node;
  const content = children.map((c, i) => typeof c === 'object' ?
    <NodeView key={c.props.key ?? i} node={c} controls={controls} index={i} /> : c);
  const change = (v: Scalar) => controls?.dispatch(node, p.onChange!, v);
  const click = controls && p.onClick !== undefined ? () => controls.dispatch(node, p.onClick!, true) : undefined;
  const select = controls && p.onSelect !== undefined ? (i: number) => controls.dispatch(node, p.onSelect!, i) : undefined;
  const stroke = p.color ?? 'currentColor';
  const shapeAction = click ? { onClick: click, cursor: 'pointer' } : undefined;
  if (!controls && tag !== 'Tabs' && p.onChange !== undefined) {
    const value = p.options && typeof p.value === 'number' ? p.options[p.value] : p.checked ?? p.value;
    return <div className="answer-value"><span>{p.label}</span> {String(value)}</div>;
  }
  switch (tag) {
    case 'Card': return <Card width="full" className="answer-layout answer-panel answer-card" style={{ gap: p.gap }}>{content}</Card>;
    case 'CardHeader': return <CardHeader title={p.title} subtitle={p.subtitle} />;
    case 'Callout': return <Callout variant={p.variant} title={p.title} description={content.length ? content : undefined} />;
    case 'Separator': return <Separator />;
    case 'Steps': return <Steps>{content}</Steps>;
    case 'StepsItem': return <StepsItem title={p.title} details={content} />;
    case 'Accordion': return controls
      ? <Accordion className="answer-panel" type="multiple" variant="clear">{content}</Accordion>
      : <div className="answer-layout answer-panel">{content}</div>;
    case 'AccordionItem': return controls ? <AccordionItem value={String(p.key ?? index)}>
      <AccordionTrigger text={p.title} /><AccordionContent>{content}</AccordionContent>
    </AccordionItem> : <section className="answer-layout"><strong>{p.title}</strong>{content}</section>;
    case 'MetricIndicatorInline': return <MetricIndicatorInline value={String(p.value)} subtext={p.subtext} />;
    case 'MetricIndicatorWithStrikethrough':
      return <MetricIndicatorWithStrikethrough value={String(p.value)} subtext={p.subtext} previousValue={p.previousValue} />;
    case 'Stack': case 'Row':
      return <div className={`answer-layout answer-${tag}`} style={{ gap: p.gap }}>{content}</div>;
    case 'Grid':
      return <div className="answer-layout answer-Grid" style={{
        '--answer-columns': p.columns ?? 2, '--answer-grid-gap': `${p.gap ?? 12}px`,
      } as CSSProperties}>{content}</div>;
    case 'Text': return <TextContent variant="clear" className="answer-text">{content}</TextContent>;
    case 'Badge': return <Tag size="sm" variant={p.variant} text={content} />;
    case 'Progress': return <label className="answer-field">{p.label}<progress value={Number(p.value)} max={p.max ?? 100} /></label>;
    case 'Button': return controls && <Button type="button" onClick={click}>{p.label ?? content}</Button>;
    case 'Toggle': return <label className="answer-field answer-toggle">{p.label}
      <Switch label={p.label} checked={!!p.checked} onCheckedChange={change} />
    </label>;
    case 'Slider': return <label className="answer-field answer-slider"><span>{p.label}</span>
      <Slider aria-label={p.label} min={p.min} max={p.max} step={p.step ?? 1}
        value={Number(p.value)} onChange={e => change(e.target.valueAsNumber)} />
      <output>{String(p.value)}</output>
    </label>;
    case 'NumberInput': case 'TextInput':
      return <label className="answer-field">{p.label}<Editor p={p} numeric={tag === 'NumberInput'} change={change} /></label>;
    case 'Select': case 'Tabs': {
      const options = p.options!;
      const index = typeof p.value === 'string' ? options.indexOf(p.value) : p.value ?? 0;
      const pick = (i: number) => change(typeof p.value === 'number' ? i : options[i]);
      if (tag === 'Tabs') {
        if (!controls) return <div className="answer-layout answer-panel">{options.map((name, i) =>
          <section className="answer-layout" key={i}><strong>{name}</strong>{content[i]}</section>)}</div>;
        const bound = p.onChange !== undefined;
        return <Tabs className="answer-panel" defaultValue={String(index)} value={bound ? String(index) : undefined}
          onValueChange={bound ? v => pick(Number(v)) : undefined}>
          <TabsList>{options.map((o, i) => <TabsTrigger key={i} text={o} value={String(i)} />)}</TabsList>
          {content.map((child, i) => <TabsContent key={i} value={String(i)}>{child}</TabsContent>)}
        </Tabs>;
      }
      return <label className="answer-field">{p.label}
        <SelectField aria-label={p.label} value={String(index)} onValueChange={v => pick(Number(v))}>
          {options.map((o, i) => <option key={i} value={i}>{o}</option>)}
        </SelectField>
      </label>;
    }
    case 'Table': return <DataTable rows={p.data!} interactive={!!controls} select={select} />;
    case 'Diagram': return <svg className="answer-panel answer-diagram" aria-label={p.label} viewBox={`0 0 ${p.width ?? 320} ${p.height ?? 200}`}>{content}</svg>;
    case 'Group': return <g>{content}</g>;
    case 'Line': return <line x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} stroke={stroke} {...shapeAction} />;
    case 'Path': return <path d={p.d} stroke={stroke} fill={p.fill ?? 'none'} {...shapeAction} />;
    case 'Circle': return <circle cx={p.x} cy={p.y} r={p.r} stroke={stroke} fill={p.fill ?? stroke} {...shapeAction} />;
    case 'Label': return <text x={p.x} y={p.y} fill={stroke} {...shapeAction}>{content}</text>;
    case 'Image': return controls?.image(p.target!);
    case 'Compose': return controls?.compose(p.text!);
    case 'SendMessage': return controls?.sendMessage(p.label!, p.text!.trim());
    case 'LineChart': case 'BarChart': case 'PieChart': case 'Scatter':
    case 'SegmentedBar': case 'AreaChart': case 'RadarChart': case 'RadialChart': case 'HorizontalBarChart':
      return <Chart tag={tag} props={p} select={select} />;
    default: return null;
  }
}

export function Tree({ frame, controls }: { frame: Frame; controls?: Controls }) {
  return <div className="answer-layout answer-views">{frame.views.map(({ key, node }) =>
    <NodeView node={node} controls={controls} key={key} />)}</div>;
}
