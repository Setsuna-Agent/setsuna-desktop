import { splitDesignColor } from '../../contracts/design-color.js';
import { designLayerImagePaths } from '../../contracts/design-image-references.js';
import { designFrameMask } from '../../contracts/design-references.js';
import type { DesignNode, DesignPaint, DesignText, DesignTextRun } from '../../contracts/document.js';
import { projectDesignScriptOutput } from '../canvas/design-script-layers.js';
import { designShaderUniformValue, readDesignShaderUniforms } from '../shaders/design-shader-uniforms.js';
import { intersectBounds, type Bounds } from '../design-geometry.js';
import { designFills, visibleDesignStrokes } from '../design-paint.js';
import { paintedBounds, type DesignExportSelection } from '../export/design-export-scene.js';
import { designTextSegments } from '../text/design-rich-text.js';
import { designAuditBoardRoot } from './design-audit-siblings.js';
import { reportedContrast, designContrastRatio, designLuminance, minimumTextContrast, suggestTextColor } from './design-text-contrast.js';
import type { DesignReportView } from './design-layout-report.js';

// Expand only the canvas's completed script results, once per report. Generated nodes
// supply background paint without becoming inspection targets or triggering script execution.
export function contrastSamplingView(view: DesignReportView): DesignReportView {
  if (!view.scriptResults?.size || !view.layoutEngine) return view;
  const { document, scene } = projectDesignScriptOutput(view.projected, view.scene, view.scriptResults, view.layoutEngine);
  return { ...view, projected: document, scene };
}

function canSamplePaint(view: DesignReportView, { shader }: DesignPaint) {
  if (!shader) return true;
  const source = view.shaderSources?.get(shader.assetPath);
  // A time-varying shader changes between the ink and background passes. A cropped
  // backdrop cannot reconstruct pixels outside the glyph bounds.
  return source && readDesignShaderUniforms(source).every((uniform) => uniform.kind !== 'time'
    && (uniform.kind !== 'sampler' || designShaderUniformValue(uniform, shader).kind === 'image'));
}

// Crop to glyphs in the same paint context used by the solid-color check.
function contrastScene(view: DesignReportView, target: string, bounds: Bounds) {
  const { projected, scene } = view;
  const nodes: Record<string, DesignNode> = Object.create(null);
  const paths = new Set<string>();
  let reachedText = false;
  let hasForeground = false;
  let foregroundBlends = false;
  let unsupported = false;
  function recordForeground(paints: readonly DesignPaint[]) {
    hasForeground = true;
    foregroundBlends ||= paints.some((paint) => paint.blendMode && paint.blendMode !== 'normal');
  }
  function visit(id: string, area: Bounds): boolean {
    const node = projected.nodes[id];
    if (!scene[id].visible || node.opacity === 0) return false;
    const hit = intersectBounds(paintedBounds(node, scene[id]), area);
    if (!hit && (node.kind !== 'frame' || node.clip !== false)) return false;
    const above = reachedText;
    if (id === target) reachedText = true;
    if (hit) {
      const paints = [...designFills(node), ...(node.strokes ?? [])].filter((paint) => !paint.hidden && paint.opacity !== 0);
      if (node.kind === 'script' || node.kind === 'web' || paints.some((paint) => !canSamplePaint(view, paint))) unsupported = true;
      if (above) recordForeground(paints);
      for (const path of designLayerImagePaths(node, true)) paths.add(path);
    }
    if (node.kind === 'frame') {
      const mask = designFrameMask(projected, node);
      const childIds: string[] = [];
      const inner = node.clip === false ? area : intersectBounds(area, scene[id].paintBounds);
      const clip = inner && mask ? intersectBounds(inner, scene[mask.id].paintBounds) : inner;
      if (clip) {
        for (const child of node.childIds) {
          if (child !== mask?.id && visit(child, clip)) childIds.push(child);
        }
      }
      if (!hit && !childIds.length) return false;
      // A frame can draw its outlines over its children.
      if (!above && reachedText) {
        const strokes = visibleDesignStrokes(node);
        if (strokes.length) recordForeground(strokes);
      }
      if (mask) { nodes[mask.id] = mask.node; childIds.push(mask.id); }
      nodes[id] = { ...node, childIds };
    } else nodes[id] = node;
    return true;
  }
  const ids: string[] = [];
  const board = designAuditBoardRoot(view, target);
  for (const root of board ? [board] : projected.rootIds) {
    if (visit(root, bounds)) ids.push(root);
  }
  if (!reachedText || unsupported) return;
  return { selection: { document: { ...projected, nodes, rootIds: ids }, scene, ids }, paths, hasForeground, foregroundBlends };
}

function paintsInk(paint: DesignPaint) {
  return !paint.hidden && paint.opacity !== 0 && Boolean(paint.gradient || paint.image || paint.shader || splitDesignColor(paint.color).opacity > 0);
}

function markedText(text: DesignText, color: (run?: DesignTextRun) => string, strokeColor = color()): DesignText {
  const filled = designFills(text).some(paintsInk);
  const strokes = visibleDesignStrokes(text).filter((stroke) => stroke.width > 0 && paintsInk(stroke));
  return {
    ...text, opacity: 1, shadow: undefined, fills: filled ? [{ color: color() }] : [],
    strokes: strokes.map(({ width, alignment, join }) => ({ color: strokeColor, width, alignment, join })),
    runs: text.runs?.map((run) => {
      if (run.color && !splitDesignColor(run.color).opacity) return run;
      return { ...run, color: filled || run.color ? color(run) : undefined };
    }),
  };
}

function glyphMask(view: DesignReportView, target: string, text: DesignText): DesignExportSelection | undefined {
  // Alpha measures painted glyph coverage. The marker color identifies each run's threshold.
  const color = (run?: DesignTextRun) => minimumTextContrast(text, run) === 3 ? '#0000ff' : '#ff0000';
  let strokeColor: string = color();
  if (visibleDesignStrokes(text).some(paintsInk)) {
    const colors = new Set(designTextSegments(text.text, text.runs).filter((part) => part.text.trim()).map((part) => color(part.run)));
    // Strokes are shared by the whole layer. One color cannot encode mixed thresholds on outlines.
    if (colors.size > 1) return;
    strokeColor = colors.values().next().value ?? strokeColor;
  }
  const nodes: Record<string, DesignNode> = { [target]: markedText(text, color, strokeColor) };
  let root = target;
  for (let id = view.scene[root].parentId; id; id = view.scene[id].parentId) {
    const parent = view.projected.nodes[id];
    if (parent.kind !== 'frame') break;
    const mask = designFrameMask(view.projected, parent);
    if (mask) nodes[mask.id] = mask.node;
    nodes[id] = { ...parent, opacity: 1, fills: [], strokes: [], shadow: undefined, childIds: mask ? [root, mask.id] : [root] };
    root = id;
  }
  return { document: { ...view.projected, nodes, rootIds: [root] }, scene: view.scene, ids: [root] };
}

function fullCoverageByte(background: number, composite: number, coverage: number) {
  return Math.max(0, Math.min(255, Math.round(background + (composite - background) / coverage)));
}

function differentPixel(a: Uint8ClampedArray, b: Uint8ClampedArray, i: number) {
  return a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3];
}

export function sampledTextContrast(bg: Uint8ClampedArray, ink: Uint8ClampedArray, coverage: Uint8ClampedArray,
  visibleAt?: (offset: number) => boolean | undefined, editableInk?: DesignText) {
  let measured = false;
  let covered = false;
  let incomplete = false;
  let darkest = 1;
  let lightest = 0;
  let worst: { ratio: number; minimum: number } | null = null;
  for (let i = 0; i < coverage.length; i += 4) {
    const alpha = coverage[i + 3] / 255;
    // Edge pixels blend against the background. Ignore the faint fringe and recover the
    // full-coverage ink from the composited pixel, retaining layer and fill opacity.
    if (alpha < 0.5) continue;
    if (bg[i + 3] !== 255) { incomplete = true; continue; }
    if (visibleAt && !differentPixel(bg, ink, i)) {
      const visible = visibleAt(i);
      if (visible === undefined) { incomplete = true; continue; }
      if (!visible) { covered = true; continue; }
    }
    measured = true;
    const r = fullCoverageByte(bg[i], ink[i], alpha);
    const g = fullCoverageByte(bg[i + 1], ink[i + 1], alpha);
    const b = fullCoverageByte(bg[i + 2], ink[i + 2], alpha);
    const light = designLuminance(bg[i], bg[i + 1], bg[i + 2]);
    darkest = Math.min(darkest, light);
    lightest = Math.max(lightest, light);
    const ratio = designContrastRatio(designLuminance(r, g, b), light);
    const minimum = coverage[i] > coverage[i + 2] ? 4.5 : 3;
    if (ratio < minimum && (!worst || ratio / minimum < worst.ratio / worst.minimum)) worst = { ratio, minimum };
  }
  if (worst) return { ...worst, ratio: reportedContrast(worst),
    suggestedColor: editableInk && !incomplete ? suggestTextColor(editableInk, worst.minimum, darkest, lightest) : undefined };
  return (measured || covered) && !incomplete ? null : undefined;
}

export async function sampleDesignTextContrast(view: DesignReportView, id: string, node: DesignText, visible: Bounds) {
  view.signal?.throwIfAborted();
  const x = Math.floor(visible.x);
  const y = Math.floor(visible.y);
  const bounds = { x, y, width: Math.ceil(visible.x + visible.width) - x, height: Math.ceil(visible.y + visible.height) - y };
  // Small punctuation and thin strokes can fall entirely between pixels at 1x.
  // Prefer 2x while keeping each bitmap within the same allocation budget.
  const pixels = bounds.width * bounds.height;
  const edge = Math.max(bounds.width, bounds.height);
  if (pixels > 1_048_576 || edge > 4096) return;
  const pixelRatio = pixels * 4 <= 1_048_576 && edge * 2 <= 4096 ? 2 : 1;
  const scene = contrastScene(view, id, bounds);
  if (!scene || (scene.paths.size && !view.loadImage)) return;
  const maskSelection = glyphMask(view, id, node);
  if (!maskSelection) return;
  const { selection, hasForeground, foregroundBlends } = scene;
  try {
    const images = new Map(await Promise.all([...scene.paths].map(async (path) => [path, await view.loadImage!(path)] as const)));
    view.signal?.throwIfAborted();
    const { readDesignPixels } = await import('../export/export-design-png.js');
    // Allow the canvas to paint and scope/revision changes to cancel between sampled layers.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    view.signal?.throwIfAborted();
    const withoutText = new Set(Object.keys(selection.document.nodes));
    withoutText.delete(id);
    const sample = (layers: DesignExportSelection) => readDesignPixels(layers, bounds, images, pixelRatio, view.shaderSources);
    const background = sample({ ...selection, paintedLayerIds: withoutText });
    const ink = sample(selection);
    const mask = readDesignPixels(maskSelection, bounds, images, pixelRatio);
    const probes = new Map<string, Uint8ClampedArray>();
    // Equal pixels can mean 1:1 contrast or an opaque cover. Change only this glyph's ink
    // to tell them apart, lazily, when intersecting foreground paint makes it ambiguous.
    function visibleAt(offset: number) {
      for (const color of ['#000000', '#ffffff']) {
        let pixels = probes.get(color);
        if (!pixels) {
          const nodes = { ...selection.document.nodes, [id]: markedText(node, () => color) };
          pixels = sample({ ...selection, document: { ...selection.document, nodes } });
          probes.set(color, pixels);
        }
        if (differentPixel(background, pixels, offset)) return true;
      }
      // Nonlinear blend modes can map both probes to the same color while retaining other ink colors.
      return foregroundBlends ? undefined : false;
    }
    let editableInk = !hasForeground;
    for (let parent = view.scene[id].parentId; parent && editableInk; parent = view.scene[parent].parentId) {
      editableInk = (view.projected.nodes[parent].opacity ?? 1) === 1;
    }
    return sampledTextContrast(background, ink, mask, hasForeground ? visibleAt : undefined, editableInk ? node : undefined);
  } catch {
    // Missing assets or unreadable pixels leave only this text layer unverified.
    view.signal?.throwIfAborted();
  }
}
