import { useId, type RefObject } from 'react';
import { X } from 'lucide-react';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { IconButton } from '@setsuna-desktop/renderer-ui';
import { designAnnotationDefaults, designAnnotationLeaderMode, updateDesignAnnotation, type DesignAnnotation, type DesignAnnotationLeader,
  type DesignAnnotationSize, type DesignAnnotationUpdate } from '../../contracts/design-annotations.js';
import { DesignTextInput } from '../DesignTextInput.js';
import type { LayerPlacement } from '../design-canvas-edits.js';
import type { Bounds, Point } from '../design-geometry.js';
import type { DesignScene } from '../design-layout.js';
import { toCanvasWorld, type CanvasViewport } from '../use-design-canvas-gestures.js';
import { designAnnotationItemPaint, designAnnotationPaint, designNoteTypographyPaint } from './design-annotation-appearance.js';
import { designAnnotationLeaderPath, designAnnotationTailPath, type AnnotationLeaderPath } from './design-annotation-leader.js';
import { designAnnotationBounds, designAnnotationPoint, designAnnotationSize, designAnnotationTargetOffset, designAnnotationVisualBounds,
  type DesignAnnotationDrawing } from './design-annotation-placement.js';
import { useDesignAnnotationDrag } from './use-design-annotation-drag.js';
import type { useDesignAnnotations } from './use-design-annotations.js';
import './design-annotations.css';

type AnnotationControls = Pick<ReturnType<typeof useDesignAnnotations>,
  'visible' | 'draft' | 'edit' | 'close' | 'save' | 'move' | 'resize' | 'moveTarget' | 'moveBend' | 'remove'>;
type View = Readonly<{
  surface: RefObject<HTMLDivElement>;
  viewport: CanvasViewport;
  revision: string;
  interactive: boolean;
  onSelect(id: string): void;
  translate: RendererTranslate;
}>;

export function DesignAnnotations({ annotations, controls, scene, placements, size, selectedId, preview, drawing, ...view }: View & Readonly<{
  annotations?: readonly DesignAnnotation[];
  controls: AnnotationControls;
  scene: DesignScene;
  placements?: Readonly<Record<string, LayerPlacement>>;
  size: DesignAnnotationSize;
  selectedId?: string;
  preview?: DesignAnnotationUpdate;
  drawing?: DesignAnnotationDrawing;
}>) {
  const { draft, visible } = controls;
  if (!draft && (!visible || !drawing && !annotations?.length)) return null;
  // Keep the input mounted if its board is hidden or removed while the user is typing.
  const draftPoint = draft && (designAnnotationPoint(draft.anchor, scene, placements) ?? draft.canvasPoint);
  const draftTarget = draft?.target && designAnnotationPoint(draft.target, scene, placements);
  const draftBox = draft && draftPoint && draftBounds(view.viewport, size, draftPoint, draft.size);
  const scale = view.viewport.scale;
  const draftEndpoint = draftBox && draftTarget && relative(draftTarget, toCanvasWorld(view.viewport, draftBox));
  const draftMode = designAnnotationLeaderMode(draft?.leader);
  const draftTail = draftMode === 'tail' && draftBox && draftEndpoint
    ? designAnnotationTailPath(draftBox, scaledPoint(draftEndpoint, scale), scale) : undefined;
  const draftPath = draftMode === 'line' && draftBox && draftEndpoint
    ? designAnnotationLeaderPath({ width: draftBox.width / scale, height: draftBox.height / scale }, draftEndpoint, draft?.leader) : undefined;
  const interactive = view.interactive && !draft;
  return <div className="design-annotations" hidden={!visible && !draft} data-interactive={interactive}
    onPointerDown={(event) => { if (event.button === 0) event.stopPropagation(); }}
    onContextMenu={(event) => event.stopPropagation()}>
    {visible ? annotations?.map((source) => {
      if (source.id === draft?.id) return null;
      const selected = selectedId === source.id;
      const annotation = selected && preview ? updateDesignAnnotation(source, preview) : source;
      const point = designAnnotationPoint(annotation.anchor, scene, placements);
      if (!point) return null;
      const target = annotation.kind === 'note' && annotation.target ? designAnnotationPoint(annotation.target, scene, placements) : undefined;
      const boxSize = annotation.kind === 'number' ? undefined : designAnnotationSize(annotation);
      if (outsideCanvas(view.viewport, size, designAnnotationVisualBounds(annotation, point, target))) return null;
      return <AnnotationItem key={annotation.id} {...view} annotation={annotation} point={point} target={target} boxSize={boxSize}
        selected={selected} interactive={interactive} controls={controls} />;
    }) : null}
    {drawing ? <AnnotationDrawing drawing={drawing} viewport={view.viewport} /> : null}
    {draft && draftBox ? <div key={draft.id} data-design-note-draft={draft.id} className="design-annotation design-annotation--draft"
      data-kind="note" data-style={draft.style} data-tail={draftTail ? true : undefined}
      style={{ left: draftBox.x, top: draftBox.y, width: draftBox.width, height: draftBox.height,
        ...designAnnotationPaint('note', draft.color, scale), ...designNoteTypographyPaint(draft.typography) }}>
      {draftTail ? <AnnotationTail path={draftTail} /> : null}
      {draftPath ? <AnnotationLeader path={draftPath} scale={scale} appearance={draft.leader} /> : null}
      <DesignTextInput initialText={draft.original ?? ''} label={view.translate('feature.design.tool.note')}
        className="design-annotation__draft" style={{ height: '100%' }} onCommit={controls.save} onCancel={controls.close} />
    </div> : null}
  </div>;
}

function AnnotationItem({ annotation, point, target, boxSize, selected, surface, viewport, revision,
  interactive, onSelect, controls, translate: t }: View & Readonly<{
  annotation: DesignAnnotation;
  point: Point;
  target?: Point;
  boxSize?: DesignAnnotationSize;
  selected: boolean;
  controls: AnnotationControls;
}>) {
  const { id, kind } = annotation;
  const { scale } = viewport;
  const shift = useDesignAnnotationDrag(surface, revision, scale, interactive, (delta) => controls.move(id, translated(point, delta)));
  const resize = useDesignAnnotationDrag(surface, revision, scale, interactive && selected && Boolean(boxSize), (delta) => {
    if (boxSize) controls.resize(id, resized(boxSize, delta));
  });
  const moveTarget = useDesignAnnotationDrag(surface, revision, scale, interactive && selected && Boolean(target), (delta) => {
    if (target) controls.moveTarget(id, translated(target, delta));
  });
  const origin = translated(point, shift.delta);
  const screen = screenPoint(viewport, origin);
  const box = boxSize && resized(boxSize, resize.delta);
  const size = box && screenSize(viewport, box);
  const endpoint = target && relative(translated(target, moveTarget.delta), origin);
  const leader = kind === 'note' ? annotation.leader : undefined;
  const mode = designAnnotationLeaderMode(leader);
  const tail = mode === 'tail' && size && endpoint ? designAnnotationTailPath(size, scaledPoint(endpoint, scale), scale) : undefined;
  const path = mode === 'line' && box && endpoint ? designAnnotationLeaderPath(box, endpoint, leader) : undefined;
  const moveBend = useDesignAnnotationDrag(surface, revision, scale, interactive && selected && Boolean(path?.bend), (delta) => {
    if (path?.bend) controls.moveBend(id, translated(path.bend, delta));
  });
  const visiblePath = box && endpoint && path?.bend && moveBend.delta
    ? designAnnotationLeaderPath(box, endpoint, { ...leader, bend: translated(path.bend, moveBend.delta) }) : path;
  const label = kind === 'number' ? t('feature.design.annotation.number', { number: annotation.number })
    : kind === 'note' ? annotation.text || t(annotation.target ? 'feature.design.tool.callout' : 'feature.design.tool.note')
      : t('feature.design.tool.highlight');
  return <div className="design-annotation" data-kind={kind} data-style={annotation.style} data-selected={selected} data-tail={tail ? true : undefined}
    data-dragging={Boolean(shift.delta)} style={{ left: screen.x, top: screen.y, ...size, ...designAnnotationItemPaint(annotation, scale) }}>
    {tail ? <AnnotationTail path={tail} /> : null}
    {visiblePath ? <AnnotationLeader path={visiblePath} scale={scale} appearance={leader} /> : null}
    <button type="button" className="design-annotation__content" disabled={!interactive}
      aria-label={label} aria-pressed={selected} onFocus={() => onSelect(id)} onClick={() => onSelect(id)}
      onPointerDown={shift.onPointerDown} onDoubleClick={() => { if (annotation.kind === 'note') controls.edit(annotation, point); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === 'Enter' && selected && annotation.kind === 'note') {
          event.preventDefault();
          event.stopPropagation();
          controls.edit(annotation, point);
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) controls.remove(id);
        }
      }}>
      {kind === 'number' ? annotation.number : kind === 'note' ? <span className="design-annotation__text">{annotation.text}</span> : null}
    </button>
    {interactive && selected && boxSize ? <AnnotationHandle kind="resize" label={t('feature.design.annotation.resize')} onPointerDown={resize.onPointerDown} /> : null}
    {interactive && selected && visiblePath?.bend ? <AnnotationHandle kind="bend" label={t('feature.design.annotation.bend')}
      onPointerDown={moveBend.onPointerDown} at={scaledPoint(visiblePath.bend, scale)} /> : null}
    {interactive && selected && endpoint ? <AnnotationHandle kind="target" label={t('feature.design.annotation.target')} onPointerDown={moveTarget.onPointerDown}
      at={scaledPoint(endpoint, scale)} /> : null}
    {interactive ? <IconButton size="small" label={t('feature.design.annotation.delete')} className="design-annotation__delete"
      onClick={() => controls.remove(id)}><X size={12} /></IconButton> : null}
  </div>;
}

function AnnotationHandle({ kind, label, onPointerDown, at }: Readonly<{
  kind: 'resize' | 'target' | 'bend'; label: string; onPointerDown: ReturnType<typeof useDesignAnnotationDrag>['onPointerDown']; at?: Point;
}>) {
  return <button type="button" className="design-annotation__handle" data-action={kind} aria-label={label} title={label}
    style={at ? { left: at.x, top: at.y } : undefined} onPointerDown={onPointerDown} />;
}

function AnnotationTail({ path }: Readonly<{ path: string }>) {
  return <svg className="design-annotation__tail" aria-hidden="true"><path d={path} /></svg>;
}

function AnnotationLeader({ path, scale, appearance }: Readonly<{ path: AnnotationLeaderPath; scale: number; appearance?: DesignAnnotationLeader }>) {
  const marker = useId();
  const defaults = designAnnotationDefaults.leader;
  const width = (appearance?.width ?? defaults.width) * scale;
  const end = appearance?.end ?? defaults.end;
  const lineStyle = appearance?.style ?? defaults.style;
  const dash = lineStyle === 'dashed' ? `${width * 4} ${width * 3}` : lineStyle === 'dotted' ? `0 ${width * 3}` : undefined;
  const markerSize = Math.max(8 * scale, width * 3);
  const point = ({ x, y }: Point) => `${x * scale} ${y * scale}`;
  const start = `M${point(path.start)}`;
  const destination = point(path.end);
  const segment = path.control ? `Q${point(path.control)} ${destination}`
    : path.bend ? `L${point(path.bend)} L${destination}` : `L${destination}`;
  return <svg className="design-annotation__leader" style={{ color: appearance?.color }} aria-hidden="true">
    {end !== 'none' ? <defs><marker id={marker} viewBox="0 0 8 8" refX={end === 'dot' ? 4 : 7} refY="4"
      markerWidth={markerSize} markerHeight={markerSize} markerUnits="userSpaceOnUse" orient="auto">
      {end === 'dot' ? <circle cx="4" cy="4" r="2.2" fill="currentColor" stroke="none" />
        : end === 'triangle' ? <path d="M1 1L7 4L1 7Z" fill="currentColor" stroke="none" />
          : <path d="M2 1.5L7 4L2 6.5" strokeWidth={defaults.width} />}
    </marker></defs> : null}
    <path d={`${start} ${segment}`} strokeWidth={width} strokeDasharray={dash}
      markerEnd={end !== 'none' ? `url(#${marker})` : undefined} />
  </svg>;
}

function AnnotationDrawing({ drawing, viewport }: Readonly<{ drawing: DesignAnnotationDrawing; viewport: CanvasViewport }>) {
  if (!drawing.start || drawing.tool === 'number') return null;
  const { scale } = viewport;
  const bounds = designAnnotationBounds(drawing.tool, drawing.end, drawing.start);
  const origin = screenPoint(viewport, bounds);
  const size = screenSize(viewport, bounds);
  const kind = drawing.tool === 'highlight' ? 'highlight' : 'note';
  const tail = drawing.tool === 'callout'
    ? designAnnotationTailPath(size, scaledPoint(designAnnotationTargetOffset(bounds), scale), scale) : undefined;
  return <div className="design-annotation design-annotation--drawing" data-kind={kind} data-tail={tail ? true : undefined} aria-hidden="true"
    style={{ left: origin.x, top: origin.y, ...size, ...designAnnotationPaint(kind, undefined, scale) }}>
    {tail ? <AnnotationTail path={tail} /> : null}
    <span className="design-annotation__content" />
  </div>;
}

function translated(point: Point, delta?: Point): Point {
  return delta ? { x: point.x + delta.x, y: point.y + delta.y } : point;
}

function resized(size: DesignAnnotationSize, delta?: Point): DesignAnnotationSize {
  return delta ? { width: Math.max(1, size.width + delta.x), height: Math.max(1, size.height + delta.y) } : size;
}

function screenPoint(viewport: CanvasViewport, point: Point): Point {
  return { x: viewport.x + point.x * viewport.scale, y: viewport.y + point.y * viewport.scale };
}

function relative(point: Point, origin: Point): Point {
  return { x: point.x - origin.x, y: point.y - origin.y };
}

function scaledPoint(point: Point, scale: number): Point {
  return { x: point.x * scale, y: point.y * scale };
}

function screenSize(viewport: CanvasViewport, size: DesignAnnotationSize): DesignAnnotationSize {
  return { width: Math.max(1, size.width * viewport.scale), height: Math.max(1, size.height * viewport.scale) };
}

function draftBounds(viewport: CanvasViewport, canvas: DesignAnnotationSize, point: Point, bounds: DesignAnnotationSize): Bounds {
  const { x, y } = screenPoint(viewport, point);
  const size = screenSize(viewport, bounds);
  const width = Math.min(size.width, canvas.width || size.width);
  const height = Math.min(size.height, canvas.height || size.height);
  return { width, height, x: Math.max(0, Math.min(x, canvas.width - width)), y: Math.max(0, Math.min(y, canvas.height - height)) };
}

function outsideCanvas(viewport: CanvasViewport, view: DesignAnnotationSize, bounds: Bounds) {
  const { x, y } = screenPoint(viewport, bounds);
  return x + bounds.width * viewport.scale < -24 || y + bounds.height * viewport.scale < -24
    || x > view.width + 24 || y > view.height + 24;
}
