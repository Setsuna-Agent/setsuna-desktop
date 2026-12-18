import { type DesignDocument, type DesignEdit, type DesignNode, rebaseDesignTextRuns } from '../../contracts/index.js';
import type { Yoga } from 'yoga-layout/load';
import { designPlacement } from './layout/design-layer-geometry.js';
import { planDesignLayerUpdates } from './design-layer-updates.js';
import { designInteractionHint, parseDesignEdit, parseDesignLayout } from '../../contracts/document.js';
import { designActions, designTaskRecord } from '../../contracts/design-task.js';
import { designUnknownField, structuralFieldHints } from '../../contracts/inspection/layer-capabilities.js';
import { alignDesignLayers, alignDesignLayerToFrame, canGroupDesignLayers, changeDesignLayout, duplicateDesignLayers,
  groupDesignLayers, isFlowChild, orderDesignBranches, ungroupDesignLayer, type Alignment } from '../design-canvas-edits.js';
import { changeDesignVariant } from '../components/design-library.js';
import { designResourceNode, type DesignLibraryResources } from '../components/design-library-resources.js';
import { detachDesignInstance, withDesignInstanceContent } from '../components/design-components.js';
import { defaultDesignAutoLayout, restackDesignLayers } from '../context/design-layer-commands.js';
import type { LoadDesignImage } from '../design-images.js';
import type { DesignScriptResults } from '../canvas/design-script-layers.js';
import type { DesignShaderSources } from '../shaders/design-shader-renderer.js';
import type { DesignLayerRefs } from '../../contracts/design-task.js';
import type { DesignScene } from '../design-layout.js';
import { isClosedDesignShape } from '../vectors/design-shape-outline.js';

export type DesignCommandContext = {
  layoutEngine: Yoga; document: DesignDocument; projected: DesignDocument; scene: DesignScene; resources: DesignLibraryResources;
  loadImage?: LoadDesignImage; scriptResults?: DesignScriptResults; shaderSources?: DesignShaderSources;
};
export type BlockedDesignTargets = { editable: string[]; projected: string[]; locked: string[] };
export type DesignCommandPlan = { refs?: DesignLayerRefs; warnings?: readonly string[]; edits: readonly DesignEdit[]; ids: readonly string[] } | { blocked: BlockedDesignTargets };
const alignments: Alignment[] = ['left', 'centerX', 'right', 'top', 'centerY', 'bottom', 'distributeX', 'distributeY'];
export class DesignCommandFailure extends Error {
  constructor(readonly details: { code: string; error: string; path?: string; count?: number; ids?: string[]; operationIndex?: number }) {
    super(JSON.stringify({ applied: false, ...details }));
  }
}

function unavailable(error: string): never { throw new DesignCommandFailure({ code: 'INVALID_COMMAND_TARGET', error }); }

function patchLayer(node: DesignNode, id: string, fields: Record<string, unknown>): DesignNode {
  if (['prototype', 'interactions', 'prototypeTargetId'].some((key) => Object.hasOwn(fields, key))) throw new Error(designInteractionHint);
  const structural = Object.keys(fields).find((key) => Object.hasOwn(structuralFieldHints, key));
  if (structural) throw new DesignCommandFailure({ code: 'STRUCTURAL_FIELD', path: 'fields.' + structural, error: structuralFieldHints[structural] });
  const next = { ...node, ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value === null ? undefined : value])) };
  if (typeof fields.width === 'number' && !('widthMode' in fields)) next.widthMode = 'fixed';
  if (node.kind !== 'text' && typeof fields.height === 'number' && !('heightMode' in fields)) Object.assign(next, { heightMode: 'fixed' });
  if (node.kind === 'text' && typeof fields.text === 'string' && !('runs' in fields)) {
    Object.assign(next, { runs: rebaseDesignTextRuns(node.text, fields.text, node.runs) });
  }
  const edit = parseDesignEdit({ kind: 'update', nodeId: id, node: next });
  if (edit.kind !== 'update') return unavailable('Expected a layer update.');
  const unknown = Object.keys(fields).find((key) => !Object.hasOwn(edit.node, key));
  if (unknown !== undefined) throw new DesignCommandFailure({ code: 'UNKNOWN_FIELD', path: 'fields.' + unknown, ids: [id],
    error: designUnknownField(node.kind, unknown) });
  return edit.node;
}

function blockedTargets({ document, scene }: DesignCommandContext, ids: readonly string[], unlocking: boolean) {
  const unlockIds = unlocking ? new Set(ids) : undefined;
  function remainsLocked(id: string) {
    if (!scene[id].locked) return false;
    if (!unlockIds) return true;
    // A batch can unlock a descendant together with every locked ancestor.
    for (let current: string | null = id; current; current = scene[current].parentId) {
      if (document.nodes[current]?.locked && !unlockIds.has(current)) return true;
    }
    return false;
  }
  const result: BlockedDesignTargets = { editable: [], projected: [], locked: [] };
  for (const id of ids) {
    if (!scene[id]) return unavailable('Unknown layer ' + id + '.');
    if (!Object.hasOwn(document.nodes, id)) result.projected.push(id);
    else if (remainsLocked(id)) result.locked.push(id);
    else result.editable.push(id);
  }
  return result.editable.length === ids.length ? undefined : result;
}

export async function planDesignCommand(context: DesignCommandContext, ids: readonly string[], args: Record<string, unknown>): Promise<DesignCommandPlan> {
  const { document, projected, scene, resources } = context;
  const fields = args.fields === undefined ? {} : designTaskRecord(args.fields);
  const unlocking = args.action === 'update' && Object.keys(fields).length === 1 && fields.locked === false;
  if (!ids.length) return unavailable('Select one or more layers or provide ids.');
  const blocked = blockedTargets(context, ids, unlocking);
  if (blocked) return { blocked };
  const action = designActions.find((name) => name === args.action);
  const id = ids[0];
  const node = document.nodes[id];
  const frame = ids.length === 1 && node.kind === 'frame' && !node.instanceOf ? node : undefined;
  const wrap = (properties: Parameters<typeof groupDesignLayers>[4]) => {
    if (!canGroupDesignLayers(projected, scene, ids)) return unavailable('Select siblings with the same parent and layout positioning (flow or absolute).');
    const plan = groupDesignLayers(document, scene, ids, typeof fields.name === 'string' ? fields.name : node.name ?? 'Frame', properties, projected);
    return { edits: plan.edits, ids: [plan.id] };
  };
  const update = (next: DesignNode): DesignCommandPlan => ({ edits: [{ kind: 'update', nodeId: id, node: next }], ids });
  switch (action) {
    case 'update': {
      const plan = planDesignLayerUpdates(context, ids, (layer, id, current) => {
        const box = current.scene[id];
        const patch = designPlacement(current, box.parentId, fields, args.coordinateSpace, box);
        return patchLayer(layer, id, patch);
      }, args.coordinateSpace === 'board' || args.coordinateSpace === 'canvas');
      if ((fields.x !== undefined || fields.y !== undefined) && fields.absolute !== true && ids.some(id => isFlowChild(projected, scene, id))) {
        return { ...plan, warnings: ['Auto layout controls x/y on flow children. Adjust order, gap or padding, or use absolute:true for an independent layer.'] };
      }
      return plan;
    }
    case 'layout': {
      const layout = parseDesignLayout({ ...(frame?.layout ?? defaultDesignAutoLayout(scene, ids)), ...fields });
      return frame ? { edits: changeDesignLayout(document, scene, id, frame, layout), ids } : wrap({ layout });
    }
    case 'removeLayout': return frame?.layout ? { edits: changeDesignLayout(document, scene, id, frame, undefined), ids } : unavailable('Choose a single editable auto-layout frame.');
    case 'align': {
      const mode = alignments.find((value) => value === args.mode);
      if (!mode || ids.some((item) => scene[item].parentId !== scene[id].parentId || isFlowChild(projected, scene, item))
        || (ids.length === 1 && !scene[id].parentId) || (mode.startsWith('distribute') && ids.length < 3)) {
        return unavailable('Choose an alignment mode and non-flow siblings, or one child to align to its parent. Distribution requires at least three siblings.');
      }
      const edits = ids.length === 1 ? alignDesignLayerToFrame(document, scene, id, mode, projected) : alignDesignLayers(document, scene, ids, mode);
      return { edits, ids };
    }
    case 'group': return wrap({ group: true });
    case 'frame': return wrap({});
    case 'component': {
      if (ids.length === 1 && node.kind === 'frame' && (node.component || node.instanceOf)) return unavailable('Choose an ordinary layer. The target is already a component or instance.');
      return frame ? update({ ...frame, component: true, group: undefined }) : wrap({ component: true });
    }
    case 'ungroup': return frame && !frame.component && frame.childIds.length
      ? { edits: ungroupDesignLayer(document, scene, id, frame, projected), ids: frame.childIds } : unavailable('Choose one non-empty frame or group without component links.');
    case 'duplicate': {
      const copy = duplicateDesignLayers(document, scene, ids);
      return { edits: copy.edits, ids: copy.copies };
    }
    case 'front':
    case 'back': return { edits: restackDesignLayers(document, scene, ids, action === 'front'), ids };
    case 'delete': return { edits: ids.map((nodeId) => ({ kind: 'remove', nodeId })), ids: [] };
    case 'mask': {
      const maskId = fields.maskId === undefined ? orderDesignBranches(document, ids).at(-1) : fields.maskId;
      if (ids.length < 2 || typeof maskId !== 'string' || !ids.includes(maskId) || !scene[maskId].visible || !isClosedDesignShape(document.nodes[maskId])) {
        return unavailable('Include the content and a visible closed shape in ids. Set fields.maskId to the shape ID. The default mask is the topmost selected layer in canvas order.');
      }
      return wrap({ group: true, maskId });
    }
    case 'removeMask': return frame?.maskId ? update({ ...frame, maskId: undefined }) : unavailable('Choose the frame containing the mask.');
    case 'union':
    case 'subtract': {
      const { combineDesignPaths } = await import('../vectors/design-path-boolean.js');
      const result = await combineDesignPaths(document, scene, orderDesignBranches(document, ids), action, 'Path');
      return result.edits.length ? { edits: result.edits, ids: result.id ? [result.id] : [] } : unavailable('Choose at least two closed sibling shapes that produce a valid path.');
    }
    case 'detach': return ids.length === 1 && node.kind === 'frame' && node.instanceOf && designResourceNode(document, node.instanceOf, resources)?.kind === 'frame'
      ? { edits: detachDesignInstance(projected, id), ids } : unavailable('Choose one instance with a resolvable component.');
    case 'variant': {
      const next = ids.length === 1 && typeof args.mode === 'string' && changeDesignVariant(document, projected, id, args.mode, resources);
      return next ? update(next) : unavailable('Choose one instance and pass a different component ID from the same set in mode.');
    }
    case 'override': {
      if (ids.length !== 1 || node.kind !== 'frame' || !node.instanceOf || typeof fields.path !== 'string') return unavailable('Choose one instance and supply fields.path relative to it.');
      const child = projected.nodes[id + '/' + fields.path];
      if (child && fields.value === null) return update(withDesignInstanceContent(node, fields.path, undefined));
      if (child?.kind === 'text' && typeof fields.text === 'string') return update(withDesignInstanceContent(node, fields.path, { kind: 'text', text: fields.text }));
      if (child?.kind === 'image' && typeof fields.assetPath === 'string') return update(withDesignInstanceContent(node, fields.path, { kind: 'image', assetPath: fields.assetPath }));
      return unavailable('Use a projected text or image path with fields.text or fields.assetPath, or fields.value:null to reset.');
    }
    default: return unavailable('Unsupported layer command. Inspect mode:"capabilities" for available actions.');
  }
}
