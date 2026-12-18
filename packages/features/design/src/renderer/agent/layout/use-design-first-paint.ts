import type Konva from 'konva';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { DesignDocument } from '../../../contracts/document.js';
import { intersectBounds, type Bounds } from '../../design-geometry.js';
import type { DesignScene } from '../../design-layout.js';
import type { DesignAgentFocus } from '../design-agent-focus.js';

type Paint = { sentAt?: number; trial: boolean; focus?: DesignAgentFocus; artwork: DesignDocument; scene: DesignScene; screen: Bounds };

function hasContent({ artwork, scene, screen, focus }: Paint) {
  function visible(id: string): boolean {
    const node = artwork.nodes[id], box = scene[id];
    if (!box?.visible || !box.visibleBounds || !intersectBounds(box.visibleBounds, screen) || node.opacity === 0) return false;
    if (node.kind === 'frame') return node.childIds.some(visible);
    return node.kind !== 'text' || !!node.text.trim();
  }
  return focus?.some(target => target.ids.some(visible));
}

// Measure the on-screen layer's first completed draw, after trial validation and viewport fitting.
// This local User Timing entry contains no thread, document or layer data.
export function useDesignFirstPaint(stage: RefObject<Konva.Stage>, paint: Paint) {
  const measured = useRef<number>();
  useLayoutEffect(() => {
    const { sentAt, trial } = paint;
    if (!sentAt || measured.current === sentAt || !paint.focus?.length) return;
    const start = sentAt - performance.timeOrigin;
    const canvas = stage.current;
    const layer = canvas?.getLayers()[0];
    if (!canvas || !layer || !Number.isFinite(start) || start < 0 || start > performance.now()) return;
    const surface = canvas.container();
    const owner = surface.ownerDocument;
    function resume() {
      if (!owner.hidden) layer?.batchDraw();
    }
    function stop() {
      layer?.off('draw', drawn);
      owner.removeEventListener('visibilitychange', resume);
    }
    function drawn() {
      if (owner.hidden || !surface.isConnected || surface.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false || !hasContent(paint)) return;
      performance.measure('setsuna.design.first-visible', { start, detail: { source: trial ? 'trial' : 'saved' } });
      measured.current = sentAt;
      stop();
    }
    layer.on('draw', drawn);
    owner.addEventListener('visibilitychange', resume);
    return stop;
  }, [stage, paint]);
}
