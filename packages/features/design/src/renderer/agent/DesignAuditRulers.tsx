import { Group, Line } from 'react-konva';
import { designSelectionColor, DimensionLabel } from '../DesignCanvasSelection.js';
import type { DesignOverflowMeasurement } from './design-overflow-measurements.js';

export function DesignAuditRulers({ rulers, scale }: { rulers: readonly DesignOverflowMeasurement[]; scale: number }) {
  return <Group listening={false}>{rulers.map(({ edge, distance, from, to }) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (!length) return null;
    const tickX = -dy / length * 4 / scale;
    const tickY = dx / length * 4 / scale;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const label = distance + ' px';
    const labelX = (from.x + to.x) / 2 + (horizontal ? 0 : 7 / scale);
    const labelY = (from.y + to.y) / 2 - (horizontal ? 26 : 9.5) / scale;
    return <Group key={edge}>
      <Line points={[from.x, from.y, to.x, to.y]} stroke={designSelectionColor} strokeWidth={1.5 / scale} />
      {[from, to].map((point, index) => <Line key={index}
        points={[point.x - tickX, point.y - tickY, point.x + tickX, point.y + tickY]} stroke={designSelectionColor} strokeWidth={1.5 / scale} />)}
      <DimensionLabel x={labelX} y={labelY} align={horizontal ? 'center' : 'left'} scale={scale} label={label} />
    </Group>;
  })}</Group>;
}
