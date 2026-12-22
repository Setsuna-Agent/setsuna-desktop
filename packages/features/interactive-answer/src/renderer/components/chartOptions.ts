import type { EChartsOption } from 'echarts';
import { color, graphic, type ECElementEvent } from 'echarts/core';
import type { chartData, ChartTag } from '../jsx/data.js';
import type { Props } from '../jsx/protocol.js';

type Plot = ReturnType<typeof chartData>;
const blues = ['#0d47a1', '#1565c0', '#1976d2', '#1e88e5', '#2196f3', '#42a5f5', '#64b5f6', '#90caf9', '#bbdefb'];

// Spread small comparisons across the middle of the ramp. Dark surfaces
// use the next lighter shade and avoid the deepest blue altogether.
function chartPalette(count: number, dark: boolean) {
  if (count <= 1) return [dark ? '#64b5f6' : '#42a5f5'];
  const size = Math.min(count, 8);
  const end = dark ? 8 : 7;
  const span = Math.max(4, size - 1);
  return Array.from({ length: size }, (_, i) => blues[end - span + Math.round(i * span / (size - 1))]);
}

function areaFill(hue: string) {
  return new graphic.LinearGradient(0, 0, 0, 1, [
    { offset: 0, color: color.modifyAlpha(hue, 0.6) },
    { offset: 0.95, color: color.modifyAlpha(hue, 0) },
  ]);
}

export function chartOptions(tag: ChartTag, p: Props, plot: Plot, style: CSSStyleDeclaration, dark: boolean): EChartsOption {
  const { category, series, rows, groups } = plot;
  const categories = rows.map(row => String(row[category]));
  const values = (key: string) => rows.map(row => Number(row[key]));
  const categorical = ['PieChart', 'RadialChart', 'SegmentedBar'].includes(tag);
  const count = categorical || ['Treemap', 'Funnel', 'Sankey', 'HeatCalendar'].includes(tag)
    ? rows.length : (groups ?? series).length;
  const colors = p.customPalette ?? chartPalette(count, dark);
  const legend = p.legend ?? (categorical || (groups ?? series).length > 1);
  const token = (name: string) => style.getPropertyValue(`--app-${name}`).trim();
  const muted = token('text-muted') || style.color;
  const surface = token('surface') || (dark ? '#202020' : '#fff');
  const guide = { color: token('border-strong') || muted, opacity: 0.55 };
  const splitLine = { show: p.grid !== false, lineStyle: { ...guide, type: [3, 3] } };
  const common: EChartsOption = {
    animation: false, backgroundColor: 'transparent',
    color: colors,
    textStyle: { fontFamily: style.fontFamily, color: style.color },
    legend: { show: legend, type: 'scroll', bottom: 0, icon: 'circle', itemWidth: 8, itemHeight: 8,
      itemGap: 16, textStyle: { color: muted } },
    // The SVG viewport can be shorter than the tooltip. Let ECharts position
    // and escape its own content outside the plot, including in compact cards.
    tooltip: { renderMode: 'html', appendTo: 'body', confine: false, backgroundColor: surface,
      triggerOn: 'mousemove', hideDelay: 0, transitionDuration: 0,
      textStyle: { color: style.color, fontSize: 12 }, axisPointer: { lineStyle: guide } },
  };
  const bottom = legend ? 36 : 8;
  if (tag === 'Sparkline') return {
    ...common, grid: { left: 4, right: 4, top: 5, bottom: legend ? bottom : 4 },
    xAxis: { type: 'category', data: categories, show: false, boundaryGap: false },
    yAxis: { type: 'value', scale: true, show: false },
    tooltip: { ...common.tooltip, trigger: 'axis' },
    series: [{ type: 'line', name: series[0], data: values(series[0]), showSymbol: p.showDots ?? (rows.length === 1 || p.onSelect !== undefined),
      smooth: p.variant !== 'linear' && p.variant !== 'step', step: p.variant === 'step' ? 'middle' : false,
      areaStyle: { color: areaFill(colors[0]) } }],
  };
  if (tag === 'HeatCalendar') {
    const dates = [...categories].sort();
    const data = values(series[0]);
    return {
      ...common, legend: { show: false },
      calendar: { range: [dates[0], dates[dates.length - 1]], top: 26, left: 32, right: 4, bottom,
        cellSize: ['auto', 'auto'], splitLine: { show: false }, yearLabel: { show: false },
        dayLabel: { color: muted, firstDay: 1 }, monthLabel: { color: muted },
        itemStyle: { color: token('surface-muted') || 'transparent', borderColor: surface, borderWidth: 2 } },
      visualMap: { min: Math.min(0, ...data), max: Math.max(1, ...data), show: legend, orient: 'horizontal',
        left: 'center', bottom: 0, textStyle: { color: muted }, dimension: 1,
        inRange: { color: [surface, ...(p.customPalette ?? [...colors].reverse())] } },
      series: [{ type: 'heatmap', coordinateSystem: 'calendar', name: series[0],
        data: data.map((value, i) => [categories[i], value]) }],
    };
  }
  if (tag === 'Sankey') {
    const links = rows.map((row, i) => ({ source: categories[i], target: String(row[p.targetKey ?? 'target']),
      value: Number(row[series[0]]) }));
    const names = new Set(links.flatMap(link => [link.source, link.target]));
    return { ...common, series: [{ type: 'sankey', data: [...names].map(name => ({ name })), links, bottom,
      top: 8, left: 8, right: '18%', draggable: false, nodeWidth: 12, label: { color: muted },
      emphasis: { focus: 'adjacency' }, lineStyle: { color: 'gradient', curveness: 0.5, opacity: 0.4 } }] };
  }
  if (tag === 'Funnel' || tag === 'Treemap') {
    const data = values(series[0]).map((value, i) => ({ name: categories[i], value, rowIndex: i }));
    return { ...common, series: [tag === 'Funnel'
      ? { type: 'funnel', data, top: 8, bottom, gap: 3, minSize: '12%', label: { position: 'inside' } }
      : { type: 'treemap', data, top: 4, bottom, left: 0, right: 0, roam: false, nodeClick: false,
        breadcrumb: { show: false }, itemStyle: { borderColor: surface, gapWidth: 2 } }] };
  }
  if (tag === 'PieChart') return {
    ...common,
    series: [{ type: 'pie', bottom, radius: [p.variant === 'donut' ? '42%' : 0, '72%'],
      itemStyle: { borderColor: surface, borderWidth: 2 }, label: { color: muted },
      data: values(series[0]).map((value, i) => ({ value, name: categories[i] })) }],
  };
  if (tag === 'RadarChart') return {
    ...common,
    radar: { shape: p.gridShape, radius: legend ? '58%' : '68%', axisName: { color: muted },
      splitArea: { show: false }, splitLine, axisLine: { lineStyle: guide },
      indicator: categories.map(name => ({ name })) },
    series: [{ type: 'radar', symbol: 'circle', symbolSize: 6, areaStyle: p.variant === 'area' ? { opacity: 0.2 } : undefined,
      data: series.map(name => ({ name, value: values(name) })) }],
  };
  if (tag === 'RadialChart') {
    const half = p.variant === 'semiCircular';
    const data = values(series[0]);
    return {
      ...common,
      polar: { center: ['50%', half ? '70%' : '44%'], radius: ['12%', half ? '100%' : '78%'] },
      radiusAxis: { type: 'category', data: categories, show: false },
      angleAxis: { show: false, min: 0, max: Math.max(1, ...data), startAngle: half ? 180 : 90, endAngle: half ? 0 : -270 },
      series: data.map((value, i) => ({
        name: categories[i], type: 'bar', coordinateSystem: 'polar', barGap: '-100%', roundCap: true,
        showBackground: p.grid !== false, backgroundStyle: { color: token('surface-muted') }, data: [[i, value]],
      })),
    };
  }
  if (tag === 'SegmentedBar') return {
    ...common,
    grid: { left: 0, right: 0, top: 0, bottom },
    xAxis: { type: 'value', show: false }, yAxis: { type: 'category', data: [''], show: false },
    series: values(series[0]).map((value, i) => ({ type: 'bar', stack: 'parts', name: categories[i], data: [value] })),
  };

  // Keep tick labels inside the plot bounds so the legend has its own row.
  const grid: EChartsOption['grid'] = {
    left: 8, right: 12, top: 14, bottom, outerBoundsMode: legend ? 'same' : 'auto',
  };
  const axis = { axisLabel: { color: muted, hideOverlap: true }, axisTick: { show: false }, axisLine: { lineStyle: guide } };
  const valueAxis = { ...axis, type: 'value' as const, splitLine };
  if (tag === 'Scatter' || groups) return {
    ...common, grid, xAxis: valueAxis, yAxis: { ...valueAxis, show: p.showYAxis !== false },
    series: (groups ?? [{ name: p.label ?? series[0], data: rows }]).map(({ name, data }) => ({
      name, type: 'scatter', symbolSize: 8, itemStyle: { opacity: 0.85 },
      data: data.map(row => [Number(row[category]), Number(row[series[0]])]),
    })),
  };

  const horizontal = tag === 'HorizontalBarChart' || p.orientation === 'horizontal';
  const bar = horizontal || tag === 'BarChart';
  const categoryAxis = { ...axis, type: 'category' as const, data: categories, boundaryGap: bar, inverse: horizontal };
  return {
    ...common, grid,
    tooltip: { ...common.tooltip, trigger: 'axis' },
    xAxis: horizontal ? valueAxis : categoryAxis,
    yAxis: { ...(horizontal ? categoryAxis : valueAxis), show: p.showYAxis !== false },
    series: series.map((name, i) => {
      const stack = p.stacked || p.variant === 'stacked' ? 'total' : undefined;
      const data = values(name);
      if (bar) return {
        type: 'bar', name, stack, data, barMaxWidth: 16,
        itemStyle: { borderRadius: stack ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] },
      };
      const hue = colors[i % colors.length];
      return {
        type: 'line', name, stack, data, smooth: !p.variant || p.variant === 'natural', smoothMonotone: 'x',
        step: p.variant === 'step' ? 'middle' : false, lineStyle: { width: 2, color: hue },
        areaStyle: tag === 'AreaChart' ? { color: areaFill(hue), opacity: 1 } : undefined,
        symbol: 'circle', symbolSize: 6, showSymbol: p.showDots ?? (tag === 'LineChart' && rows.length <= 12),
        itemStyle: { color: hue, borderColor: surface, borderWidth: 1 },
      };
    }),
  };
}

// The host only sends an original row index. Polar bars use one series per
// category, and radar dataIndex identifies a measure, not the clicked axis.
export function selectedRow(tag: ChartTag, { rows, groups }: Plot, event: ECElementEvent, width: number, height: number) {
  if (event.componentType !== 'series') return;
  const { dataIndex, seriesIndex = 0 } = event;
  if (tag === 'Sankey') return event.dataType === 'edge' ? dataIndex : undefined;
  if (tag === 'Treemap' || tag === 'Funnel') {
    // Tree nodes have a synthetic root and funnel layout can sort its segments.
    const item = event.data;
    return item && typeof item === 'object' && 'rowIndex' in item && typeof item.rowIndex === 'number' ? item.rowIndex : undefined;
  }
  if (tag === 'SegmentedBar' || tag === 'RadialChart') return seriesIndex;
  if (groups) return groups.slice(0, seriesIndex).reduce((index, group) => index + group.data.length, dataIndex);
  if (tag !== 'RadarChart') return dataIndex;
  if (!event.event) return;
  const x = width / 2 - event.event.offsetX;
  const y = height / 2 - event.event.offsetY;
  if (!x && !y) return;
  return (Math.round(Math.atan2(x, y) * rows.length / (2 * Math.PI)) + rows.length) % rows.length;
}
