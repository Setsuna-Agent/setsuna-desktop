import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { MousePointer2, Sparkles } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import type { DesignAgent } from '../../contracts/design-task.js';
import type { DesignDocument } from '../../contracts/document.js';
import { designFocusCorner, type DesignBoardFocus } from '../agent/design-agent-focus.js';
import { containsBounds, intersectBounds, unionBounds, type Bounds } from '../design-geometry.js';
import type { DesignScene } from '../design-layout.js';
import type { CanvasViewport } from '../use-design-canvas-gestures.js';
import './design-agent-selection-glow.css';

type OverlayView = Readonly<{ scene: DesignScene; viewport: CanvasViewport }>;
type CursorPosition = Readonly<{ left: number; top: number; worldX?: number; worldY?: number }>;
const mainCursorKey = 'main';

export function useDesignFocusOverlays(scene: DesignScene, range: Bounds, focus?: readonly DesignBoardFocus[], refining?: readonly string[]) {
  const inRange = (id: string) => {
    const bounds = scene[id]?.visibleBounds;
    return bounds && intersectBounds(range, bounds);
  };
  // Keep a held cursor visible after its layer was deleted. Only mount animated borders near the viewport.
  const cursorTargets = focus?.filter(({ ids, point }) =>
    containsBounds(range, { ...point, width: 0, height: 0 }) || ids.some(inRange));
  // Each refinement glow replaces both the normal selection stroke and any matching agent stroke.
  const targets = useMemo(() => new Set(refining), [refining]);
  const outlineIds = (ids: readonly string[]) => targets.size ? ids.filter((id) => !targets.has(id)) : ids;
  return { cursorTargets, outlineIds, glowIds: refining?.filter(inRange) };
}

function agentColor(agent: DesignBoardFocus['agent']) {
  return agent ? { '--design-agent-color': `hsl(${(194 + 137.508 * agent.colorIndex) % 360} 72% 45%)` } as CSSProperties : undefined;
}

export function DesignAgentCursors({ targets, scene, viewport, activeAgents, pending, progressTarget, document, translate: t }: OverlayView & {
  targets?: readonly DesignBoardFocus[];
  activeAgents?: readonly DesignAgent[];
  pending: boolean;
  progressTarget?: DesignBoardFocus;
  document: DesignDocument;
  translate: RendererTranslate;
}) {
  const occupied = new Map<string, number>();
  const attached = new Set<string | undefined>();
  const mainName = t('feature.design.chat.mainAgent');
  const cursors = targets?.map((target) => {
    const point = designFocusCorner(scene, target.ids) ?? target.point;
    const anchor = [Math.round(point.x * viewport.scale), Math.round(point.y * viewport.scale)].join(',');
    const offset = occupied.get(anchor) ?? 0;
    const drawing = target === progressTarget;
    occupied.set(anchor, offset + (drawing ? 32 : 22));
    // Keep each agent's pointer mounted across boards and between drawing and inspecting.
    const id = target.agent?.threadId;
    const key = attached.has(id) ? JSON.stringify([id, target.boardId]) : id ?? mainCursorKey;
    attached.add(id);
    const position = {
      worldX: point.x, worldY: point.y,
      left: viewport.x + point.x * viewport.scale, top: viewport.y + point.y * viewport.scale + offset,
    };
    return <AgentCursor key={key} position={position} offset={offset} agent={target.agent}
      name={drawing ? undefined : target.agent?.name ?? mainName}>
      {drawing && <DrawingProgress target={target} document={document} translate={t} />}
    </AgentCursor>;
  }) ?? [];
  if (!activeAgents) return cursors;
  // Keep the main pointer at the bottom. Waiting agents never participate in selection or auto-fit.
  const waiting = activeAgents.filter(agent => !attached.has(agent.threadId)).reverse()
    .map(agent => <AgentCursor key={agent.threadId} agent={agent} name={agent.name} />);
  if (!attached.has(undefined)) {
    waiting.push(<AgentCursor key={mainCursorKey} name={pending ? undefined : mainName}>
      {pending && <DrawingProgress document={document} translate={t} />}
    </AgentCursor>);
  }
  return [...waiting, ...cursors];
}

function AgentCursor({ position, offset = 0, agent, name, children }: {
  position?: CursorPosition;
  offset?: number;
  agent?: DesignBoardFocus['agent'];
  name?: string;
  children?: ReactNode;
}) {
  const { group, trail } = useCursorMotion(position);
  const style = {
    ...agentColor(agent),
    ...(position && { '--cursor-x': `${position.left}px`, '--cursor-y': `${position.top}px` }),
  } as CSSProperties;
  return (
    <div ref={group} className="design-agent-pointer" data-attached={position ? true : undefined} style={style}>
      <span className="design-agent-cursor" aria-hidden="true">
        {offset > 0 && <i className="design-agent-cursor__leader" style={{ height: offset }} />}
        <i ref={trail} className="design-agent-cursor__trail" />
        <MousePointer2 size={20} strokeWidth={1.5} />
      </span>
      {name && <span className="design-agent-cursor__name" aria-hidden="true">{name}</span>}
      {children}
    </div>
  );
}

function useCursorMotion(position?: CursorPosition) {
  const group = useRef<HTMLDivElement>(null);
  const trail = useRef<HTMLElement>(null);
  const previous = useRef<CursorPosition>();
  const { left, top, worldX, worldY } = position ?? {};
  useLayoutEffect(() => {
    const element = group.current;
    if (!element) return;
    // Waiting cursors are stacked by CSS. Measure their slot only when entering it.
    const area = left === undefined ? element.offsetParent : null;
    const next = left !== undefined && top !== undefined ? { left, top, worldX, worldY }
      : area instanceof HTMLElement ? { left: area.offsetLeft + element.offsetLeft, top: area.offsetTop + element.offsetTop } : undefined;
    const from = previous.current;
    previous.current = next;
    // Viewport changes move the artwork and its pointer together, without easing.
    if (!from || !next || (from.worldX === worldX && from.worldY === worldY) || !element.animate
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const dx = from.left - next.left;
    const dy = from.top - next.top;
    const distance = Math.hypot(dx, dy);
    if (distance < 1) return;
    const duration = Math.min(460, 180 + distance * 0.45);
    const motion = element.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }],
      { duration, easing: 'cubic-bezier(0.25, 0.65, 0.3, 1)' });
    const streak = trail.current;
    if (streak) {
      streak.style.width = `${Math.min(64, distance * 0.22)}px`;
      streak.style.rotate = `${Math.atan2(dy, dx)}rad`;
    }
    const tail = streak?.animate([
      { opacity: 0, scale: '0 1' },
      { opacity: 0.65, scale: '1 1', offset: 0.24 },
      { opacity: 0, scale: '0 1' },
    ], { duration });
    return () => {
      // A fit can run before the first paint. Later edits resume from the interpolated point.
      const progress = motion.effect?.getComputedTiming().progress ?? (motion.playState === 'finished' ? 1 : 0);
      previous.current = progress === 0 ? from : { ...next, left: next.left + dx * (1 - progress), top: next.top + dy * (1 - progress) };
      motion.cancel();
      tail?.cancel();
    };
  }, [left, top, worldX, worldY]);
  return { group, trail };
}

function DrawingProgress({ target, document, translate: t }: {
  target?: DesignBoardFocus;
  document: DesignDocument;
  translate: RendererTranslate;
}) {
  const layer = target?.ids.length === 1 ? document.nodes[target.ids[0]] : undefined;
  const name = (layer?.kind === 'frame' && layer.name) || (target?.boardId && document.nodes[target.boardId]?.name);
  return (
    <div className="design-agent-progress" role="status">
      <Sparkles size={14} aria-hidden="true" />
      {target && <span className="design-agent-progress__name">{target.agent?.name ?? t('feature.design.chat.mainAgent')}</span>}
      <span className="design-agent-progress__label">
        {name ? t('feature.design.chat.drawingBoard', { name }) : t('feature.design.chat.drawing')}
      </span>
    </div>
  );
}

export function DesignAgentGlow({ ids, agent, scene, viewport, refining }: OverlayView & Pick<DesignBoardFocus, 'ids' | 'agent'> & {
  refining?: boolean;
}) {
  const glow = useMemo(() => {
    const box = ids.length === 1 ? scene[ids[0]] : undefined;
    if (box?.visibleBounds && containsBounds(box.visibleBounds, box.paintBounds)) {
      const { absoluteX: x, absoluteY: y, width, height, angle, scaleX, scaleY } = box;
      return { bounds: { x, y, width, height }, transform: `rotate(${angle}deg) scale(${scaleX}, ${scaleY})` };
    }
    const bounds = unionBounds(ids.flatMap((id) => {
      const visible = scene[id]?.visibleBounds;
      return visible ? [visible] : [];
    }));
    return bounds && { bounds, transform: undefined };
  }, [ids, scene]);

  const { x, y, scale } = viewport;
  if (!glow) return null;
  const style = {
    left: x + glow.bounds.x * scale, top: y + glow.bounds.y * scale, transform: glow.transform,
    width: glow.bounds.width * scale, height: glow.bounds.height * scale,
  };
  if (refining) {
    return <div className="design-refine-glow" style={style} aria-hidden="true">
      <div className="design-refine-glow__surface" />
      <span className="design-refine-glow__spark"><Sparkles size={13} strokeWidth={2.2} /></span>
    </div>;
  }
  return (
    <svg className="design-agent-selection-glow" aria-hidden="true" style={{ ...style, ...agentColor(agent) }}>
      <rect className="design-agent-selection-glow__trail" width="100%" height="100%" rx="2" pathLength={100} />
      <rect className="design-agent-selection-glow__tip" width="100%" height="100%" rx="2" pathLength={100} />
    </svg>
  );
}
