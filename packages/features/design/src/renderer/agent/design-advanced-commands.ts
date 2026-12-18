import { designBrushPresets, designPencilPresets } from '../../contracts/index.js';
import { designTaskRecord, requestedDesignRootEdit } from '../../contracts/design-task.js';
import { parseDesignEdit } from '../../contracts/document.js';
import { parseDesignLibraryPath } from '../../contracts/design-resource-id.js';
import { defaultVariableCollectionId, designVariableCollections, planDesignVariableMove } from '../../contracts/design-variable-collections.js';
import { freehandDesignNode, clampDrawingWidth, type DrawingSample } from '../canvas/design-drawing.js';
import { convertDesignScript } from '../canvas/design-script-layers.js';
import { createDesignVariant, planDesignComponentInsertion } from '../components/design-library.js';
import { planDesignLibraryUnlink } from '../components/design-library-unlink.js';
import { dropDesignLayer } from '../design-canvas-edits.js';
import { planDesignTokenBindings } from './design-token-bindings.js';
import { designPlacement } from './layout/design-layer-geometry.js';
import { planDesignLayerInsertion } from './design-insert-layers.js';
import { planDesignNote } from './design-note-command.js';
import { parseDesignClipboard, planClipboardPaste } from '../context/design-layer-clipboard.js';
import { canDropDesignLayer, designLayerOrder } from '../design-layer-drop.js';
import { planDesignSvgInsertion, planDesignSvgReplacement } from './design-svg-command.js';
import { planDesignCommand, type DesignCommandContext, type DesignCommandPlan } from './design-command.js';
import { textArg, type DesignEditorTools } from './design-editor-tools.js';

type Args = Record<string, unknown>;
function finite(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Expected a finite coordinate.');
  return value;
}
function drawing(fields: Args) {
  if (!Array.isArray(fields.points) || !fields.points.length || fields.points.length > 8192) throw new Error('Expected 1 to 8192 drawing samples.');
  const samples: DrawingSample[] = fields.points.map((item) => {
    const point = designTaskRecord(item);
    return { x: finite(point.x), y: finite(point.y), pressure: point.pressure === undefined ? undefined : finite(point.pressure) };
  });
  const ink = designTaskRecord(fields.ink);
  const preset = [...designBrushPresets, ...designPencilPresets].find((value) => value === ink.preset);
  if (!preset) throw new Error('Unknown drawing preset.');
  const color = textArg(ink.color, 'ink color');
  return freehandDesignNode([samples[0], ...samples.slice(1)], { preset, paint: { color }, width: clampDrawingWidth(finite(ink.width)) });
}

export async function planEditorCommand(view: DesignCommandContext, editor: DesignEditorTools | undefined, ids: readonly string[], args: Args,
  wholeDocument: boolean, permits: (id: string) => boolean, signal: AbortSignal, libraryId?: string): Promise<DesignCommandPlan> {
  const { document, projected, resources, scene } = view;
  const fields = args.fields === undefined ? {} : designTaskRecord(args.fields);
  const id = ids[0];
  const node = document.nodes[id];
  const parent = ids.length === 1 && node?.kind === 'frame' && !node.instanceOf && !scene[id]?.locked ? id : null;
  const rootEdit = requestedDesignRootEdit(args);
  const root = !ids.length && (wholeDocument || rootEdit === 'insert');
  const requireContainer = () => { if (!root && !parent) throw new Error('Choose one editable parent frame.'); };
  const requireLayer = () => { if (ids.length !== 1 || !node || scene[id]?.locked) throw new Error('Choose one editable layer.'); };
  const requireDocument = () => { if (!wholeDocument) throw new Error('Start a whole-document task to edit shared resources.'); };
  switch (args.action) {
    case 'alternatives': {
      if (!editor || !Array.isArray(args.ids) || args.ids.length !== ids.length) throw new Error('Specify [] for new alternatives or distinct existing artboard IDs.');
      const { planDesignAlternatives } = await import('../alternatives/plan-design-alternatives.js');
      return planDesignAlternatives(view, ids, fields, editor.translate, signal);
    }
    case 'addNote': return planDesignNote(view, ids, fields);
    case 'bindTokens': {
      const explicit = args.ids === undefined ? undefined : new Set(ids);
      return planDesignTokenBindings(view, fields, ids, permits, explicit);
    }
    case 'paste':
    case 'replace': {
      if (args.action === 'replace') requireLayer(); else requireContainer();
      if (fields.detached !== undefined && typeof fields.detached !== 'boolean') throw new Error('fields.detached must be a boolean.');
      if (!editor) throw new Error('Clipboard unavailable.');
      const content = await editor.client.assets.output.readDesignLayers();
      signal.throwIfAborted();
      if (!content) throw new Error(editor.translate('feature.design.emptyClipboard'));
      const plan = planClipboardPaste({ copied: parseDesignClipboard(content), ...view, documentRef: editor.ref, selectedId: id ?? null,
        target: { id: id ?? null }, detached: fields.detached === true, replace: args.action === 'replace', translate: editor.translate });
      if (!plan) throw new Error('Cannot paste into a locked frame.');
      return plan;
    }
    case 'insert':
    case 'insertSvg': {
      requireContainer();
      const { beforeId, ...content } = fields;
      if (beforeId != null && (typeof beforeId !== 'string' || !designLayerOrder(document, parent).ids.includes(beforeId))) {
        throw new Error('beforeId must identify a sibling in the destination frame.');
      }
      let plan;
      if (args.action === 'insert') {
        if (!editor) throw new Error('Editor unavailable.');
        const place = (layer: unknown) => designPlacement(view, parent, designTaskRecord(layer), args.coordinateSpace);
        const placed = args.coordinateSpace === undefined ? content : Array.isArray(content.layers)
          ? { ...content, layers: content.layers.map(place) } : place(content);
        plan = await planDesignLayerInsertion(placed, parent, editor.translate, signal);
      } else plan = await planDesignSvgInsertion(view, parent, content, signal, args.coordinateSpace);
      // Each root moves to the same anchor in input order. Children keep their own order.
      if (beforeId != null) for (const nodeId of plan.ids) plan.edits.push({ kind: 'reorder', nodeId, beforeId });
      return plan;
    }
    case 'replaceSvg':
      requireLayer();
      return planDesignSvgReplacement(view, id, fields);
    case 'createVariant': {
      requireLayer();
      const box = scene[id].paintBounds;
      const right = document.rootIds.reduce((edge, rootId) => {
        const bounds = scene[rootId].paintBounds;
        return Math.max(edge, bounds.x + bounds.width);
      }, box.x + box.width);
      const plan = createDesignVariant(document, id, textArg(fields.name, 'variant name'), {
        x: fields.x === undefined ? right + 24 : finite(fields.x), y: fields.y === undefined ? box.y : finite(fields.y),
      }, fields.layerName === undefined ? undefined : textArg(fields.layerName, 'layer name'));
      if (!plan) throw new Error('Choose a component definition.');
      return { ids: [plan.id], edits: plan.edits };
    }
    case 'insertInstance': {
      requireContainer();
      const plan = editor && planDesignComponentInsertion({ ...view,
        sourceId: textArg(args.mode, 'source component'), target: root ? { root: true } : { selectedId: parent } });
      if (!plan || !plan.edits.some((edit) => edit.kind === 'insert' && edit.nodeId === plan.id && edit.parentId === parent)) {
        throw new Error('Component does not fit in the target.');
      }
      return { ids: [plan.id], edits: plan.edits };
    }
    case 'freehand': {
      requireContainer();
      const nodeId = crypto.randomUUID();
      return { ids: [nodeId], edits: [parseDesignEdit({ kind: 'insert', nodeId, parentId: parent, node: drawing(fields) })] };
    }
    case 'convertScript': {
      if (!ids.length) throw new Error('Choose editable script layers.');
      const plans = ids.map((scriptId) => {
        const script = document.nodes[scriptId];
        const result = editor?.scripts.get(scriptId);
        if (script?.kind !== 'script' || scene[scriptId].locked || !result) throw new Error('Expected editable script output for ' + scriptId);
        return convertDesignScript(scriptId, script, scene[scriptId].parentId, result);
      });
      return { ids: plans.map((plan) => plan.frameId), edits: plans.flatMap((plan) => plan.edits) };
    }
    case 'reorder':
    case 'reparent': {
      requireLayer();
      const current = scene[id].parentId;
      const parentId = args.action === 'reorder' ? current : rootEdit === 'reparent' ? null : textArg(fields.parentId, 'destination parent');
      if ((parentId !== null && parentId !== current && !permits(parentId)) || !canDropDesignLayer(document, scene, id, parentId)) throw new Error('Invalid layer destination.');
      const beforeId = fields.beforeId == null ? null : textArg(fields.beforeId, 'sibling');
      if (beforeId && !designLayerOrder(document, parentId).ids.includes(beforeId)) throw new Error('Invalid sibling.');
      return { ids, edits: dropDesignLayer(document, scene, id, { parentId, beforeId }, projected) };
    }
    case 'setStyle': {
      requireDocument();
      if (fields.styles === undefined) return { ids: [], edits: [parseDesignEdit({ ...fields, kind: 'setStyle' })] };
      const entries = Object.entries(designTaskRecord(fields.styles));
      if (Object.keys(fields).length !== 1 || !entries.length || entries.length > 256) throw new Error('Supply fields.styles as a map of 1 to 256 style IDs to definitions.');
      const edits = entries.map(([styleId, style]) => {
        try { return parseDesignEdit({ kind: 'setStyle', styleId, style }); }
        catch (error) { throw new Error('fields.styles.' + styleId + ': ' + (error instanceof Error ? error.message : String(error))); }
      });
      return { ids: [], edits };
    }
    case 'setVariableCollection':
      requireDocument();
      return { ids: [], edits: [parseDesignEdit({ ...fields, kind: args.action })] };
    case 'moveVariable': {
      requireDocument();
      const styleId = textArg(fields.styleId, 'variable id');
      const collectionId = textArg(fields.collectionId, 'collection id');
      const style = document.styles?.[styleId];
      const collections = designVariableCollections(document.variableCollections);
      if (!style || style.kind === 'text' || !Object.hasOwn(collections, collectionId)) throw new Error('Invalid local variable or collection.');
      const source = collections[style.collectionId ?? defaultVariableCollectionId];
      return { ids: [], edits: planDesignVariableMove(styleId, style, source, { id: collectionId, collection: collections[collectionId] }) };
    }
    case 'linkLibrary':
    case 'unlinkLibrary': {
      requireDocument();
      const path = parseDesignLibraryPath(fields.path);
      if (args.action === 'unlinkLibrary') {
        const edits = planDesignLibraryUnlink(document, projected, resources, path);
        if (!edits) throw new Error('Library source unavailable.');
        return { ids: [], edits };
      }
      if (!editor) throw new Error('Library source unavailable.');
      const documentId = libraryId ?? (await editor.client.read({ ...editor.ref, path }, signal)).document.documentId;
      return { ids: [], edits: [{ kind: 'linkLibrary', documentId, path }] };
    }
    default: return planDesignCommand(view, ids, args);
  }
}
