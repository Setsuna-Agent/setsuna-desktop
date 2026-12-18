import { designTaskRecord } from '../../contracts/design-task.js';
import { isDesignSvgRoot, parseDesignEdit, parseDesignStrokeStack, type DesignEdit } from '../../contracts/document.js';
import { toWorld } from '../design-geometry.js';
import { readDesignLucideSource } from '../vectors/design-lucide-catalog.js';
import { insertDesignSvg, readDesignSvg, type DesignSvgPlacement } from '../vectors/design-svg-import.js';
import type { DesignCommandContext } from './design-command.js';
import { designPlacement } from './layout/design-layer-geometry.js';
import { textArg } from './design-editor-tools.js';

type Fields = Record<string, unknown>;
const insertFields = ['icon', 'markup', 'name', 'x', 'y', 'width', 'height', 'strokes', 'bounds'];
const replaceFields = ['markup', 'name', 'strokes', 'bounds', 'allowModified'];

function placement(fields: Fields, inLayout: boolean, replace?: DesignSvgPlacement['replace']): DesignSvgPlacement {
  const unknown = Object.keys(fields).find((key) => !(replace ? replaceFields : insertFields).includes(key));
  if (unknown) throw new Error('Unknown SVG field: ' + unknown);
  const { bounds, name, strokes } = fields;
  if (bounds !== undefined && bounds !== 'viewport' && bounds !== 'content') throw new Error('SVG bounds must be "viewport" or "content".');
  function coordinate(key: string) {
    const value = fields[key];
    if (value === undefined) return;
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Expected a finite SVG ' + key + '.');
    return value;
  }
  return { bounds, replace, name: name === undefined ? undefined : textArg(name, 'SVG name'),
    strokes: strokes === undefined ? undefined : parseDesignStrokeStack(strokes),
    x: coordinate('x'), y: coordinate('y'), width: coordinate('width'), height: coordinate('height'),
    absolute: inLayout && (fields.x !== undefined || fields.y !== undefined) ? true : undefined };
}

async function source(fields: Fields) {
  if (fields.icon === undefined) return { markup: textArg(fields.markup, 'SVG markup') };
  if (fields.markup !== undefined) throw new Error('Supply either markup or icon.');
  const icon = await readDesignLucideSource(textArg(fields.icon, 'icon'));
  if (!icon) throw new Error('Unknown Lucide icon.');
  return icon;
}

// Cache parsed glyphs only while building this tree. Each occurrence still owns its paint and placement.
export function designIconFields() {
  const icons = new Map<string, Awaited<ReturnType<typeof readDesignSvg>>>();
  return async ({ icon, color, strokeWidth, strokes, geometry, ...layer }: Fields): Promise<Fields> => {
    const key = textArg(icon, 'icon name');
    let asset = icons.get(key);
    if (!asset) {
      asset = await readDesignSvg(await source({ icon: key }));
      icons.set(key, asset);
    }
    if (geometry !== undefined || (strokes !== undefined && (color !== undefined || strokeWidth !== undefined))) {
      throw new Error('Use color and strokeWidth or a strokes array for an icon. Geometry comes from the glyph.');
    }
    const bounds = placement({ x: 0, y: 0, width: layer.width, height: layer.height }, false);
    const { edits } = insertDesignSvg(asset, null, { x: 0, y: 0 }, undefined, key, bounds);
    const root = edits[0];
    if (root.kind !== 'insert' || root.node.kind !== 'vector') throw new Error('Expected a vector icon.');
    const node = root.node;
    const outline = node.strokes?.map(stroke => ({
      ...stroke, color: color ?? stroke.color, width: strokeWidth ?? stroke.width,
    }));
    return { ...node, ...layer, kind: 'vector', strokes: strokes ?? outline };
  };
}

export async function planDesignSvgInsertion(view: DesignCommandContext, parent: string | null, fields: Fields, signal: AbortSignal, space?: unknown) {
  const frame = parent ? view.document.nodes[parent] : undefined;
  const box = parent ? view.scene[parent] : undefined;
  const center = box ? toWorld(box, { x: box.width / 2, y: box.height / 2 }) : { x: 0, y: 0 };
  const inLayout = frame?.kind === 'frame' && !!frame.layout;
  const keys = ['svgs', 'icons'].filter((key) => fields[key] !== undefined);
  const items = keys.length ? keys.flatMap((key) => {
    const values = fields[key];
    if (!Array.isArray(values) || values.length > 64) throw new Error('Expected an array of up to 64 entries in fields.' + key);
    return values.map((item: unknown, index) => ({ item, index, batch: key }));
  }) : [{ item: fields, index: 0, batch: undefined }];
  if (!items.length || items.length > 64 || (keys.length && Object.keys(fields).length !== keys.length)) {
    throw new Error('Supply one SVG or 1 to 64 items in svgs and icons combined.');
  }
  const ids: string[] = [];
  const edits: DesignEdit[] = [];
  for (const { index, item, batch } of items) {
    signal.throwIfAborted();
    try {
      const entry = designTaskRecord(item);
      if (batch === 'icons') textArg(entry.icon, 'icon name');
      const options = placement(designPlacement(view, parent, entry, space), inLayout);
      const asset = await readDesignSvg(await source(entry));
      const plan = insertDesignSvg(asset, parent, center, box, 'SVG', options);
      ids.push(plan.id);
      edits.push(...plan.edits.map(parseDesignEdit));
    } catch (error) {
      if (!batch) throw error;
      throw new Error('fields.' + batch + '[' + index + ']: ' + (error instanceof Error ? error.message : String(error)));
    }
  }
  return { ids, edits };
}

export async function planDesignSvgReplacement(view: DesignCommandContext, id: string, fields: Fields) {
  const node = view.document.nodes[id];
  if (!isDesignSvgRoot(node)) throw new Error('Choose an editable SVG vector or SVG group.');
  if (fields.allowModified !== undefined && typeof fields.allowModified !== 'boolean') throw new Error('allowModified must be a boolean.');
  const options = placement(fields, false, { id, node, allowModified: fields.allowModified });
  const asset = await readDesignSvg({ markup: textArg(fields.markup, 'SVG markup') });
  const plan = insertDesignSvg(asset, view.scene[id].parentId, node, undefined, 'SVG', options);
  return { ids: [id], edits: plan.edits.map(parseDesignEdit) };
}
