import { z } from 'zod';
import { designFontStyles, designFontWeights } from '../design-fonts.js';
import { designLayerKinds } from './layer-capabilities.js';
import { designAuditPresets, designLayoutChecks } from './layout-checks.js';

const layerId = z.string().min(1).max(1024);
const snapshot = {
  documentId: z.string().min(1).max(256).optional().describe('Document ID from get_active_design. Reject a different active draft.'),
  revision: z.string().min(1).max(256).optional().describe('Revision from get_active_design. Omit to read the latest revision.'),
};
const sizing = z.enum(['fixed', 'hug', 'fill']);
const simulation = z.strictObject({
  id: layerId, coordinateSpace: z.enum(['parent', 'board', 'canvas']).optional(),
  x: z.number().optional(), y: z.number().optional(), width: z.number().positive().optional(), height: z.number().positive().optional(),
  widthMode: sizing.optional(), heightMode: sizing.optional(), absolute: z.boolean().optional(),
}).refine(({ id: _id, coordinateSpace: _space, ...fields }) => Object.keys(fields).length > 0, 'Supply a position, size or sizing mode.');
const designTarget = { ...snapshot,
  simulate: z.array(simulation).min(1).max(64).optional().describe('Read-only layout simulation. Apply ordered geometry overrides to authored layers in memory for this call. Pin revision and repeat the same overrides for paging or preview.'),
  layerId: layerId.optional().describe('A layer or artboard ID from get_active_design or inspect_design.'),
};

const rect = z.strictObject({ x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive() });
export const inspectDesignInput = { ...designTarget,
  geometry: z.boolean().optional().describe('Include solved parent, board and canvas origins, sizing, flow, clipping and content extents in index/layers.'),
  mode: z.enum(['index', 'layers', 'svg', 'annotations', 'audit', 'layout', 'references', 'capabilities']).optional().describe('Use index for a compact tree, layers (default) for properties, svg for one imported layer’s saved source, annotations for notes, audit for totals, layout for per-layer diagnostics, references for dependencies on layerIds (also accepts style IDs or asset paths).'),
  layerKind: z.enum(designLayerKinds).optional().describe('For capabilities, list editable fields and actions available in the editor for this layer type. MCP remains read-only.'),
  preset: z.enum(designAuditPresets).optional().describe('Instead of checks in layout/audit. Quick checks geometry. Full also checks contrast, occlusion and possible overlaps. Audit presets include references.'),
  baseRevision: z.string().min(1).max(256).optional().describe('For changesOnly audit, use a get_active_design revision from this connection.'),
  changesOnly: z.boolean().optional().describe('Compare audit findings, bounds and wrapping to baseRevision. In wrapChanges, beforeLines/afterLines count displayed lines and before/after count automatic wraps.'),
  layerIds: z.array(layerId).min(1).max(32).readonly().optional().describe('Read or filter by up to 32 layer or artboard roots. Use in place of layerId.'),
  name: z.union([layerId, z.array(layerId).min(1).max(256)]).optional().describe('Match any of up to 256 exact layer names in index/layers/layout/audit. A single string also works.'),
  namePrefix: z.string().min(1).max(1024).optional().describe('Case-sensitive name prefix in index/layers/layout/audit.'),
  parentId: layerId.nullable().optional().describe('Direct parent ID. null matches document roots.'),
  projected: z.boolean().optional().describe('True for instance projections, false for authored layers.'),
  locked: z.boolean().optional().describe('Match effective locks, including locked ancestors.'),
  rect: rect.optional().describe('Match bounds intersecting this canvas-space rectangle in index/layers/layout/audit.'),
  minY: z.number().optional().describe('Inclusive lower bound for the layer top in canvas coordinates.'),
  maxY: z.number().optional().describe('Exclusive upper bound for the layer top in canvas coordinates.'),
  checks: z.array(z.enum(designLayoutChecks)).min(1).optional().describe('Checks to run in audit/layout mode.'),
  includeExpectedOverlaps: z.boolean().optional().describe('Include expectedOverlap in audit/layout. Each relation matches a peer in order. Values are background, decoration, illustration, overlay and spacing (only empty space intersects).'),
  maxDepth: z.number().int().nonnegative().optional().describe('Depth below the requested roots. 0 returns only the roots, 1 includes direct children. Omit to include all descendants.'),
  limit: z.number().int().min(1).max(256).optional().describe('Maximum entries per page. Index caps at 256, layout at 32 layers, layers/annotations at 64. Audit pages issues after checking the whole scope. SVG source pages have a separate byte budget.'),
  offset: z.number().int().nonnegative().optional().describe('Continue at nextOffset with the same targets, filters, and revision.'),
};
export const previewDesignInput = { ...designTarget, rect: rect.optional().describe('Crop in board-local coordinates. Supply one visible top-level frame in layerId.'),
  layerIds: z.array(layerId).min(1).max(32).readonly().optional().describe('Preview multiple layers instead of layerId. For a grid, supply visible top-level frames in comparison order.'),
  layout: z.enum(['canvas', 'grid']).optional().describe('Keep canvas positions by default. Grid packs 2–32 boards in order at a common scale, without rect.'),
  scale: z.number().positive().optional().describe('Omit for a compact overview. Set 1 for original size or 2 for double size, up to 8192 px per edge, 16 million pixels and 4 MiB PNG.') };

const fontSize = z.number().positive();
const font = { fontFamily: z.string().min(1).max(128).optional(), fontWeight: z.literal(designFontWeights).optional() };
const run = z.strictObject({
  start: z.number().int().nonnegative(), end: z.number().int().positive(), ...font, fontSize: fontSize.optional(),
  color: z.string().optional(), styleId: z.string().optional(),
});
const textMeasurement = z.strictObject({
  layerId: layerId.optional().describe('Inherit text, rich runs, typography and wrapping width from this text layer. Supply text or other fields to override them.'),
  text: z.string().optional(), ...font, fontSize: fontSize.optional(), fontStyle: z.enum(designFontStyles).optional(),
  textAlign: z.enum(['left', 'center', 'right', 'justify']).optional(), letterSpacing: z.number().optional(),
  lineHeight: z.union([z.number().positive(), z.strictObject({ value: z.number().positive(), unit: z.enum(['px', 'ratio']) })])
    .optional().describe('A multiplier (default 1.2), or {value:28,unit:"px"}. Returns base lineHeightPx.'),
  maxWidth: z.number().positive().optional(), runs: z.array(run).max(4096).optional(),
}).refine((item) => item.layerId !== undefined || (item.text !== undefined && item.fontSize !== undefined), 'Supply layerId or both text and fontSize.');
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
