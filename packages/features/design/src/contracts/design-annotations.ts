import { FeatureOperationFailure } from '@setsuna-desktop/feature-core/operation';
import { parseDesignColor } from './design-color.js';
import { designFontWeights, type DesignFontWeight } from './design-fonts.js';
import { parseDesignId } from './design-resource-id.js';

type AnnotationPoint = Readonly<{ x: number; y: number }>;
export type DesignAnnotationAnchor = AnnotationPoint & Readonly<{ frameId?: string }>;
export type DesignAnnotationSize = Readonly<{ width: number; height: number }>;
export const defaultDesignNoteSize: DesignAnnotationSize = { width: 184, height: 96 };
export const defaultDesignHighlightSize: DesignAnnotationSize = { width: 160, height: 88 };
export const designAnnotationAlignments = ['left', 'center', 'right'] as const;
export const designAnnotationLineStyles = ['solid', 'dashed', 'dotted'] as const;
export const designAnnotationLeaderEnds = ['arrow', 'triangle', 'dot', 'none'] as const;
export const designAnnotationLeaderRoutes = ['straight', 'elbow', 'curve'] as const;
export const designAnnotationLeaderModes = ['tail', 'line'] as const;
export type DesignAnnotationLeaderMode = (typeof designAnnotationLeaderModes)[number];
export const designAnnotationDefaults = {
  typography: { fontSize: 14, fontWeight: 500, lineHeight: 1.5, textAlign: 'left' },
  leader: { width: 1.25, style: 'solid', end: 'arrow', route: 'straight' },
  highlight: { fillOpacity: 0.24, width: 2, style: 'solid' },
  diameter: 24,
} as const;
export const designAnnotationLimits = {
  fontSize: { min: 8, max: 96 },
  lineHeight: { min: 0.5, max: 4 },
  lineWidth: { min: 0.5, max: 12 },
  fillOpacity: { min: 0, max: 1 },
  diameter: { min: 12, max: 96 },
} as const;

export type DesignNoteTypography = Readonly<{
  fontSize?: number;
  fontWeight?: DesignFontWeight;
  lineHeight?: number;
  textAlign?: (typeof designAnnotationAlignments)[number];
  color?: string;
}>;
export type DesignAnnotationLine = Readonly<{ width?: number; style?: (typeof designAnnotationLineStyles)[number] }>;
export type DesignAnnotationLeader = DesignAnnotationLine & Readonly<{
  mode?: DesignAnnotationLeaderMode;
  color?: string;
  end?: (typeof designAnnotationLeaderEnds)[number];
  route?: (typeof designAnnotationLeaderRoutes)[number];
  /** Canvas offset from the top-left corner of the note, before zoom. */
  bend?: AnnotationPoint;
}>;

export function designAnnotationLeaderMode(leader?: DesignAnnotationLeader): DesignAnnotationLeaderMode {
  // Older documents may already have authored line settings without an explicit mode.
  return leader?.mode ?? (leader ? 'line' : 'tail');
}

export type DesignAnnotationStyle = 'solid' | 'outline' | 'square';
type Appearance = Readonly<{ color?: string; style?: DesignAnnotationStyle }>;
type Note = Readonly<{ kind: 'note'; text: string; size?: DesignAnnotationSize; target?: DesignAnnotationAnchor;
  typography?: DesignNoteTypography; leader?: DesignAnnotationLeader }>;
type Highlight = Readonly<{ kind: 'highlight'; size: DesignAnnotationSize; fillOpacity?: number; stroke?: DesignAnnotationLine }>;
type Marker = Readonly<{ kind: 'number'; diameter?: number }>;
export type DesignAnnotationContent = Appearance & (Note | Highlight | Marker);
export type DesignAnnotation = Appearance & Readonly<{ id: string; anchor: DesignAnnotationAnchor }> &
  (Note | Highlight | (Marker & Readonly<{ number: number }>));

export type DesignAnnotationUpdate = Omit<Appearance, 'color'> & Readonly<{
  color?: string | null;
  anchor?: DesignAnnotationAnchor;
  size?: DesignAnnotationSize;
  target?: DesignAnnotationAnchor | null;
  text?: string;
  number?: number;
  typography?: DesignNoteTypography;
  leader?: DesignAnnotationLeader;
  fillOpacity?: number;
  stroke?: DesignAnnotationLine;
  diameter?: number;
}>;

export type DesignAnnotationEdit =
  | Readonly<{ kind: 'addAnnotation'; annotationId: string; anchor: DesignAnnotationAnchor; content: DesignAnnotationContent }>
  | (Readonly<{ kind: 'updateAnnotation'; annotationId: string }> & DesignAnnotationUpdate)
  | Readonly<{ kind: 'removeAnnotation'; annotationId: string }>;

type HasFrame = (id: string) => boolean;

export function parseDesignAnnotations(value: unknown, hasFrame: HasFrame): readonly DesignAnnotation[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value)) throw invalidAnnotation('Expected a list of design annotations.');
  const ids = new Set<string>();
  const annotations = value.map((item): DesignAnnotation => {
    const annotation = record(item);
    const id = parseDesignId(annotation.id);
    if (ids.has(id)) throw invalidAnnotation('Duplicate design annotation ID.');
    ids.add(id);
    const anchor = parseDesignAnnotationAnchor(annotation.anchor);
    const content = parseContent(annotation);
    return content.kind === 'number'
      ? { id, anchor, ...content, number: parseNumber(annotation.number) }
      : { id, anchor, ...content };
  });
  return removeOrphanedDesignAnnotations(annotations, hasFrame);
}

export function parseDesignAnnotationEdit(value: Record<string, unknown>): DesignAnnotationEdit | undefined {
  switch (value.kind) {
    case 'addAnnotation':
      return { kind: value.kind, annotationId: parseDesignId(value.annotationId), anchor: parseDesignAnnotationAnchor(value.anchor),
        content: parseContent(record(value.content)) };
    case 'updateAnnotation': {
      const update = {
        style: parseStyle(value.style),
        color: value.color === null ? null : optional(value.color, parseAnnotationColor),
        anchor: optional(value.anchor, parseDesignAnnotationAnchor),
        size: optional(value.size, parseSize),
        target: value.target === null ? null : optional(value.target, parseDesignAnnotationAnchor),
        text: optional(value.text, parseText),
        number: optional(value.number, parseNumber),
        typography: optional(value.typography, parseTypography),
        leader: optional(value.leader, parseLeader),
        fillOpacity: optional(value.fillOpacity, (input) => boundedNumber(input, 'fill opacity', designAnnotationLimits.fillOpacity)),
        stroke: optional(value.stroke, (input) => lineOptions(record(input))),
        diameter: optional(value.diameter, (input) => boundedNumber(input, 'marker diameter', designAnnotationLimits.diameter)),
      };
      if (Object.values(update).every((field) => field === undefined)) throw invalidAnnotation('Choose a change for the design annotation.');
      return { kind: value.kind, annotationId: parseDesignId(value.annotationId), ...update };
    }
    case 'removeAnnotation':
      return { kind: value.kind, annotationId: parseDesignId(value.annotationId) };
  }
}

export function applyDesignAnnotationEdit(current: readonly DesignAnnotation[], edit: DesignAnnotationEdit, hasFrame: HasFrame) {
  if ('anchor' in edit && edit.anchor?.frameId && !hasFrame(edit.anchor.frameId)) {
    throw invalidAnnotation('The annotation frame is no longer in the draft.');
  }
  const existing = current.find(({ id }) => id === edit.annotationId);
  if (edit.kind === 'addAnnotation') {
    if (existing) throw invalidAnnotation('That annotation ID is already in use.');
    const { annotationId: id, anchor, content } = edit;
    verifyStyle(content.kind, content.style);
    if (content.kind === 'note') verifyTarget(content.target, hasFrame);
    if (content.kind !== 'number') return [...current, { id, anchor, ...content }];
    const number = current.reduce((largest, item) => item.kind === 'number' ? Math.max(largest, item.number) : largest, 0) + 1;
    if (!Number.isSafeInteger(number)) throw invalidAnnotation('The next annotation number is out of range.');
    return [...current, { id, anchor, ...content, number }];
  }
  if (!existing) throw invalidAnnotation('The annotation is no longer in the draft.');
  if (edit.kind === 'removeAnnotation') return current.filter((item) => item !== existing);
  if (existing.kind === 'note') verifyTarget(edit.target ?? undefined, hasFrame);
  const updated = updateDesignAnnotation(existing, edit);
  return current.map((item) => item === existing ? updated : item);
}

export function removeOrphanedDesignAnnotations(annotations: readonly DesignAnnotation[] | undefined, hasFrame: HasFrame) {
  if (!annotations?.length) return;
  const missing = (anchor: DesignAnnotationAnchor | undefined) => anchor?.frameId && !hasFrame(anchor.frameId);
  const hasMissingAnchor = (item: DesignAnnotation) => missing(item.anchor) || item.kind === 'note' && missing(item.target);
  if (!annotations.some(hasMissingAnchor)) return annotations;
  const surviving = annotations.flatMap((item) => missing(item.anchor) ? []
    : [item.kind === 'note' && missing(item.target) ? { ...item, target: undefined } : item]);
  return surviving.length ? surviving : undefined;
}

export function updateDesignAnnotation(annotation: DesignAnnotation, edit: DesignAnnotationUpdate): DesignAnnotation {
  const { style, color, anchor, text, target, number, size, typography, leader, fillOpacity, stroke, diameter } = edit;
  verifyStyle(annotation.kind, style);
  if (annotation.kind !== 'note' && (text !== undefined || target !== undefined || typography !== undefined || leader !== undefined)
    || annotation.kind !== 'highlight' && (fillOpacity !== undefined || stroke !== undefined)
    || annotation.kind !== 'number' && (number !== undefined || diameter !== undefined)
    || annotation.kind === 'number' && size !== undefined) throw invalidAnnotation('That change does not apply to this annotation.');
  const appearance = { style: style ?? annotation.style, color: color === null ? undefined : color ?? annotation.color,
    anchor: anchor ?? annotation.anchor };
  if (annotation.kind === 'note') {
    return { ...annotation, ...appearance, text: text ?? annotation.text, size: size ?? annotation.size,
      target: target === null ? undefined : target ?? annotation.target,
      typography: typography ? { ...annotation.typography, ...typography } : annotation.typography,
      leader: leader ? { ...annotation.leader, ...leader } : annotation.leader };
  }
  if (annotation.kind === 'highlight') return { ...annotation, ...appearance, size: size ?? annotation.size,
    fillOpacity: fillOpacity ?? annotation.fillOpacity, stroke: stroke ? { ...annotation.stroke, ...stroke } : annotation.stroke };
  return { ...annotation, ...appearance, number: number ?? annotation.number, diameter: diameter ?? annotation.diameter };
}

function verifyTarget(target: DesignAnnotationAnchor | undefined, hasFrame: HasFrame) {
  if (target?.frameId && !hasFrame(target.frameId)) throw invalidAnnotation('The callout target frame is no longer in the draft.');
}

export function parseDesignAnnotationAnchor(input: unknown): DesignAnnotationAnchor {
  const value = record(input);
  const { frameId } = value;
  return { ...parsePoint(value), frameId: frameId === undefined ? undefined : parseDesignId(frameId) };
}

function parsePoint({ x, y }: Record<string, unknown>): AnnotationPoint {
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
    throw invalidAnnotation('Invalid annotation position.');
  }
  return { x, y };
}

function parseContent(input: Record<string, unknown>): DesignAnnotationContent {
  const appearance = parseAppearance(input);
  verifyStyle(input.kind, appearance.style);
  if (input.kind === 'number') return { kind: 'number', ...appearance,
    diameter: optional(input.diameter, (value) => boundedNumber(value, 'marker diameter', designAnnotationLimits.diameter)) };
  if (input.kind === 'note') return { kind: 'note', ...appearance, text: parseText(input.text),
    size: optional(input.size, parseSize), target: optional(input.target, parseDesignAnnotationAnchor),
    typography: optional(input.typography, parseTypography), leader: optional(input.leader, parseLeader) };
  if (input.kind === 'highlight') return { kind: 'highlight', ...appearance, size: parseSize(input.size),
    fillOpacity: optional(input.fillOpacity, (value) => boundedNumber(value, 'fill opacity', designAnnotationLimits.fillOpacity)),
    stroke: optional(input.stroke, (value) => lineOptions(record(value))) };
  throw invalidAnnotation('Unsupported annotation type.');
}

function parseAppearance(input: Record<string, unknown>): Appearance {
  return { style: parseStyle(input.style), color: optional(input.color, parseAnnotationColor) };
}

function parseStyle(style: unknown): DesignAnnotationStyle | undefined {
  if (style !== undefined && style !== 'solid' && style !== 'outline' && style !== 'square') {
    throw invalidAnnotation('Unsupported annotation style.');
  }
  return style;
}

function parseTypography(input: unknown): DesignNoteTypography | undefined {
  const value = record(input);
  return definedOptions({
    fontSize: optional(value.fontSize, (input) => boundedNumber(input, 'font size', designAnnotationLimits.fontSize)),
    fontWeight: optional(value.fontWeight, (input) => choice(input, designFontWeights, 'font weight')),
    lineHeight: optional(value.lineHeight, (input) => boundedNumber(input, 'line height', designAnnotationLimits.lineHeight)),
    textAlign: optional(value.textAlign, (input) => choice(input, designAnnotationAlignments, 'text alignment')),
    color: optional(value.color, parseAnnotationColor),
  });
}

function lineOptions(value: Record<string, unknown>): DesignAnnotationLine | undefined {
  return definedOptions({
    width: optional(value.width, (input) => boundedNumber(input, 'line width', designAnnotationLimits.lineWidth)),
    style: optional(value.style, (input) => choice(input, designAnnotationLineStyles, 'line style')),
  });
}

function parseLeader(input: unknown): DesignAnnotationLeader | undefined {
  const value = record(input);
  return definedOptions({ ...lineOptions(value), color: optional(value.color, parseAnnotationColor),
    mode: optional(value.mode, (input) => choice(input, designAnnotationLeaderModes, 'leader mode')),
    end: optional(value.end, (input) => choice(input, designAnnotationLeaderEnds, 'line ending')),
    route: optional(value.route, (input) => choice(input, designAnnotationLeaderRoutes, 'line route')),
    bend: optional(value.bend, (input) => parsePoint(record(input))) });
}

function definedOptions<T extends object>(options: T): T | undefined {
  // A partial style edit must not clear options that weren't sent.
  const entries = Object.entries(options).filter(([, value]) => value !== undefined);
  return entries.length ? Object.fromEntries(entries) as T : undefined;
}

function choice<T extends string | number>(input: unknown, values: readonly T[], field: string): T {
  const value = values.find((option) => option === input);
  if (value === undefined) throw invalidAnnotation(`Unsupported annotation ${field}.`);
  return value;
}

function boundedNumber(input: unknown, field: string, { min, max }: Readonly<{ min: number; max: number }>) {
  if (typeof input !== 'number' || !Number.isFinite(input) || input < min || input > max) {
    throw invalidAnnotation(`Annotation ${field} must be between ${min} and ${max}.`);
  }
  return input;
}

function parseAnnotationColor(input: unknown) {
  return parseDesignColor(input).slice(0, 7);
}

function verifyStyle(kind: unknown, style: DesignAnnotationStyle | undefined) {
  if (style === 'square' && kind !== 'number') throw invalidAnnotation('The square style requires a number marker.');
}

function parseSize(input: unknown): DesignAnnotationSize {
  const { width, height } = record(input);
  if (typeof width !== 'number' || typeof height !== 'number'
    || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw invalidAnnotation('Annotation dimensions must be positive.');
  }
  return { width, height };
}

function parseNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw invalidAnnotation('Invalid design annotation number.');
  return value;
}

function optional<T>(value: unknown, parse: (input: unknown) => T): T | undefined {
  return value === undefined ? undefined : parse(value);
}

function parseText(value: unknown) {
  if (typeof value !== 'string') throw invalidAnnotation('Note text must be a string.');
  return value;
}

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalidAnnotation('Invalid design annotation.');
  return input as Record<string, unknown>;
}

function invalidAnnotation(message: string) {
  return new FeatureOperationFailure({ code: 'INVALID_INPUT', message, retryable: false });
}
