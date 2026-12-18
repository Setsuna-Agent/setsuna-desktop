import type { DesignNode } from '../document.js';
import type { designActions } from '../design-task.js';

export const designLayerKinds = ['frame', 'rectangle', 'ellipse', 'vector', 'text', 'image', 'web', 'script'] as const;
type Kind = DesignNode['kind'];
type Action = typeof designActions[number];
const common = ['name', 'context', 'x', 'y', 'width', 'widthMode', 'minWidth', 'maxWidth', 'rotation', 'flipX', 'flipY',
  'opacity', 'hidden', 'locked', 'absolute', 'strokes', 'shadow', 'interaction', 'variableIds'] satisfies (keyof DesignNode)[];
const rounded = ['cornerRadius', 'cornerRadii'] as const;
const specific = {
  frame: [...rounded, 'clip', 'role', 'variableModeIds', 'variantName'],
  rectangle: [...rounded], ellipse: [], vector: ['geometry'],
  text: ['text', 'fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'lineHeight', 'letterSpacing', 'textAlign', 'runs', 'textStyleId'],
  image: ['assetPath', 'crop', 'fit'], web: [...rounded, 'url', 'zoom', 'deviceId'], script: ['scriptPath', 'scriptInputs'],
} satisfies { [K in Kind]: (keyof Extract<DesignNode, { kind: K }>)[] };

// These are valid on some stored nodes but cannot be assigned by update.
export const structuralFieldHints: Record<string, string> = {
  kind: 'Insert a new layer of the required kind.', childIds: 'Use insert, reparent or reorder.',
  svgSource: 'Use insertSvg or replaceSvg.', instanceOf: 'Use insertInstance or variant.',
  contentOverrides: 'Use override on the instance.', maskId: 'Use mask with fields.maskId or removeMask.',
  group: 'Use group or ungroup.', component: 'Use component.', componentSet: 'Use createVariant.',
  componentSlot: 'Slots are managed by createVariant.', layout: 'Use layout or removeLayout. Insert accepts layout on frames.',
};

function designFieldHints(kind: Kind): Record<string, string> {
  const clip = kind === 'frame' ? 'Use clip on the frame.' : 'Use clip:true on a parent frame.';
  const hints: Record<string, string> = { visible: 'Use hidden:true to hide or hidden:false to show.', clipContent: clip, clipsContent: clip };
  if (kind === 'image') hints.cornerRadius = hints.cornerRadii = 'Wrap the image in a frame with cornerRadius and clip:true.';
  if (kind === 'text') hints.height = hints.heightMode = 'Text height follows content and wrapping width.';
  return hints;
}

export function designUnknownField(kind: Kind, key: string) {
  const hints = designFieldHints(kind);
  const suggestion = Object.hasOwn(hints, key) ? hints[key] : 'Inspect mode:"capabilities" with layerKind:"' + kind + '".';
  return 'Unknown field "' + key + '" on ' + kind + '. ' + suggestion;
}

export function designLayerCapabilities(input: unknown) {
  const kind = designLayerKinds.find((item) => item === input);
  if (!kind) throw new Error('Specify layerKind from ' + designLayerKinds.join(', ') + '.');
  const editableFields = [...common, ...(kind === 'text' ? [] : ['height', 'heightMode']), ...(kind === 'image' ? [] : ['fills']), ...specific[kind]];
  const supportedActions: Action[] = ['update', 'bindTokens', 'duplicate', 'delete', 'replace', 'reparent', 'reorder', 'front', 'back',
    'align', 'group', 'frame', 'layout', 'component', 'mask', 'addNote'];
  if (kind === 'frame') supportedActions.push('insert', 'alternatives', 'paste', 'insertSvg', 'insertInstance', 'freehand', 'ungroup', 'removeMask',
    'removeLayout', 'createVariant', 'variant', 'override', 'detach');
  if (kind === 'script') supportedActions.push('convertScript');
  if (kind === 'vector' || kind === 'frame') supportedActions.push('replaceSvg');
  if (kind === 'vector' || kind === 'rectangle' || kind === 'ellipse') supportedActions.push('union', 'subtract');
  return { kind, editableFields, supportedActions, unsupportedFields: { ...structuralFieldHints, ...designFieldHints(kind) },
    units: { lengths: 'px', rotation: 'degrees', opacity: '0..1',
      lineHeight: kind === 'text' ? 'Multiplier or {value:28,unit:"px"}. Pixels convert to a multiplier using fontSize.' : undefined },
    conditions: { mask: 'Select siblings including a visible closed shape. Set fields.maskId or use the topmost layer as mask.',
      component: kind === 'frame' ? 'createVariant needs a master. variant, override and detach need an instance. Insert into non-instance frames.' : undefined } };
}
