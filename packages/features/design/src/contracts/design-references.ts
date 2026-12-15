import type { DesignDocument, DesignFrame, DesignNode } from './document.js';

// Index, layer and diff replies expose metadata only. The XML has its own paged read.
export function designSvgSummary(node: DesignNode | undefined) {
  const source = node && 'svgSource' in node && node.svgSource;
  if (!source) return;
  return { length: source.markup.length, modified: !!source.modified, bounds: source.viewport ? 'content' : 'viewport' };
}

export function isDesignSvgGroup(nodes: DesignDocument['nodes'], frame: DesignFrame) {
  if (!frame.group) return false;
  if (frame.svgSource) return true;
  // Older imports only retained a flat group of SVG paths, with no source metadata.
  return frame.childIds.length > 0 && frame.childIds.every((id) => {
    const child = nodes[id];
    return child?.kind === 'vector' && child.geometry.kind === 'svg' && !child.geometry.icon && !child.svgSource;
  });
}

export function designMaskLayer(document: DesignDocument, id: string | undefined) {
  const node = id && Object.hasOwn(document.nodes, id) ? document.nodes[id] : undefined;
  return node?.kind === 'rectangle' || node?.kind === 'ellipse' || node?.kind === 'vector' ? node : undefined;
}

export function designFrameMask(document: DesignDocument, frame: DesignFrame) {
  const id = frame.maskId;
  const mask = designMaskLayer(document, id);
  return id && frame.childIds.includes(id) && mask && !mask.hidden ? { id, node: mask } : undefined;
}

export function remapDesignLayerReferences(node: DesignNode, ids: ReadonlyMap<string, string>, keepComponentLinks = false): DesignNode {
  return mapDesignLayerReferences(node, (id) => ids.get(id) ?? id, keepComponentLinks);
}

export function mapDesignLayerReferences(node: DesignNode, mapId: (id: string) => string, keepComponentLinks = false): DesignNode {
  const lookup = (id: string | undefined) => id === undefined ? undefined : mapId(id);
  const interaction = node.interaction && 'targetId' in node.interaction
    ? { ...node.interaction, targetId: mapId(node.interaction.targetId) } : node.interaction;
  const componentSlot = lookup(node.componentSlot);
  if (node.kind !== 'frame') return { ...node, interaction, componentSlot };
  if (keepComponentLinks) return { ...node, maskId: lookup(node.maskId), interaction, componentSlot };
  const contentOverrides = node.contentOverrides && Object.fromEntries(Object.entries(node.contentOverrides).map(([path, value]) =>
    [path.split('/').map(mapId).join('/'), value]));
  return { ...node, maskId: lookup(node.maskId), componentSet: lookup(node.componentSet), instanceOf: lookup(node.instanceOf),
    interaction, componentSlot, contentOverrides };
}
