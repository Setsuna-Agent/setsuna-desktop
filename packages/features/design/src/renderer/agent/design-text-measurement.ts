import { designTaskRecord } from '../../contracts/design-task.js';
import { parseDesignNode, type DesignDocument, type DesignEdit, type DesignText } from '../../contracts/document.js';
import { rebaseDesignTextRuns } from '../../contracts/index.js';
import { designTextStyle, measureDesignText } from '../design-text.js';
import type { DesignFontRequest } from '../text/design-font-loader.js';
import { collectDesignFontRequests } from '../text/design-text-font-requests.js';
import type { DesignCommandContext } from './design-command.js';
import { reportCoordinate, reportSize } from './design-report-geometry.js';

export type PrepareDesignFonts = (requests: readonly DesignFontRequest[], signal: AbortSignal) => Promise<void>;
const fields = new Set(['text', 'fontSize', 'fontWeight', 'fontStyle', 'fontFamily', 'lineHeight', 'letterSpacing', 'textAlign', 'runs', 'maxWidth']);

type MeasurementView = Pick<DesignCommandContext, 'projected' | 'scene'> & { prepareFonts?: PrepareDesignFonts };

function inheritedTypography(view: MeasurementView, id: unknown, replacement: unknown) {
  if (id === undefined) return;
  if (typeof id !== 'string' || !Object.hasOwn(view.projected.nodes, id)) throw new Error('Unknown layerId in the current draft.');
  const node = view.projected.nodes[id];
  if (node.kind !== 'text') throw new Error('layerId must identify a text layer in the current draft.');
  const { text, fontFamily, fontSize, fontWeight, fontStyle, lineHeight, letterSpacing, textAlign, runs } = node;
  // A fill layer wraps at its resolved width. A hug layer can grow with the replacement.
  const width = view.scene[id].width;
  return { text, fontFamily, fontSize, fontWeight, fontStyle, lineHeight, letterSpacing, textAlign,
    maxWidth: node.widthMode === 'hug' || width <= 0 ? node.maxWidth : width,
    runs: typeof replacement === 'string' ? rebaseDesignTextRuns(text, replacement, runs) : runs };
}

function lineHeightInfo(node: DesignText) {
  const { lineHeight, fontSize } = designTextStyle(node);
  const lineHeightPx = reportCoordinate(lineHeight * fontSize);
  const warning = lineHeight > 4
    ? `The lineHeight multiplier exceeds 4 and gives ${lineHeightPx}px. Check the units. Use {value:${lineHeight},unit:"px"} for ${lineHeight}px.` : undefined;
  return { lineHeightPx, warning };
}

// Plans already contain normalized typography. Only diagnose the final value of each layer in a batch.
export function designEditWarnings(document: DesignDocument, edits: readonly DesignEdit[], existing: readonly string[] = []) {
  const text = new Map<string, DesignText>();
  for (const edit of edits) {
    if (edit.kind === 'remove') text.delete(edit.nodeId);
    if ((edit.kind === 'insert' || edit.kind === 'update') && edit.node.kind === 'text') text.set(edit.nodeId, edit.node);
  }
  const warnings = [...existing];
  let count = 0;
  for (const [id, node] of text) {
    const previous = document.nodes[id];
    if (previous?.kind === 'text' && previous.lineHeight === node.lineHeight && previous.fontSize === node.fontSize) continue;
    const { warning } = lineHeightInfo(node);
    if (!warning) continue;
    count++;
    if (count <= 4) warnings.push((node.name?.slice(0, 80) || id) + ' — ' + warning);
  }
  if (count > 4) warnings.push('Check the lineHeight units on ' + (count - 4) + ' more text layers.');
  return warnings.length ? warnings : undefined;
}

export async function measureDesignTextBatch(items: unknown, signal: AbortSignal, view: MeasurementView) {
  if (!Array.isArray(items) || !items.length || items.length > 256) throw new Error('Supply 1 to 256 text measurements.');
  const requests = new Map<string, DesignFontRequest>();
  const nodes = items.map((item, index) => {
    try {
      const { layerId, ...input } = designTaskRecord(item);
      if (Object.keys(input).some((key) => !fields.has(key))) throw new Error('Unknown text measurement field.');
      const node = parseDesignNode({ kind: 'text', x: 0, y: 0, width: 1, ...inheritedTypography(view, layerId, input.text), ...input });
      if (node.kind !== 'text') throw new Error('Expected text.');
      collectDesignFontRequests(node, requests);
      return node;
    } catch (error) { throw new Error('items[' + index + ']: ' + (error instanceof Error ? error.message : String(error))); }
  });
  if (requests.size) await view.prepareFonts?.([...requests.values()], signal);
  signal.throwIfAborted();
  return nodes.map((node) => {
    return { ...lineHeightInfo(node), natural: reportSize(measureDesignText(node)),
      constrained: node.maxWidth === undefined ? undefined : reportSize(measureDesignText(node, node.maxWidth)) };
  });
}
