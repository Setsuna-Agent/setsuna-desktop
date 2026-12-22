import { validAvailability, validTime } from './availability.js';
import type { AvailabilitySlot, DateRange } from '@setsuna-desktop/renderer-ui';
import { byteLength, canUseKey } from '../../contracts/format.js';
import { chartData, charts, handler, isChart, number, table, text, validDate, type DataProps, type Row, type Scalar } from './data.js';
import { acceptsNumber, acceptsRating } from '../../contracts/numeric-input.js';

export type { Scalar } from './data.js';
export type CellEdit = { row: number; column: string; value: Scalar };
type FieldValue = Scalar | string[] | AvailabilitySlot[] | DateRange | null;
export type InputValue = FieldValue | CellEdit;
export const callbacks = ['onClick', 'onChange', 'onSelect', 'onSubmit'];
export type ResourceMap = Record<string, Record<string, Scalar | null>[]>;
export type Input = { handler: number; value: InputValue };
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
export type Props = DataProps & {
  className?: string; dates?: string[]; ratio?: number; totalPages?: number; sortable?: boolean; pageSize?: number;
  key?: string | number; label?: string; text?: string; target?: string;
  title?: string; subtitle?: string; subtext?: string; previousValue?: string;
  columns?: number; gap?: number; ordered?: boolean; value?: FieldValue; min?: number; max?: number; step?: number;
  checked?: boolean; options?: string[];
  x1?: number; x2?: number; y1?: number; y2?: number;
  width?: number; r?: number; d?: string; color?: string; fill?: string;
  icon?: string; name?: string; descriptions?: string[]; targets?: string[];
  onClick?: number; onChange?: number; onSelect?: number; onSubmit?: number;
};
export type Reply = { type: 'ready' | 'pending' | 'failed' } | { type: 'frame'; frame: Frame; committed: string };
const coord = (x: unknown) => number(x) && Math.abs(x) <= 10000;
const color = (x: unknown) => text(x) && /^(?:#[\da-f]{6}|none|currentColor)$/i.test(x);
const choices = (x: unknown): x is string[] => Array.isArray(x) && x.length > 0 && x.length <= 100 && x.every(text);
export const isTone = (v: unknown): v is 'neutral' | 'success' | 'info' | 'warning' | 'danger' =>
  text(v) && ['neutral', 'success', 'info', 'warning', 'danger'].includes(v);
const metricValue = (x: unknown) => text(x) || number(x);
const metric = { value: metricValue, subtext: text };
const range = { label: text, value: number, min: number, max: number, step: number, onChange: handler };
const select = { label: text, value: metricValue, options: choices, onChange: handler };
const multi = { label: text, value: (v: unknown) => Array.isArray(v) && v.length <= 100 && v.every(text),
  options: choices, onChange: handler };
const pageCount = (v: unknown) => number(v) && Number.isInteger(v) && v > 0 && v <= 1000000;
const hex = (v: unknown) => text(v) && /^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(v);
const input = { label: text, value: text, onChange: handler };
const toggle = { label: text, checked: (v: unknown) => typeof v === 'boolean', onChange: handler };
const group = { gap: (v: unknown) => number(v) && v >= 0 && v <= 32 };
const grid = { ...group, columns: (v: unknown) => number(v) && Number.isInteger(v) && v > 0 && v <= 6 };
const heading = { title: text, subtitle: text };
const callout = { title: text, variant: isTone };
const image = { target: text, label: text };
const imageText = { ...image, ...heading };
const icon = (v: unknown) => text(v) && /^[a-z][a-z0-9-]{0,31}$/.test(v);
const shape = { color, fill: color, onClick: handler };
export const catalog: Record<string, Record<string, (v: unknown) => boolean>> = {
  Combobox: select, DropdownMenu: select, CommandPalette: select, ReactionPicker: { ...select, value: v => v === null || text(v) }, Breadcrumb: select, FileTree: select,
  Timeline: { ...select, dates: choices, descriptions: choices }, PreviewRail: { ...select, descriptions: choices },
  ColorPicker: { ...input, value: hex }, AdaptiveStepper: range,
  Pagination: { label: text, value: pageCount, totalPages: pageCount, onChange: handler },
  SortableList: { label: text, value: choices, onChange: handler }, TodoList: multi,
  AvailabilityScheduler: { label: text, value: validAvailability, onChange: handler },
  AvatarGroup: { label: text, options: choices }, BeforeAfterSlider: { label: text, targets: choices },
  AspectRatio: { ratio: v => number(v) && v >= 0.05 && v <= 20 }, Drawer: { label: text, title: text }, Masonry: grid,
  Stack: group, Row: group, Grid: grid, Card: group, CardHeader: heading, CardContent: group, CardFooter: {},
  SnippetCardBlock: grid, SnippetCardItem: heading, OverviewCardBlock: grid, OverviewCardItem: heading,
  ContextCardBlock: grid, ContextCardItem: heading, CompositeCardBlock: grid, CompositeCardItem: group,
  VisualCardBlock: grid, VisualCardItem: imageText,
  InlineHeader: heading, BoldText: {}, Caption: {}, KeyValue: { label: text, value: metricValue },
  ListBlock: { ordered: (v: unknown) => typeof v === 'boolean' }, EntityList: {}, ListItem: { ...heading, icon },
  Avatar: { label: text }, Tooltip: { label: text }, Popover: { label: text }, CodeBlock: { label: text }, MarkDownRenderer: {},
  Callout: callout, TextCallout: callout, Separator: {}, Icon: { name: icon, label: text }, IconText: { ...heading, icon },
  TagBlock: {}, Buttons: {}, IconButton: { label: text, icon, onClick: handler },
  Carousel: { label: text }, Modal: { label: text, title: text },
  Form: { label: text, onSubmit: handler }, FormControl: { label: text }, EditableTable: { data: table, onChange: handler },
  Steps: {}, StepsItem: { title: text }, Accordion: {}, AccordionItem: { title: text },
  MetricIndicatorInline: metric, MetricIndicatorWithStrikethrough: { ...metric, previousValue: text },
  Tabs: select, Text: {}, Badge: { variant: isTone }, Table: { data: table, onSelect: handler,
    sortable: v => typeof v === 'boolean', pageSize: v => pageCount(v) && Number(v) <= 4000 }, Progress: { value: number, max: number, label: text },
  Button: { label: text, onClick: handler }, Slider: range, NumberInput: range,
  TextInput: input, TextArea: input, DatePicker: input, DateRangePicker: { ...input, value: validDateRange }, TimeInput: input,
  Toggle: toggle, Checkbox: toggle, Select: select, RadioGroup: select, SegmentedControl: select, WheelPicker: select,
  MultiSelect: multi, CheckBoxGroup: multi, SwitchGroup: multi, Chips: multi,
  OptionCards: { ...select, descriptions: choices }, StarRating: { label: text, value: number, max: number, onChange: handler },
  ...charts,
  Diagram: { width: coord, height: coord, label: text }, Group: {},
  Line: { x1: coord, y1: coord, x2: coord, y2: coord, ...shape },
  Path: { d: v => text(v) && /^[MLHVCSQTAZmlhvcsqtaz0-9.,+ \n-]+$/.test(v) &&
    (v.match(/[+-]?[\d.]+/g) ?? []).every(n => coord(Number(n))), ...shape },
  Circle: { x: coord, y: coord, r: coord, ...shape }, Label: { x: coord, y: coord, ...shape },
  Image: image, ImageBlock: image, ImageGallery: { targets: choices }, ImageText: imageText, ImageTextLarge: imageText,
  Compose: { text }, SendMessage: { label: text, text },
};

// One renderer for each family. The block/item contract also prevents orphaned
// list items and mismatched card layouts in either execution path.
export const cardBlocks: Record<string, string> = {
  SnippetCardBlock: 'SnippetCardItem', OverviewCardBlock: 'OverviewCardItem', ContextCardBlock: 'ContextCardItem',
  CompositeCardBlock: 'CompositeCardItem', VisualCardBlock: 'VisualCardItem',
};
const itemGroups: Record<string, string[]> = {
  ...Object.fromEntries(Object.entries(cardBlocks).map(([block, item]) => [block, [item]])),
  Steps: ['StepsItem'], Accordion: ['AccordionItem'], ListBlock: ['ListItem'], EntityList: ['ListItem'],
  TagBlock: ['Badge'], Buttons: ['Button', 'IconButton', 'Compose', 'SendMessage'],
};
const items = new Set([...Object.values(cardBlocks), 'ListItem', 'StepsItem', 'AccordionItem']);
const containers = new Set(['Stack', 'Row', 'Card', 'CardContent', 'CardFooter', 'Grid', 'Tabs', 'Diagram', 'Group',
  'Form', 'FormControl', 'Modal', 'Drawer', 'AspectRatio', 'Masonry', 'PreviewRail', 'Carousel', ...items, ...Object.keys(itemGroups)]);
const textOnly = new Set(['Text', 'BoldText', 'Caption', 'Badge', 'Label', 'Button', 'Callout', 'TextCallout',
  'Tooltip', 'Popover', 'CodeBlock', 'MarkDownRenderer']);
const multiple = new Set(['TodoList', 'CheckBoxGroup', 'SwitchGroup', 'MultiSelect', 'Chips']);
const localSelection = new Set(['Tabs', 'Timeline', 'PreviewRail', 'FileTree', 'Breadcrumb']);
const labeled = new Set(['Combobox', 'ColorPicker', 'AdaptiveStepper', 'CommandPalette', 'DropdownMenu',
  'AvailabilityScheduler', 'SortableList', 'ReactionPicker', 'KeyValue', 'Avatar', 'Tooltip', 'Popover', 'RadioGroup', 'SegmentedControl', 'WheelPicker',
  'Checkbox', 'StarRating', 'DatePicker', 'DateRangePicker', 'TimeInput', 'TextArea', 'Form', 'IconButton', 'OptionCards', ...multiple]);

function validDateRange(value: unknown): value is DateRange | null {
  if (value === null) return true;
  if (!value || typeof value !== 'object' || !('from' in value) || !('to' in value) || Object.keys(value).length !== 2) return false;
  return text(value.from) && validDate(value.from) && text(value.to) && validDate(value.to) && value.from <= value.to;
}

function isCellEdit(value: InputValue): value is CellEdit {
  return !!value && typeof value === 'object' && 'row' in value;
}

export function accepts({ tag, props: p }: ElementNode, value: InputValue) {
  if (tag === 'NumberInput' || tag === 'Slider' || tag === 'AdaptiveStepper') return acceptsNumber(tag, value, p);
  if (byteLength(JSON.stringify(value)) > 4096) return false;
  if (tag === 'EditableTable') {
    if (!isCellEdit(value)) return false;
    const row = p.data?.[value.row] as Row | undefined;
    return Number.isInteger(value.row) && !!row && Object.hasOwn(row, value.column) &&
      typeof value.value === typeof row[value.column] && (text(value.value) || number(value.value) || typeof value.value === 'boolean');
  }
  if (tag === 'ReactionPicker') return value === null || text(value) && !!p.options?.includes(value);
  if (tag === 'ColorPicker') return hex(value);
  if (tag === 'Pagination') return pageCount(value) && Number(value) <= (p.totalPages ?? 0);
  if (tag === 'AvailabilityScheduler') return validAvailability(value);
  if (tag === 'SortableList') {
    const items = p.value;
    return choices(value) && choices(items) && items.length === value.length && new Set(value).size === value.length &&
      value.every(option => option.trim() && items.includes(option));
  }
  if (tag === 'StarRating') return acceptsRating(value, p.max);
  if (tag === 'DatePicker') return text(value) && (!value || validDate(value));
  if (tag === 'DateRangePicker') return validDateRange(value);
  if (tag === 'TimeInput') return value === '' || validTime(value);
  if (multiple.has(tag)) return Array.isArray(value) && value.every(text) &&
    new Set(value).size === value.length && value.every(option => p.options?.includes(option));
  if (p.options) return typeof value === 'string' ? p.options.includes(value) :
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < p.options.length;
  if (p.checked !== undefined) return typeof value === 'boolean';
  return (tag === 'TextInput' || tag === 'TextArea') && text(value);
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
  const { onChange, onSelect, onClick, onSubmit } = current.props;
  if (node.props.onSubmit === handler && onSubmit !== undefined) return { handler: onSubmit, value };
  if (node.props.onChange === handler) {
    if (node.tag === 'EditableTable' && isCellEdit(value) &&
      JSON.stringify(node.props.data?.[value.row]) !== JSON.stringify(current.props.data?.[value.row])) return;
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
  function check(node: ElementNode, depth: number, parent?: string, insideForm = false) {
    const drawing = parent === 'Diagram' || parent === 'Group';
    const { tag, props: p, children } = node;
    assert(++nodes <= 600 && depth <= 24 && Object.hasOwn(catalog, tag) && Array.isArray(children));
    if (tag === 'Label') {
      if (!drawing) assert(Object.keys(p).every(key => key === 'key' || key === 'className'));
    } else assert(drawing === ['Line', 'Path', 'Group', 'Circle'].includes(tag));
    const allowed = catalog[tag];
    if (node.site !== undefined) assert(Number.isSafeInteger(node.site) && node.site >= 0 && node.site < 65536);
    for (const [key, v] of Object.entries(p)) {
      // A conditional utility string can be absent or false. Discard unusable
      // styling without losing the component or its event handlers.
      if (key === 'className') {
        if (!text(v)) delete p.className;
      } else assert(key === 'key' ? text(v) || number(v) : Object.hasOwn(allowed, key) && allowed[key](v));
    }
    if (multiple.has(tag) || tag === 'ReactionPicker') {
      assert(p.options && new Set(p.options).size === p.options.length && p.options.every(option => option.trim()));
    }
    if (tag === 'AvatarGroup') assert(p.options);
    if (tag === 'FileTree') {
      assert(p.options && new Set(p.options).size === p.options.length);
      for (const path of p.options) {
        const parts = path.split('/');
        assert(parts.length <= 24 && parts.every(part => part.trim() && part !== '.' && part !== '..'));
        assert(!p.options.some(other => other.startsWith(path + '/')));
      }
    }
    if (tag === 'BeforeAfterSlider') assert(p.targets?.length === 2);
    if (tag === 'Timeline') assert(p.dates && p.dates.length === p.options?.length && p.dates.every(validDate));
    if (tag === 'PreviewRail' || tag === 'Tabs' && p.onChange === undefined) assert(children.length === p.options?.length);
    if (p.descriptions) assert(p.descriptions.length === p.options?.length);
    if (tag === 'EditableTable') {
      assert(p.onChange !== undefined && p.data);
      const rows = p.data as Row[];
      const columns = Object.keys(rows[0] ?? {});
      assert(rows.length * columns.length <= 400 && rows.every(row =>
        Object.keys(row).length === columns.length && columns.every(key => Object.hasOwn(row, key) && row[key] !== null)));
    } else if (localSelection.has(tag) && p.onChange === undefined) {
      assert(p.options && accepts(node, p.value ?? 0));
    } else if (tag === 'StarRating' && p.onChange === undefined) {
      assert(accepts(node, p.value!));
    } else if (allowed.onChange) {
      assert(p.onChange !== undefined && (!allowed.options || p.options));
      assert(accepts(node, p.checked ?? p.value!));
    }
    const expected = parent && itemGroups[parent];
    if (expected) assert(expected.includes(tag));
    else assert(!items.has(tag));
    if (labeled.has(tag)) assert(p.label?.trim());
    if (tag === 'Form') assert(!insideForm && p.onSubmit !== undefined);
    if (tag === 'Icon') assert(p.name);
    if (tag === 'IconButton' || tag === 'IconText') assert(p.icon);
    if (['Carousel', 'Drawer', 'AspectRatio', 'Masonry'].includes(tag)) assert(children.length);
    if (tag === 'KeyValue') assert(p.value !== undefined);
    if (tag === 'Tooltip' || tag === 'Popover') assert(children.length);
    if (['CardHeader', 'InlineHeader', 'StepsItem', 'AccordionItem', 'Modal', 'Drawer', 'IconText', 'ImageText', 'ImageTextLarge',
      'SnippetCardItem', 'OverviewCardItem', 'ContextCardItem', 'VisualCardItem'].includes(tag)) assert(p.title);
    if (tag === 'Callout' || tag === 'TextCallout') assert(p.title || children.length);
    if (tag.startsWith('MetricIndicator')) assert(p.value !== undefined);
    if (tag === 'Slider' || tag === 'AdaptiveStepper') assert(p.min !== undefined && p.max !== undefined);
    if (allowed.target || allowed.targets) {
      const refs = p.targets ?? [p.target];
      assert(refs.length === new Set(refs).size && refs.every(ref => ref && resources.images?.some(image => image.ref === ref)));
    }
    if (tag === 'Compose') assert(p.text && byteLength(p.text) <= 4096);
    if (tag === 'SendMessage') assert(p.label?.trim() && p.text !== undefined && byteLength(p.text) <= 4096);
    if (tag === 'Button' || tag === 'IconButton') assert(p.onClick !== undefined);
    if (tag === 'Progress') assert(number(p.value) && (p.max ?? 100) > 0);
    if (tag === 'Diagram') assert((p.width ?? 320) > 0 && (p.height ?? 200) > 0);
    if (allowed.data) {
      assert(p.data);
      if (isChart(tag)) {
        assert(p.onSelect === undefined || p.onClick === undefined);
        const { rows, series } = chartData(tag, p);
        points += rows.length * series.length;
      } else points += p.data.length;
      assert(points <= 4000);
    }
    const layout = containers.has(tag);
    const siblings = new Set<Scalar>();
    for (const child of children) {
      if (typeof child === 'object') {
        assert(layout);
        if (child.props.key !== undefined) {
          assert(!siblings.has(child.props.key));
          siblings.add(child.props.key);
        }
        check(child, depth + 1, tag, insideForm || tag === 'Form');
      } else assert((text(child) || number(child)) && (textOnly.has(tag) ||
        (layout && !itemGroups[tag] && !['Diagram', 'Group'].includes(tag))));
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
