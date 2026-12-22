import { init, use, type EChartsType } from 'echarts/core';
import { FunnelChart, HeatmapChart, SankeyChart, TreemapChart, BarChart, LineChart, PieChart, RadarChart, ScatterChart } from 'echarts/charts';
import { CalendarComponent, VisualMapComponent, GridComponent, LegendComponent, PolarComponent, RadarComponent, TooltipComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { Card, CardDescription } from '@setsuna-desktop/renderer-ui';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { chartData, type ChartTag } from '../jsx/data.js';
import type { Props } from '../jsx/protocol.js';
import { chartOptions, selectedRow } from './chartOptions.js';

use([FunnelChart, HeatmapChart, SankeyChart, TreemapChart, CalendarComponent, VisualMapComponent,
  BarChart, LineChart, PieChart, RadarChart, ScatterChart, GridComponent, LegendComponent,
  PolarComponent, RadarComponent, TooltipComponent, SVGRenderer]);

export type ChartProps = { tag: ChartTag; props: Props; select?(index: number): void };

// A body-mounted tooltip can outlive the pointer's position when the chat scrolls.
// Only the chart showing a tooltip needs document listeners.
let dismissActiveTooltip: (() => void) | undefined;

function trackTooltip(instance: EChartsType) {
  const node = instance.getDom();
  const doc = node.ownerDocument;
  let listeners: AbortController | undefined;

  function release() {
    listeners?.abort();
    listeners = undefined;
    if (dismissActiveTooltip === dismiss) dismissActiveTooltip = undefined;
  }
  function dismiss() {
    if (!listeners) return;
    release();
    // ECharts' leave action clears both the tooltip and the axis highlight.
    instance.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'leave' });
  }
  instance.on('showTip', () => {
    if (listeners) return;
    dismissActiveTooltip?.();
    dismissActiveTooltip = dismiss;
    listeners = new AbortController();
    const { signal } = listeners;
    node.addEventListener('pointerleave', dismiss, { signal });
    node.addEventListener('pointercancel', dismiss, { signal });
    doc.addEventListener('scroll', dismiss, { capture: true, passive: true, signal });
    doc.addEventListener('visibilitychange', dismiss, { signal });
    doc.defaultView?.addEventListener('blur', dismiss, { signal });
  });
  instance.on('hideTip', release);
  return dismiss;
}

export default function Chart({ tag, props, select, mode }: ChartProps & { mode?: 'light' | 'dark' }) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<{ instance: EChartsType; dismiss?: () => void }>();
  const plot = useMemo(() => chartData(tag, props), [tag, props]);
  const empty = !plot.rows.length;
  const dark = (mode ?? document.documentElement.dataset.theme) === 'dark';
  const defaultHeight = tag === 'Sparkline' ? 56 : tag === 'HeatCalendar' ? 160 :
    tag === 'SegmentedBar' ? (props.legend === false ? 28 : 56) : (props.condensed ? 200 : 260);
  const height = props.height ?? defaultHeight;
  const caption = props.label ?? (tag !== 'Sparkline' && plot.series.length === 1 && !plot.groups ? plot.series[0] : undefined);

  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    const instance = init(node, dark ? 'dark' : undefined, {
      renderer: 'svg', width: node.clientWidth || 720, height,
    });
    const dismiss = mode && trackTooltip(instance);
    chart.current = { instance, dismiss };
    const observer = mode && new ResizeObserver(() => {
      if (!node.clientWidth || node.clientWidth === instance.getWidth()) return;
      dismiss?.();
      instance.resize({ width: node.clientWidth });
    });
    observer?.observe(node);
    return () => {
      observer?.disconnect();
      dismiss?.();
      instance.dispose();
      chart.current = undefined;
    };
  }, [empty, dark, mode, height]);

  useLayoutEffect(() => {
    if (!chart.current || !host.current) return;
    const { instance, dismiss } = chart.current;
    const options = chartOptions(tag, props, plot, getComputedStyle(host.current), dark);
    if (!mode) delete options.tooltip;
    // Replacing the series can remove the tooltip without emitting hideTip.
    dismiss?.();
    instance.setOption(options, { notMerge: true });
    if (!mode) {
      // The export host takes its inert copy in this same layout pass.
      instance.getZr().flush();
      const svg = host.current.querySelector('svg');
      if (svg) {
        svg.setAttribute('viewBox', `0 0 ${instance.getWidth()} ${height}`);
        // Drop the fixed-size viewport so the saved SVG can shrink with the page.
        host.current.replaceChildren(svg);
      }
    }
  }, [tag, props, plot, dark, mode, height]);

  useLayoutEffect(() => {
    const instance = chart.current?.instance;
    if (!instance || !select) return;
    instance.on('click', event => {
      const index = selectedRow(tag, plot, event, instance.getWidth(), instance.getHeight());
      if (index !== undefined && plot.rows[index]) select(index);
    });
    return () => { instance.off('click'); };
  }, [tag, plot, select, dark, mode, height]);

  if (empty) return null;
  return <Card size="compact" className={['answer-chart min-w-0 gap-2 px-4', props.className].join(' ')}>
    {caption && <CardDescription>{caption}</CardDescription>}
    <div ref={host} style={mode ? { height } : undefined} />
  </Card>;
}
