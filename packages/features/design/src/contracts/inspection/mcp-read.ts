import { z } from 'zod';
import { designFontStyles, designFontWeights } from '../design-fonts.js';
import { designLayoutChecks } from './layout-checks.js';

const layerId = z.string().min(1).max(1024);
const snapshot = {
  documentId: z.string().min(1).max(256).optional().describe('Document ID from get_active_design. Reject a different active draft.'),
  revision: z.string().min(1).max(256).optional().describe('Revision from get_active_design. Omit to read the latest revision.'),
};
const designTarget = { ...snapshot,
  layerId: layerId.optional().describe('A layer or artboard ID from get_active_design or inspect_design.'),
};

const rect = z.strictObject({ x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive() });
export const inspectDesignInput = { ...designTarget,
  mode: z.enum(['index', 'layers', 'annotations', 'audit', 'layout']).optional().describe('Layer tree, properties, notes, whole-board audit, or paged layout diagnostics. Defaults to layers.'),
  layerIds: z.array(layerId).min(1).max(32).readonly().optional().describe('Read or filter by up to 32 layer or artboard roots. Use in place of layerId.'),
  name: z.string().min(1).max(1024).optional().describe('Exact layer name to find within the requested scope.'),
  namePrefix: z.string().min(1).max(1024).optional().describe('Case-sensitive name prefix in index/layers.'),
  parentId: layerId.nullable().optional().describe('Direct parent ID. null matches document roots.'),
  rect: rect.optional().describe('Match bounds intersecting this canvas-space rectangle in index/layers.'),
  minY: z.number().optional().describe('Inclusive lower bound for the layer top in canvas coordinates.'),
  maxY: z.number().optional().describe('Exclusive upper bound for the layer top in canvas coordinates.'),
  checks: z.array(z.enum(designLayoutChecks)).min(1).optional().describe('Checks to run in audit/layout mode.'),
  includeExpectedOverlaps: z.boolean().optional().describe('Include expected overlaps in audit/layout mode.'),
  maxDepth: z.number().int().nonnegative().optional().describe('Depth below the requested roots. 0 returns only the roots, 1 includes direct children. Omit to include all descendants.'),
  limit: z.number().int().min(1).max(256).optional().describe('Maximum entries per page. Index caps at 256, layout at 32 layers, layers/annotations at 64. Audit pages issues after checking the entire scope. Large entries may shorten the page.'),
  offset: z.number().int().nonnegative().optional().describe('Continue at nextOffset with the same targets, filters, and revision.'),
};
export const previewDesignInput = { ...designTarget, rect: rect.optional().describe('Crop in board-local coordinates. Supply one visible top-level frame in layerId.') };

const fontSize = z.number().positive();
const font = { fontFamily: z.string().min(1).max(128).optional(), fontWeight: z.literal(designFontWeights).optional() };
const run = z.strictObject({
  start: z.number().int().nonnegative(), end: z.number().int().positive(), ...font, fontSize: fontSize.optional(),
  color: z.string().optional(), styleId: z.string().optional(),
});
const textMeasurement = z.strictObject({
  text: z.string(), ...font, fontSize, fontStyle: z.enum(designFontStyles).optional(),
  textAlign: z.enum(['left', 'center', 'right', 'justify']).optional(), letterSpacing: z.number().optional(),
  lineHeight: z.number().positive().optional(), maxWidth: z.number().positive().optional(), runs: z.array(run).max(4096).optional(),
});
export const maxDesignMeasurementBytes = 256 * 1024;
const measurementBudget = 'The items array allows 256 KiB of UTF-8 JSON per call. Split larger batches.';
export const measureDesignInput = { ...snapshot,
  items: z.array(textMeasurement).min(1).max(256).refine(
    (items) => new TextEncoder().encode(JSON.stringify(items)).length <= maxDesignMeasurementBytes, measurementBudget,
  ).describe(measurementBudget),
};
export const diffDesignInput = { ...snapshot,
  baseRevision: z.string().min(1).max(256).describe('Revision previously returned by get_active_design to this connection for this open draft.'),
  offset: z.number().int().nonnegative().optional().describe('Pass nextOffset and pin the returned revision to continue.'),
};

export const designMcpReadRequest = z.object({
  read: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('active') }),
    z.object({ kind: z.literal('measure'), ...measureDesignInput }),
    z.object({ kind: z.literal('diff'), ...diffDesignInput }),
    z.object({ kind: z.literal('inspect'), ...inspectDesignInput }),
    z.object({ kind: z.literal('preview'), ...previewDesignInput }),
  ]),
  agent: z.object({ id: z.uuid(), name: z.string().max(80) }),
});

export type DesignMcpRead = z.infer<typeof designMcpReadRequest>['read'];
