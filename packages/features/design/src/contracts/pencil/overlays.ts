import { splitDesignColor } from '../design-color.js';
import type { DesignDocument, DesignFrame, DesignNode, DesignRectangle } from '../document.js';

export type PenOverlay = Readonly<{ backdropId: string; backdrop: DesignRectangle; panelId: string; panel: DesignFrame }>;

export function penOverlayFrames(document: DesignDocument) {
  return Object.entries(document.nodes).flatMap(([id, node]) => {
    if (node.kind !== 'frame' || !node.clip || node.hidden || node.heightMode !== 'hug') return [];
    const overlays = penOverlays(node, document.nodes);
    return overlays.length ? [{ id, frame: node, overlays }] : [];
  });
}

function penOverlays(frame: DesignFrame, nodes: DesignDocument['nodes']): PenOverlay[] {
  return frame.childIds.flatMap((backdropId, index) => {
    const backdrop = nodes[backdropId];
    const panelId = frame.childIds[index + 1];
    const panel = nodes[panelId];
    if (!isPenBackdrop(backdrop) || panel?.kind !== 'frame' || !isUntransformedOverlay(panel)
      || panel.y < 0 || panel.y >= backdrop.y + backdrop.height) return [];
    return [{ backdropId, backdrop, panelId, panel }];
  });
}

function isUntransformedOverlay(node: DesignNode): boolean {
  return Boolean(node.absolute && !node.hidden && !node.rotation && !node.flipX && !node.flipY);
}

function isPenBackdrop(node: DesignNode): node is DesignRectangle {
  if (node.kind !== 'rectangle' || !isUntransformedOverlay(node) || node.x !== 0 || node.y > 0
    || node.cornerRadius || node.cornerRadii?.some(Boolean) || node.fills?.length !== 1) return false;
  const [fill] = node.fills;
  if (fill.hidden || fill.gradient || fill.image || fill.shader) return false;
  const opacity = splitDesignColor(fill.color).opacity * (fill.opacity ?? 1) * (node.opacity ?? 1);
  return opacity > 0 && opacity < 1;
}
