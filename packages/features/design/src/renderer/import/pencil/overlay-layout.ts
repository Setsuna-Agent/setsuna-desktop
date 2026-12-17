import type { DesignDocument, DesignFrame, DesignNode } from '../../../contracts/document.js';
import type { DesignDocumentRef } from '../../../contracts/operations.js';
import { penOverlayFrames, type PenOverlay } from '../../../contracts/pencil/overlays.js';
import { loadDesignLayoutEngine } from '../../canvas/design-layout-engine.js';
import type { DesignClient, DesignFontClient } from '../../client.js';
import { participatesInDesignFlow, resolveDesignScene, type DesignScene } from '../../design-layout.js';
import { measureDesignText } from '../../design-text.js';
import { designExportFontRequests } from '../../export/design-export-scene.js';
import { createDesignPreviewFontLoader } from '../../text/design-font-loader.js';

// ZIPs are installed by the runtime, but text measurement needs the renderer's fonts.
// Only adjust the freshly installed revision, never a draft edited while the import was finishing.
export async function fitImportedPenOverlays(client: Pick<DesignClient, 'read' | 'commit' | 'fonts'>, ref: DesignDocumentRef, expectedRevision: string) {
  const { document, revision } = await client.read(ref);
  if (revision !== expectedRevision) return;
  const nodes = await fitPenOverlays(document, client.fonts);
  const edits = Object.entries(nodes).flatMap(([nodeId, node]) =>
    node === document.nodes[nodeId] ? [] : [{ kind: 'update' as const, nodeId, node }]);
  if (edits.length) await client.commit({ ref, expectedRevision, edits, initializePencilLayout: true });
}

export async function fitPenOverlays(document: DesignDocument, fontClient?: Pick<DesignFontClient, 'list' | 'read'>): Promise<DesignDocument['nodes']> {
  const frames = penOverlayFrames(document);
  if (!frames.length) return document.nodes;

  const fonts = fontClient && createDesignPreviewFontLoader(fontClient);
  const request = new AbortController();
  try {
    const [yoga] = await Promise.all([loadDesignLayoutEngine(),
      fonts?.load(designExportFontRequests({ document, ids: document.rootIds }), request.signal)]);
    const scene = resolveDesignScene(yoga, document, measureDesignText);
    const nodes = { ...document.nodes };
    for (const { id, frame, overlays } of frames) fitFrameOverlays(id, frame, overlays, scene, nodes);
    return nodes;
  } finally {
    request.abort();
    fonts?.dispose();
  }
}

function fitFrameOverlays(id: string, frame: DesignFrame, overlays: readonly PenOverlay[], scene: DesignScene, nodes: Record<string, DesignNode>) {
  const { width, height } = scene[id];
  const lastFlowStart = frame.childIds.reduce((last, childId) =>
    participatesInDesignFlow(nodes[childId], childId, frame) ? Math.max(last, scene[childId].y) : last, 0);
  const fullWidth = overlays.filter(({ backdropId }) => scene[backdropId].width === width);
  const viewportEdges = new Set<number>();
  const sheets: PenOverlay[] = [];
  for (const overlay of fullWidth) {
    const { panel, panelId, backdrop } = overlay;
    const [topLeft, topRight, bottomRight, bottomLeft] = panel.cornerRadii ?? [0, 0, 0, 0];
    const bottomSheet = panel.x === 0 && scene[panelId].width === width && topLeft > 0 && topRight > 0
      && bottomRight === 0 && bottomLeft === 0;
    const edge = backdrop.y + backdrop.height;
    // A full-width backdrop preceding a bottom sheet supplies the original viewport edge.
    // Only adjust the sheet when measuring the content changes that edge.
    if (!bottomSheet || edge <= lastFlowStart || Math.round(edge) === Math.round(height)) continue;
    viewportEdges.add(edge);
    sheets.push(overlay);
  }
  for (const { backdropId, backdrop } of fullWidth) {
    if (viewportEdges.has(backdrop.y + backdrop.height)) nodes[backdropId] = { ...backdrop, height: height - backdrop.y };
  }
  // Absolute layers are excluded from flex sizing, so applying these edges cannot move the flow.
  for (const { panelId } of sheets) {
    const panel = nodes[panelId];
    nodes[panelId] = { ...panel, y: Math.max(0, height - scene[panelId].height) };
  }
}
