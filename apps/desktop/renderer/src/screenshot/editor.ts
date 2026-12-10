import type { ScreenshotEditorBridge, ScreenshotOutput } from '@setsuna-desktop/contracts';
import { trackPointerDrag } from '@setsuna-desktop/renderer-ui/pointer-drag';
import { createPainter, fontFamily, startMark, updateMark, type Mark, type Options } from './drawing.js';
import { between, clamp, constrain, handles, inside, resize, type Handle, type Point, type Rect } from './geometry.js';
import { createToolbar, iconButton, type Translate } from './toolbar.js';
import { afterPaint, openPicker } from './picker.js';
import { clipScreenshot, decodeScreenshot } from './image.js';
import './editor.css';

declare global { interface Window { screenshotEditor: ScreenshotEditorBridge } }

type Gesture =
  | { kind: 'select'; start: Point; previous: Rect | null }
  | { kind: 'move'; start: Point; original: Rect }
  | { kind: 'resize'; handle: Handle; original: Rect }
  | { kind: 'draw'; mark: Mark };

function openEditor(image: HTMLImageElement, bridge: ScreenshotEditorBridge, t: Translate, imageBounds: Rect, initialCrop?: Rect) {
  const stage = document.querySelector<HTMLElement>('#stage')!;
  const selection = document.querySelector<HTMLElement>('#selection')!;
  const canvas = document.querySelector<HTMLCanvasElement>('#marks')!;
  const painter = createPainter(image);
  const frame: Rect = { x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight };
  document.body.classList.remove('picking');
  document.body.classList.add('region');
  Object.assign(stage.style, {
    inset: 'auto', left: imageBounds.x + 'px', top: imageBounds.y + 'px',
    width: imageBounds.width + 'px', height: imageBounds.height + 'px',
  });
  const options: Options = { color: '#f04747', width: 2, filled: false, fontSize: 20, blockSize: 12, radius: 0, shadow: false };
  const marks: Mark[] = [];
  const undone: Mark[] = [];
  let crop: Rect | null = { ...frame };
  if (initialCrop) {
    const sx = frame.width / imageBounds.width, sy = frame.height / imageBounds.height;
    const x = Math.floor(initialCrop.x * sx), y = Math.floor(initialCrop.y * sy);
    crop = { x, y, width: Math.ceil((initialCrop.x + initialCrop.width) * sx) - x,
      height: Math.ceil((initialCrop.y + initialCrop.height) * sy) - y };
  }
  let gesture: Gesture | null = null;
  let textEditor: HTMLTextAreaElement | null = null;
  let painting = 0;
  let finishing = false;
  const bar = createToolbar(t, options, {
    change: layout, undo: () => history(false), redo: () => history(true), cancel: () => bridge.cancel(), finish,
  });
  for (const handle of handles) {
    const grip = document.createElement('span');
    grip.className = 'handle';
    grip.dataset.handle = handle;
    selection.append(grip);
  }

  const scaleX = () => frame.width / stage.clientWidth;
  const scaleY = () => frame.height / stage.clientHeight;
  function point(event: PointerEvent, bounds = stage.getBoundingClientRect()) {
    return constrain({
      x: Math.round((event.clientX - bounds.left) * frame.width / bounds.width),
      y: Math.round((event.clientY - bounds.top) * frame.height / bounds.height),
    }, frame);
  }

  function layout() {
    const rect = crop && crop.width > 0 && crop.height > 0 ? crop : null;
    const view = rect && { x: rect.x / scaleX(), y: rect.y / scaleY(), width: rect.width / scaleX(), height: rect.height / scaleY() };
    selection.hidden = !view;
    selection.style.cursor = bar.tool === 'select' ? 'move' : bar.tool === 'text' ? 'text' : 'crosshair';
    if (view) {
      clipScreenshot(image, view, { x: 0, y: 0, width: stage.clientWidth, height: stage.clientHeight }, options.radius);
      Object.assign(selection.style, {
        left: view.x + 'px', top: view.y + 'px', width: view.width + 'px', height: view.height + 'px',
        borderRadius: options.radius + 'px',
      });
      selection.classList.toggle('shadow', options.shadow);
    }
    const bounds = stage.getBoundingClientRect();
    bar.place(view && { ...view, x: view.x + bounds.left, y: view.y + bounds.top }, rect, !!gesture && gesture.kind !== 'draw');
    bar.history(marks.length > 0, undone.length > 0);
    schedulePaint();
  }

  function schedulePaint() {
    if (painting) return;
    painting = requestAnimationFrame(() => {
      painting = 0;
      if (!crop || !crop.width || !crop.height) return;
      const pending = gesture?.kind === 'draw' ? gesture.mark : null;
      canvas.hidden = !marks.length && !pending;
      if (canvas.hidden) return;
      if (canvas.width !== crop.width) canvas.width = crop.width;
      if (canvas.height !== crop.height) canvas.height = crop.height;
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(1, 0, 0, 1, -crop.x, -crop.y);
      ctx.clearRect(crop.x, crop.y, crop.width, crop.height);
      for (const mark of marks) painter.paint(ctx, mark);
      if (pending) painter.paint(ctx, pending);
    });
  }

  function commit(mark: Mark) {
    marks.push(mark);
    undone.length = 0;
    layout();
  }
  function history(redo: boolean) {
    if (gesture || textEditor) return;
    const from = redo ? undone : marks;
    const mark = from.pop();
    if (mark) (redo ? marks : undone).push(mark);
    layout();
  }

  function beginText(at: Point) {
    const field = document.createElement('textarea');
    const { color, fontSize } = options;
    const size = fontSize * scaleX();
    const available = (crop!.x + crop!.width - at.x) / scaleX();
    field.setAttribute('aria-label', t('Text annotation', '文字标注'));
    field.spellcheck = false;
    field.wrap = 'off';
    Object.assign(field.style, {
      left: at.x / scaleX() + 'px', top: at.y / scaleY() + 'px', color,
      font: fontSize + 'px/1.25 ' + fontFamily, maxWidth: Math.max(12, available) + 'px',
    });
    field.onkeydown = (event) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); field.value = ''; field.blur(); }
      else if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); field.blur(); }
      event.stopPropagation();
    };
    field.onblur = () => {
      textEditor = null;
      field.remove();
      if (field.value.trim()) commit({ kind: 'text', at, text: field.value, color, size });
    };
    textEditor = field;
    stage.append(field);
    field.focus();
  }

  async function finish(action: ScreenshotOutput) {
    if (finishing || !crop || !crop.width || !crop.height || gesture) return;
    finishing = true;
    textEditor?.blur();
    try {
      bridge.finish(action, await painter.exportPng(crop, marks, options, scaleX()));
    } catch {
      bridge.fail();
    }
  }

  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || gesture || finishing || event.target === textEditor) return;
    // The first click outside the color panel dismisses it without marking the image.
    if (document.querySelector(':popover-open')) return;
    event.preventDefault();
    textEditor?.blur();
    stage.focus({ preventScroll: true });
    const at = point(event);
    const handle = (event.target as HTMLElement).dataset.handle as Handle | undefined;
    let active: Gesture;
    if (crop && handle) {
      active = { kind: 'resize', handle, original: crop };
    } else if (!crop || !inside(at, crop)) {
      active = { kind: 'select', start: at, previous: crop };
    } else if (bar.tool === 'select') {
      active = { kind: 'move', start: at, original: crop };
    } else if (bar.tool === 'text') {
      beginText(at);
      return;
    } else {
      active = { kind: 'draw', mark: startMark(bar.tool, at, options, scaleX()) };
    }
    gesture = active;
    trackPointerDrag(stage, event, new AbortController(), {
      move(input) {
        updateGesture(active, input, false);
        if (active.kind === 'draw') schedulePaint();
        else layout();
      },
      finish(input) {
        updateGesture(active, input, true);
        gesture = null;
        if (active.kind === 'draw') {
          const { mark } = active;
          if (!('end' in mark) || mark.start.x !== mark.end.x || mark.start.y !== mark.end.y) {
            commit(mark);
            return;
          }
        }
        layout();
      },
      cancel() {
        if (active.kind === 'select') crop = active.previous;
        if (active.kind === 'move' || active.kind === 'resize') crop = active.original;
        gesture = null;
        layout();
      },
    });
    layout();
  });

  function updateGesture(active: Gesture, event: PointerEvent, final: boolean) {
    const bounds = stage.getBoundingClientRect();
    const at = point(event, bounds);
    if (active.kind === 'draw') {
      if (active.mark.kind === 'pen' && !final) {
        // Keep the curve between displayed frames when Chromium batches movement samples.
        for (const sample of event.getCoalescedEvents?.() ?? []) {
          updateMark(active.mark, constrain(point(sample, bounds), crop!));
        }
      }
      updateMark(active.mark, constrain(at, crop!));
      return;
    }
    if (active.kind === 'select' || active.kind === 'resize') {
      const next = active.kind === 'select' ? between(active.start, at) : resize(active.original, active.handle, at);
      // Keep the existing mask while a drag has zero area, including when a resize handle crosses its anchor.
      if (next.width && next.height) crop = next;
      else if (final) crop = active.kind === 'select' ? active.previous : active.original;
    } else {
      const { start, original } = active;
      crop = { ...original, x: clamp(original.x + at.x - start.x, 0, frame.width - original.width),
        y: clamp(original.y + at.y - start.y, 0, frame.height - original.height) };
    }
  }
  stage.addEventListener('dblclick', () => {
    if (!crop) { crop = { ...frame }; layout(); }
    else if (bar.tool === 'select') void finish('attach');
  });
  window.addEventListener('resize', layout);
  window.addEventListener('contextmenu', (event) => {
    if (textEditor || event.target instanceof HTMLInputElement || document.querySelector(':popover-open')) return;
    event.preventDefault();
    bridge.cancel();
  });
  window.addEventListener('keydown', (event) => {
    if (event.isComposing || textEditor || document.querySelector(':popover-open')) return;
    const key = event.key.toLowerCase();
    if (key === 'escape') bridge.cancel();
    else if ((event.metaKey || event.ctrlKey) && key === 'z') history(event.shiftKey);
    else if ((event.metaKey || event.ctrlKey) && key === 'y') history(true);
    else if ((event.metaKey || event.ctrlKey) && key === 'c') void finish('copy');
    else if ((event.metaKey || event.ctrlKey) && key === 's') void finish('save');
    else if (key === 'enter' && !(event.target instanceof HTMLButtonElement || event.target instanceof HTMLInputElement)) void finish('attach');
    else return;
    event.preventDefault();
  });
  layout();
}

async function start() {
  const bridge = window.screenshotEditor;
  const frame = location.hash === '#pick' ? await openPicker(bridge) : await bridge.load().then(async pinned =>
    pinned && { image: await decodeScreenshot(pinned.png), language: pinned.language, imageBounds: null });
  if (!frame) return;
  document.documentElement.lang = frame.language;
  const t: Translate = (en, zh) => frame.language === 'zh-CN' ? zh : en;
  const { image } = frame;
  if (!image.isConnected) document.querySelector('#screen')!.replaceWith(image);
  image.removeAttribute('style');
  image.hidden = false;
  if (frame.imageBounds) {
    openEditor(image, bridge, t, frame.imageBounds, frame.initialCrop);
  } else {
    document.body.classList.add('pinned');
    document.body.append(iconButton('cancel', t('Close pinned image', '关闭贴图'), () => bridge.cancel()));
    window.addEventListener('keydown', (event) => { if (event.key === 'Escape') bridge.cancel(); });
  }
  // decode() makes pixels available before Chromium paints them. Reveal after a frame with the image.
  await afterPaint();
  bridge.ready();
}
void start().catch(() => window.screenshotEditor.fail());
