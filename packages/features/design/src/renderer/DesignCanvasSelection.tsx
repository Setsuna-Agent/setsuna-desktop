import { Circle, Group, Line, Rect, Text } from 'react-konva';
import type { DesignDocument } from '../contracts/index.js';
import { layerTransform, toWorld, unionBounds, unreflect, type Bounds } from './design-geometry.js';
import type { DesignScene } from './design-layout.js';
import { colorWithOpacity, layerCornerRadius } from './design-paint.js';
import { designTextFont } from './design-text.js';
import { designAnchors, type LayerPlacements } from './use-design-canvas-gestures.js';

export const designSelectionColor = '#3d99ff';
export const designSelectionLabelColor = '#2376cc';
const hoverFill = colorWithOpacity(designSelectionColor, 0.05);

export function DesignCanvasSelection({ projected, scene, ids, placements, scale, handles, hover, dimensions = true }: Readonly<{
  projected: DesignDocument;
  scene: DesignScene;
  ids: readonly string[];
  placements?: LayerPlacements;
  scale: number;
  handles: boolean;
  hover?: boolean;
  dimensions?: boolean;
}>) {
  // Instance descendants exist only in the projection. A held focus can also outlive its target.
  const visible = ids.filter((id) => projected.nodes[id] && scene[id]?.visible && scene[id].visibleBounds);
  const selected = visible.length === 1 ? visible[0] : null;
  const aggregate = !placements && visible.length > 1 ? unionBounds(visible.map((id) => scene[id].paintBounds)) : undefined;
  const sw = 1 / scale;
  const outlineWidth = (hover ? 1.25 : 1.75) * sw;
  return <>
    {aggregate ? <Rect {...aggregate} stroke={designSelectionColor} strokeWidth={outlineWidth}
      dash={[4 * sw, 4 * sw]} listening={false} /> : null}
    {visible.map((id) => {
      const node = projected.nodes[id];
      const box = scene[id];
      const move = placements?.[id];
      const width = move?.width ?? box.width;
      const height = move?.height ?? box.height;
      const parent = box.parentId ? scene[box.parentId] : undefined;
      const pose = move ? layerTransform({ x: move.x, y: move.y, width, height }, { ...node, rotation: move.rotation ?? node.rotation }, parent) : box;
      const single = selected === id && !box.locked && handles;
      const showAnchors = single && Math.min(width, height) * scale >= 12;
      const textOnly = node.kind === 'text';
      return <Group key={id} x={pose.absoluteX} y={pose.absoluteY} rotation={pose.angle} scaleX={pose.scaleX} scaleY={pose.scaleY}>
        {single && <Rect width={width} height={height} stroke="#fff" strokeWidth={3.5 * sw} opacity={0.65} listening={false} />}
        <Rect width={width} height={height} stroke={designSelectionColor} strokeWidth={aggregate ? sw : outlineWidth}
          fill={hover ? hoverFill : undefined} cornerRadius={hover ? layerCornerRadius(node, width, height) : 0}
          opacity={aggregate ? 0.64 : hover ? 0.8 : 1} listening={false} />
        {showAnchors ? designAnchors.map((anchor, index) => {
          if (textOnly && (!anchor.x || anchor.y)) return null;
          const corner = anchor.x !== 0 && anchor.y !== 0;
          // Leave the corners draggable when a short edge cannot fit three targets.
          if (!textOnly && !corner && (anchor.x ? height : width) * scale < 32) return null;
          const w = (corner ? 8 : anchor.x ? 5 : 11) * sw;
          const h = (corner ? 8 : anchor.y ? 5 : 11) * sw;
          return <Rect key={index} name={`design-anchor-${index}`} x={(anchor.x + 1) * width / 2 - w / 2}
            y={(anchor.y + 1) * height / 2 - h / 2} width={w} height={h} cornerRadius={Math.min(w, h) / 2}
            fill="#fff" stroke={designSelectionColor} strokeWidth={1.5 * sw} hitStrokeWidth={9 * sw} />;
        }) : null}
        {single ? <Group {...unreflect(width, height, pose)}>
          {showAnchors && node.kind !== 'web' ? <>
            <Line points={[width / 2, -sw, width / 2, -18 * sw]} stroke={designSelectionColor} strokeWidth={sw} listening={false} />
            <Circle name="design-rotate" x={width / 2} y={-21 * sw} radius={4 * sw} fill="#ffffff"
              stroke={designSelectionColor} strokeWidth={sw} hitStrokeWidth={10 * sw} />
          </> : null}
          {dimensions && <DimensionTag width={width} height={height} scale={scale} />}
        </Group> : null}
      </Group>;
    })}
  </>;
}

export function DimensionTag({ width, height, scale, label = `${Math.round(width)} × ${Math.round(height)}` }:
  Readonly<{ width: number; height: number; scale: number; label?: string }>) {
  return <DimensionLabel x={width / 2} y={height + 8 / scale} label={label} scale={scale} />;
}

export function DimensionLabel({ x, y, scale, label, align = 'center' }:
  Readonly<{ x: number; y: number; scale: number; label: string; align?: 'left' | 'center' }>) {
  const size = (label.length * 7 + 12) / scale;
  return <Group x={align === 'left' ? x : x - size / 2} y={y} listening={false}>
    <Rect width={size} height={19 / scale} cornerRadius={5 / scale} fill={designSelectionLabelColor} />
    <Text text={label} width={size} height={19 / scale} align="center" verticalAlign="middle" fill="#fff"
      fontFamily={designTextFont} fontSize={11 / scale} />
  </Group>;
}

export function drawingPreview(bounds: Bounds, parent: DesignScene[string] | undefined) {
  return { ...toWorld(parent, bounds), rotation: parent?.angle ?? 0, scaleX: parent?.scaleX ?? 1, scaleY: parent?.scaleY ?? 1 };
}
