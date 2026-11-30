import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { Yoga } from 'yoga-layout/load';
import { designAnnotationDefaults, type DesignAnnotation, type DesignAnnotationAnchor } from '../../contracts/design-annotations.js';
import type { DesignDocument, DesignNode, DesignText } from '../../contracts/document.js';
import { intersectBounds, toWorld, unionBounds, type Bounds, type Point } from '../design-geometry.js';
import { resolveDesignScene, type DesignScene } from '../design-layout.js';
import { measureDesignText } from '../design-text.js';
import { designAnnotationColor, designAnnotationOutlinePaper, designNoteInk } from './design-annotation-appearance.js';
import { designAnnotationSize, designAnnotationVisualBounds } from './design-annotation-placement.js';
import { designAnnotationOutputHighlight, designAnnotationOutputNote, type DesignAnnotationScheme } from './design-annotation-output-shapes.js';

type OutputView = Readonly<{ document: DesignDocument; scene: DesignScene }>;
type OutputOptions = Readonly<{
  scheme: DesignAnnotationScheme;
  translate: RendererTranslate;
  selectedIds?: readonly string[];
  includeHidden?: boolean;
}>;

export function projectDesignAnnotationOutput({ document, scene }: OutputView, layout: Yoga, options: OutputOptions) {
  if (!document.annotations?.length) return;
  const { scheme, translate: t, includeHidden, selectedIds } = options;
  const selected = selectedIds && new Set(selectedIds);
  const selectedBounds = selectedIds?.flatMap((id) => scene[id]?.visibleBounds ?? []);
  const nodes: Record<string, DesignNode> = {};
  let sequence = 0;

  function add(node: DesignNode) {
    let id: string;
    do { id = `annotation-output-${++sequence}`; } while (Object.hasOwn(document.nodes, id));
    nodes[id] = node;
    return id;
  }

  function group(name: string, childIds: readonly string[], hidden?: boolean) {
    const bounds = unionBounds(childIds.map((id) => {
      const node = nodes[id];
      return { x: node.x, y: node.y, width: node.width, height: node.kind === 'text' ? node.fontSize * (node.lineHeight ?? 1.2) : node.height };
    }))!;
    for (const id of childIds) {
      const node = nodes[id];
      nodes[id] = { ...node, x: node.x - bounds.x, y: node.y - bounds.y };
    }
    return add({ ...bounds, name, kind: 'frame', childIds, group: true, clip: false, hidden });
  }

  function textBox(bounds: Bounds, text: Pick<DesignText, 'text' | 'fills' | 'fontSize' | 'fontWeight' | 'lineHeight' | 'textAlign'>) {
    const name = t('feature.design.text');
    const child = add({ ...text, kind: 'text', name, x: 0, y: 0, width: bounds.width, widthMode: 'fixed' });
    return add({ ...bounds, kind: 'frame', name, group: true, clip: true, childIds: [child] });
  }

  function note(annotation: Extract<DesignAnnotation, { kind: 'note' }>, point: Point, target: Point | undefined, hidden: boolean) {
    const label = t(annotation.target ? 'feature.design.tool.callout' : 'feature.design.tool.note');
    const bounds = { ...point, ...designAnnotationSize(annotation) };
    const { body, ink, leader } = designAnnotationOutputNote(annotation, bounds, target, scheme);
    const layers = leader.map((node) => add({ ...node, name: t('feature.design.annotation.leader') }));
    layers.push(add({ ...body, name: label }));
    if (annotation.text) {
      const insetX = Math.min(14, Math.max(0, (bounds.width - 1) / 2));
      const insetY = Math.min(14, Math.max(0, (bounds.height - 1) / 2));
      const typography = designAnnotationDefaults.typography;
      layers.push(textBox({ x: bounds.x + insetX, y: bounds.y + insetY, width: bounds.width - insetX * 2, height: bounds.height - insetY * 2 }, {
        text: annotation.text, fills: [{ color: ink }], fontSize: annotation.typography?.fontSize ?? typography.fontSize,
        fontWeight: annotation.typography?.fontWeight ?? typography.fontWeight, lineHeight: annotation.typography?.lineHeight ?? typography.lineHeight,
        textAlign: annotation.typography?.textAlign ?? typography.textAlign,
      }));
    }
    return group(label, layers, hidden);
  }

  function marker(annotation: Extract<DesignAnnotation, { kind: 'number' }>, point: Point, hidden: boolean) {
    const label = t('feature.design.annotation.number', { number: annotation.number });
    const text = String(annotation.number);
    const diameter = annotation.diameter ?? designAnnotationDefaults.diameter;
    const fontSize = diameter / 2;
    const width = Math.max(diameter, diameter * 0.4 + text.length * fontSize * 0.62);
    const height = diameter;
    const bounds = { x: point.x - width / 2, y: point.y - height / 2, width, height };
    const color = annotation.color ?? designAnnotationColor('number', scheme);
    const outline = annotation.style === 'outline';
    const paint = { name: label, ...bounds, fills: [{ color: outline ? designAnnotationOutlinePaper[scheme] : color }],
      strokes: outline ? [{ color, width: 2, alignment: 'inside' as const }] : undefined };
    const square = annotation.style === 'square';
    const body = add(square || width > diameter ? { ...paint, kind: 'rectangle', cornerRadius: square ? Math.min(8, diameter / 3) : diameter / 2 }
      : { ...paint, kind: 'ellipse' });
    const textLayer = textBox({ ...bounds, y: point.y - fontSize * 0.6, height: fontSize * 1.35 }, {
      text, fontSize, fontWeight: 600, lineHeight: 1.2, textAlign: 'center', fills: [{ color: designNoteInk(scheme, outline ? undefined : color) }],
    });
    return group(label, [body, textLayer], hidden);
  }

  function location(anchor: DesignAnnotationAnchor) {
    if (!anchor.frameId) return { point: anchor, hidden: false };
    const box = scene[anchor.frameId];
    if (!box || (!box.visible && !includeHidden)) return;
    return { point: toWorld(box, anchor), hidden: !box.visible };
  }

  const annotationIds = document.annotations.flatMap((annotation) => {
    const anchor = location(annotation.anchor);
    if (!anchor) return [];
    const target = annotation.kind === 'note' && annotation.target ? location(annotation.target) : undefined;
    const { point, hidden } = anchor;
    if (selected && !([annotation.anchor.frameId, annotation.kind === 'note' && annotation.target?.frameId].some((id) => id && selected.has(id))
      || selectedBounds?.some((bounds) => intersectBounds(bounds, designAnnotationVisualBounds(annotation, point, target?.point))))) return [];
    if (annotation.kind === 'note') return [note(annotation, point, target?.point, hidden)];
    if (annotation.kind === 'number') return [marker(annotation, point, hidden)];
    return [add({ ...designAnnotationOutputHighlight(annotation, point, scheme), name: t('feature.design.tool.highlight'), hidden })];
  });
  if (!annotationIds.length) return;
  const rootId = group(t('feature.design.annotation.layers'), annotationIds);
  const overlay: DesignDocument = { schemaVersion: document.schemaVersion, documentId: document.documentId, nodes, rootIds: [rootId] };
  return { document: overlay, scene: resolveDesignScene(layout, overlay, measureDesignText), rootId, annotationIds };
}
