import { designTaskRecord } from '../../contracts/design-task.js';
import { parseDesignNode } from '../../contracts/document.js';
import { measureDesignText } from '../design-text.js';
import type { DesignFontRequest } from '../text/design-font-loader.js';
import { collectDesignFontRequests } from '../text/design-text-font-requests.js';

export type PrepareDesignFonts = (requests: readonly DesignFontRequest[], signal: AbortSignal) => Promise<void>;
const fields = new Set(['text', 'fontSize', 'fontWeight', 'fontStyle', 'fontFamily', 'lineHeight', 'letterSpacing', 'textAlign', 'runs', 'maxWidth']);

export async function measureDesignTextBatch(items: unknown, signal: AbortSignal, prepareFonts?: PrepareDesignFonts) {
  if (!Array.isArray(items) || !items.length || items.length > 256) throw new Error('Supply 1 to 256 text measurements.');
  const requests = new Map<string, DesignFontRequest>();
  const nodes = items.map((item, index) => {
    try {
      const input = designTaskRecord(item);
      if (Object.keys(input).some((key) => !fields.has(key))) throw new Error('Unknown text measurement field.');
      const node = parseDesignNode({ kind: 'text', x: 0, y: 0, width: 1, ...input });
      if (node.kind !== 'text') throw new Error('Expected text.');
      collectDesignFontRequests(node, requests);
      return node;
    } catch (error) { throw new Error('items[' + index + ']: ' + (error instanceof Error ? error.message : String(error))); }
  });
  if (requests.size) await prepareFonts?.([...requests.values()], signal);
  signal.throwIfAborted();
  return nodes.map((node) => {
    const { width, height } = measureDesignText(node);
    const measured = node.maxWidth === undefined ? undefined : measureDesignText(node, node.maxWidth);
    return { natural: { width, height }, constrained: measured && { width: measured.width, height: measured.height } };
  });
}
