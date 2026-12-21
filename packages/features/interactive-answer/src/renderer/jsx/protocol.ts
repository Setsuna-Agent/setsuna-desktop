import { byteLength, canUseKey } from '../../contracts/format.js';
import { acceptsNumber } from '../../contracts/numeric-input.js';

export type Scalar = string | number | boolean;
export type ResourceMap = Record<string, Record<string, Scalar | null>[]>;
export type Input = { handler: number; value: Scalar };
export type Run = {
  source: string; final: boolean; resources: ResourceMap;
  state: Record<string, unknown>; seconds: number; event?: Input; tick?: boolean;
};
export type Frame = {
  views: { key: string; node: ElementNode }[];
  bindings: Record<string, string>;
  state: Record<string, unknown>;
  fps: number;
};
export type ElementNode = { site?: number; tag: string; props: Props; children: (ElementNode | string | number)[] };
export type Props = {
  key?: string | number; label?: string; text?: string; target?: string;
  title?: string; subtitle?: string; subtext?: string; previousValue?: string;
  variant?: 'neutral' | 'success' | 'info' | 'warning' | 'danger';
  columns?: number; gap?: number; value?: Scalar; min?: number; max?: number; step?: number;
  checked?: boolean; options?: string[]; series?: string[]; data?: Record<string, Scalar | null>[];
  x?: string | number; y?: string | number; x1?: number; x2?: number; y1?: number; y2?: number;
  width?: number; height?: number; r?: number; d?: string; color?: string; fill?: string;
  onClick?: number; onChange?: number; onSelect?: number;
};
export type Reply = { type: 'ready' | 'pending' | 'failed' } | { type: 'frame'; frame: Frame; committed: string };
const number = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e15;
const coord = (x: unknown) => number(x) && Math.abs(x) <= 10000;
const text = (x: unknown): x is string => typeof x === 'string' && x.length <= 4096;
const handler = (x: unknown) => number(x) && Number.isInteger(x) && x >= 0 && x < 1000;
const color = (x: unknown) => text(x) && /^(?:#[\da-f]{6}|none|currentColor)$/i.test(x);
const choices = (x: unknown) => Array.isArray(x) && x.length > 0 && x.length <= 100 && x.every(text);
const column = (x: unknown) => text(x) && /^[\p{L}\p{N}_ .()（）%/-]{1,64}$/u.test(x) &&
  !['__proto__', 'prototype', 'constructor'].includes(x);
const variant = (v: unknown) => text(v) && ['neutral', 'success', 'info', 'warning', 'danger'].includes(v);
const table = (x: unknown) => Array.isArray(x) && x.length <= 4000 && x.every(row =>
  row && typeof row === 'object' && !Array.isArray(row) && Object.keys(row).length <= 32 &&
  Object.entries(row).every(([k, v]) => column(k) && (text(v) || number(v) || typeof v === 'boolean' || v === null)));
const segment = { label: text, data: table, x: column, y: column };
const chart = { ...segment, onSelect: handler };
const axisChart = { ...chart, series: (v: unknown) => Array.isArray(v) &&
  v.length > 0 && v.length <= 8 && v.every(column) && new Set(v).size === v.length };
const metric = { value: (x: unknown) => text(x) || number(x), subtext: text };
const range = { label: text, value: number, min: number, max: number, step: number, onChange: handler };
const select = { label: text, value: (v: unknown) => number(v) || text(v), options: choices, onChange: handler };
const group = { gap: (v: unknown) => number(v) && v >= 0 && v <= 32 };
const shape = { color, fill: color, onClick: handler };
export const catalog: Record<string, Record<string, (v: unknown) => boolean>> = {
  Stack: group, Row: group, Card: group, Grid: { ...group, columns: v => number(v) && Number.isInteger(v) && v > 0 && v <= 6 },
  CardHeader: { title: text, subtitle: text }, Callout: { title: text, variant }, Separator: {},
  Steps: {}, StepsItem: { title: text }, Accordion: {}, AccordionItem: { title: text },
  MetricIndicatorInline: metric, MetricIndicatorWithStrikethrough: { ...metric, previousValue: text },
  Tabs: select, Text: {}, Badge: { variant }, Table: { data: table, onSelect: handler }, Progress: { value: number, max: number, label: text },
  Button: { label: text, onClick: handler }, Slider: range, NumberInput: range,
  TextInput: { label: text, value: text, onChange: handler },
  Toggle: { label: text, checked: v => typeof v === 'boolean', onChange: handler }, Select: select,
  BarChart: axisChart, HorizontalBarChart: axisChart, LineChart: axisChart, AreaChart: axisChart, RadarChart: axisChart,
  PieChart: chart, RadialChart: chart, Scatter: chart, SegmentedBar: segment,
  Diagram: { width: coord, height: coord, label: text }, Group: {},
  Line: { x1: coord, y1: coord, x2: coord, y2: coord, ...shape },
  Path: { d: v => text(v) && /^[MLHVCSQTAZmlhvcsqtaz0-9.,+ \n-]+$/.test(v) &&
    (v.match(/[+-]?[\d.]+/g) ?? []).every(n => coord(Number(n))), ...shape },
  Circle: { x: coord, y: coord, r: coord, ...shape }, Label: { x: coord, y: coord, ...shape },
  Image: { target: text, label: text },
  Compose: { text }, SendMessage: { label: text, text },
};

export function accepts({ tag, props: p }: ElementNode, value: Scalar) {
  if (tag === 'NumberInput' || tag === 'Slider') return acceptsNumber(tag, value, p);
  if (byteLength(JSON.stringify(value)) > 4096) return false;
  if (p.options) return typeof value === 'string' ? p.options.includes(value) :
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < p.options.length;
  if (p.checked !== undefined) return typeof value === 'boolean';
  return tag === 'TextInput' && text(value);
}

export type QueuedInput = Input & { frame: Frame; node: ElementNode; key?: string };

// Callback indices belong to one frame. A repeated JSX site is only identifiable
// within its view and the keyed rows containing it. Never guess by sibling order.
function controlsAtSite(frame: Frame, target: ElementNode) {
  const controls = new Map<string, ElementNode | null>();
  const path: (string | number | undefined)[] = [];
  function visit(node: ElementNode) {
    path.push(node.props.key);
    if (node.site === target.site && node.tag === target.tag) {
      const address = JSON.stringify(path);
      controls.set(address, controls.has(address) ? null : node);
    }
    for (const child of node.children) if (typeof child === 'object') visit(child);
    path.pop();
  }
  for (const view of frame.views) {
    path[0] = view.key;
    visit(view.node);
  }
  return controls;
}

export function resolveInput(frame: Frame, event: QueuedInput): Input | undefined {
  const { node, handler, value, key } = event;
  if (frame === event.frame) return { handler, value };
  if (node.site === undefined) return;
  const address = [...controlsAtSite(event.frame, node)].find(([, item]) => item === node)?.[0];
  if (!address) return;
  const current = controlsAtSite(frame, node).get(address);
  if (!current) return;
  const { onChange, onSelect, onClick } = current.props;
  if (node.props.onChange === handler) {
    if (onChange !== undefined && key === frame.bindings[onChange] && accepts(current, value)) return { handler: onChange, value };
  } else if (node.props.onSelect === handler) {
    // An index in another dataset could select an unrelated record.
    if (onSelect !== undefined && JSON.stringify(current.props.data) === JSON.stringify(node.props.data)) return { handler: onSelect, value };
  } else if (onClick !== undefined) return { handler: onClick, value };
}

function assert(ok: unknown): asserts ok {
  if (!ok) throw Error('invalid frame');
}

export function validateFrame(frame: Frame, resources: ResourceMap) {
  assert(byteLength(JSON.stringify(frame)) <= 262144 && byteLength(JSON.stringify(frame.state)) <= 32768);
  assert(frame.views.length <= 16 && Number.isInteger(frame.fps) && frame.fps >= 0 && frame.fps <= 30);
  const keys = new Set<string>();
  let points = 0;
  let nodes = 0;
  function check(node: ElementNode, depth: number, parent?: string) {
    const drawing = parent === 'Diagram' || parent === 'Group';
    const { tag, props: p, children } = node;
    assert(++nodes <= 600 && depth <= 24 && Object.hasOwn(catalog, tag) && Array.isArray(children));
    assert(drawing === ['Line', 'Path', 'Group', 'Label', 'Circle'].includes(tag));
    const allowed = catalog[tag];
    if (node.site !== undefined) assert(Number.isSafeInteger(node.site) && node.site >= 0 && node.site < 65536);
    for (const [key, v] of Object.entries(p)) {
      assert(key === 'key' ? text(v) || number(v) : Object.hasOwn(allowed, key) && allowed[key](v));
    }
    if (tag === 'Tabs' && p.onChange === undefined) {
      assert(p.options && children.length === p.options.length && accepts(node, p.value ?? 0));
    } else if (allowed.onChange) {
      assert(p.onChange !== undefined && (!allowed.options || p.options));
      assert(accepts(node, p.checked ?? p.value!));
    }
    assert((tag === 'StepsItem') === (parent === 'Steps') && (tag === 'AccordionItem') === (parent === 'Accordion'));
    if (['CardHeader', 'StepsItem', 'AccordionItem'].includes(tag)) assert(p.title);
    if (tag === 'Callout') assert(p.title || children.length);
    if (tag.startsWith('MetricIndicator')) assert(p.value !== undefined);
    if (tag === 'Slider') assert(p.min !== undefined && p.max !== undefined);
    if (tag === 'Image') assert(p.target && resources.images?.some(image => image.ref === p.target));
    if (tag === 'Compose') assert(p.text && byteLength(p.text) <= 4096);
    if (tag === 'SendMessage') assert(p.label?.trim() && p.text !== undefined && byteLength(p.text) <= 4096);
    if (tag === 'Button') assert(p.onClick !== undefined);
    if (tag === 'Progress') assert(number(p.value) && (p.max ?? 100) > 0);
    if (tag === 'Diagram') assert((p.width ?? 320) > 0 && (p.height ?? 200) > 0);
    if (allowed.data) {
      assert(p.data && (points += p.data.length * (p.series?.length ?? 1)) <= 4000);
      if (tag !== 'Table') {
        const x = String(p.x);
        const series = p.series ?? [String(p.y)];
        assert(p.x && !!p.y !== !!p.series && !series.includes(x));
        assert(p.data.every(row => (number(row[x]) || text(row[x])) && series.every(key => number(row[key]))));
      }
    }
    const layout = ['Stack', 'Row', 'Card', 'Grid', 'Tabs', 'Diagram', 'Group', 'Steps', 'StepsItem',
      'Accordion', 'AccordionItem'].includes(tag);
    const siblings = new Set<Scalar>();
    for (const child of children) {
      if (typeof child === 'object') {
        assert(layout);
        if (child.props.key !== undefined) {
          assert(!siblings.has(child.props.key));
          siblings.add(child.props.key);
        }
        check(child, depth + 1, tag);
      } else assert((text(child) || number(child)) && (['Text', 'Badge', 'Label', 'Button', 'Callout'].includes(tag) ||
        (layout && !['Diagram', 'Group', 'Steps', 'Accordion'].includes(tag))));
    }
  }
  for (const { key, node } of frame.views) {
    assert(canUseKey(key) && !keys.has(key));
    keys.add(key);
    check(node, 1);
  }
  for (const key of Object.keys(frame.state)) assert(canUseKey(key));
  for (const key of Object.values(frame.bindings)) assert(typeof key === 'string' && canUseKey(key));
  return frame;
}
