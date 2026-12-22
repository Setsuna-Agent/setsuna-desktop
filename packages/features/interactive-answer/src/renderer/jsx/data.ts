export type Scalar = string | number | boolean;
export type Row = Record<string, Scalar | null>;
type Dataset = { name: string; data: Row[] };

export type DataProps = {
  sourceKey?: string; targetKey?: string;
  data?: Row[] | Dataset[]; categoryKey?: string; dataKey?: string; series?: string[];
  x?: string | number; y?: string | number; xAxisDataKey?: string; yAxisDataKey?: string;
  height?: number; customPalette?: string[]; legend?: boolean; grid?: boolean; showYAxis?: boolean;
  orientation?: 'horizontal' | 'vertical'; variant?: string; showDots?: boolean; stacked?: boolean;
  gridShape?: 'circle' | 'polygon'; condensed?: boolean;
};

export const number = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e15;
export const text = (x: unknown): x is string => typeof x === 'string' && x.length <= 4096;
export const handler = (x: unknown) => number(x) && Number.isInteger(x) && x >= 0 && x < 1000;
const column = (x: unknown) => text(x) && /^[\p{L}\p{N}_ .()（）%/-]{1,64}$/u.test(x) &&
  !['__proto__', 'prototype', 'constructor'].includes(x);
export const table = (x: unknown): x is Row[] => Array.isArray(x) && x.length <= 4000 && x.every(row =>
  row && typeof row === 'object' && !Array.isArray(row) && Object.keys(row).length <= 32 &&
  Object.entries(row).every(([k, v]) => column(k) && (text(v) || number(v) || typeof v === 'boolean' || v === null)));
const datasets = (x: unknown): x is Dataset[] => Array.isArray(x) && x.length <= 8 &&
  x.every(group => group && text(group.name) && table(group.data)) && new Set(x.map(group => group.name)).size === x.length;
const flag = (v: unknown) => typeof v === 'boolean';
const choice = (...values: string[]) => (v: unknown) => text(v) && values.includes(v);
const common = {
  label: text, height: (v: unknown) => number(v) && v >= 48 && v <= 800, legend: flag,
  customPalette: (v: unknown) => Array.isArray(v) && v.length > 0 && v.length <= 32 &&
    v.every(c => text(c) && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(c)),
  onSelect: handler, onClick: handler,
};
const chart = { ...common, data: table, categoryKey: column, dataKey: column, x: column, y: column };
const axes = { grid: flag, showYAxis: flag, condensed: flag };
const multi = { ...chart, series: (v: unknown) => Array.isArray(v) && v.length > 0 && v.length <= 8 &&
  v.every(column) && new Set(v).size === v.length };
const bar = { ...multi, ...axes, variant: choice('grouped', 'stacked') };
const line = { ...multi, ...axes, variant: choice('linear', 'natural', 'step'), showDots: flag };

export const charts = {
  Sparkline: { ...chart, variant: line.variant, showDots: flag }, HeatCalendar: chart, Funnel: chart, Treemap: chart,
  Sankey: { ...common, data: table, sourceKey: column, targetKey: column, dataKey: column },
  BarChart: { ...bar, orientation: choice('vertical', 'horizontal') }, HorizontalBarChart: bar,
  LineChart: line, AreaChart: { ...line, stacked: flag },
  RadarChart: { ...multi, variant: choice('line', 'area'), gridShape: choice('circle', 'polygon') },
  PieChart: { ...chart, variant: choice('pie', 'donut') },
  RadialChart: { ...chart, variant: choice('circular', 'semiCircular'), grid: flag },
  SegmentedBar: chart, Scatter: { ...chart, ...axes },
  ScatterChart: { ...common, ...axes, data: datasets, xAxisDataKey: column, yAxisDataKey: column },
};

export type ChartTag = keyof typeof charts;
export const isChart = (tag: string): tag is ChartTag => Object.hasOwn(charts, tag);

export function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(day.valueOf()) && day.toISOString().startsWith(value);
}

// Sankey requires a directed acyclic graph. Reject cycles before the layout
// runs, including disconnected components and self-links.
function validateFlows(rows: Row[], source: string, target: string, measure: string) {
  const edges = new Map<string, string[]>();
  const degree = new Map<string, number>();
  for (const row of rows) {
    const a = row[source], b = row[target], amount = row[measure];
    if (!text(a) || !a.trim() || !text(b) || !b.trim() || !number(amount) || amount <= 0) throw Error('flow');
    const next = edges.get(a) ?? [];
    next.push(b);
    edges.set(a, next);
    if (!degree.has(a)) degree.set(a, 0);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  }
  const queue = [...degree.keys()].filter(node => !degree.get(node));
  for (const node of queue) {
    for (const dest of edges.get(node) ?? []) {
      const count = degree.get(dest)! - 1;
      degree.set(dest, count);
      if (!count) queue.push(dest);
    }
  }
  if (queue.length !== degree.size) throw Error('cycle');
}

// Resolve columns before counting points. Inferred series have the same limits
// as explicit ones, including in quick previews that never start a worker.
export function chartData(tag: ChartTag, p: DataProps) {
  const grouped = tag === 'ScatterChart';
  const groups = grouped ? p.data as Dataset[] : undefined;
  const rows = groups ? groups.flatMap(group => group.data) : p.data as Row[];
  if (tag === 'Sankey') {
    const category = p.sourceKey ?? 'source';
    const measure = p.dataKey ?? 'value';
    validateFlows(rows, category, p.targetKey ?? 'target', measure);
    return { rows, category, series: [measure], groups };
  }
  const category = grouped ? p.xAxisDataKey ?? 'x' : String(p.categoryKey ?? p.x ?? '');
  const measure = grouped ? p.yAxisDataKey ?? 'y' : p.dataKey ?? p.y;
  if (!category || (p.x && p.categoryKey) || (p.y && p.dataKey) || (measure && p.series)) throw Error('chart columns');
  if (!measure && !('series' in charts[tag])) throw Error('chart measure');
  const series = p.series ?? (measure ? [String(measure)] : Object.keys(rows[0] ?? {})
    .filter(key => key !== category && rows.every(row => number(row[key]))));
  if (series.length > 8 || series.includes(category) || (!series.length && rows.length) ||
      !rows.every(row => (number(row[category]) || (!grouped && tag !== 'Scatter' && text(row[category]))) &&
        series.every(key => number(row[key])))) throw Error('chart data');
  if (tag === 'HeatCalendar' && rows.length) {
    const days = rows.map(row => String(row[category]));
    if (!days.every(validDate) || new Set(days).size !== days.length) throw Error('calendar dates');
    const times = days.map(day => Date.parse(day));
    if (Math.max(...times) - Math.min(...times) > 365 * 86400000) throw Error('calendar range');
  }
  if ((tag === 'Treemap' || tag === 'Funnel') && rows.some(row => Number(row[series[0]]) < 0)) throw Error('negative area');
  return { rows, category, series, groups };
}
