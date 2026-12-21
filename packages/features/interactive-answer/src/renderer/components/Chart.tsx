import { AreaChart, BarChart, LineChart, PieChart, RadarChart, RadialChart, ScatterChart, SegmentedBar } from '@openuidev/react-ui';
import type { ReactNode } from 'react';
import type { Props } from '../jsx/protocol.js';

const accent = ['var(--app-primary)'];

export function Chart({ tag, props: p, select }: { tag: string; props: Props; select?(i: number): void }) {
  const rows = p.data!;
  if (!rows.length) return null;
  const x = String(p.x), y = String(p.y);
  const series = p.series ?? [y];
  const label = p.label ?? series.join(' · ');
  const figure = (plot: ReactNode) => <figure className="answer-panel answer-chart">
    {(p.label || series.length === 1) && <figcaption>{label}</figcaption>}
    {plot}
  </figure>;
  if (tag === 'Scatter') {
    const data = rows.map((row, i) => ({ x: typeof row[x] === 'number' ? row[x] : i, y: Number(row[y]) }));
    return figure(<ScatterChart data={[{ name: label, data }]} height={260} customPalette={accent} legend={false}
      onClick={select && ((_point, _name, _dataset, index) => select(index))} />);
  }

  // OpenUI treats every numeric property as another series. Project only the
  // requested columns and pass only the selected index back to the guest.
  const data = rows.map(row => {
    const item: Record<string, string | number> = { [x]: row[x] as string | number };
    for (const key of series) item[key] = Number(row[key]);
    return item;
  });
  const chart = {
    data, categoryKey: x, height: 260, legend: series.length > 1,
    // Pie and radial charts use a separate color per category, even with a single series.
    customPalette: series.length === 1 && tag !== 'PieChart' && tag !== 'RadialChart' ? accent : undefined,
    // OpenUI sorts slices and filters hidden categories. The row still belongs
    // to the original projection, while its visible index may now mean another item.
    onClick: select && ((row: typeof data[number]) => {
      const index = data.indexOf(row);
      if (index >= 0) select(index);
    }),
  };
  function plot() {
    switch (tag) {
      case 'LineChart': return <LineChart {...chart} condensed showDots={rows.length <= 12} />;
      case 'AreaChart': return <AreaChart {...chart} condensed />;
      case 'RadarChart': return <RadarChart {...chart} />;
      case 'SegmentedBar': return <SegmentedBar data={data} categoryKey={x} dataKey={y} />;
      case 'PieChart': return <PieChart {...chart} legend dataKey={y} />;
      case 'RadialChart': return <RadialChart {...chart} legend dataKey={y} />;
      // OpenUI's horizontal renderer has hover only. Keep existing answers with
      // onSelect usable by choosing its clickable vertical renderer.
      default: return <BarChart {...chart} orientation={tag === 'HorizontalBarChart' && p.onSelect === undefined
        ? 'horizontal' : 'vertical'} />;
    }
  }
  return figure(plot());
}
