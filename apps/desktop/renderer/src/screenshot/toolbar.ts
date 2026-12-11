import type { ScreenshotOutput } from '@setsuna-desktop/contracts';
import type { Options, Shape, Tool } from './marks.js';
import { colorPicker } from './color-picker.js';
import { clamp, type Point, type Rect } from './geometry.js';

export type Translate = (english: string, chinese: string) => string;
const paths = {
  select: 'M5 3 20 14l-8 1-4 7-3-19Z',
  shapes: 'M12 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4 M21 15a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z',
  rectangle: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z',
  ellipse: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  line: 'm4 20 16-16', arrow: 'M4 20 20 4 M9 4h11v11',
  pen: 'm4 16 11-11 4 4L8 20l-5 1 1-5Z M13 7l4 4 M15 5l2-2a2 2 0 0 1 2 0l2 2a2 2 0 0 1 0 2l-2 2',
  text: 'M3 20 11 4h2l8 16 M6 15h12',
  mosaic: 'M3 10l7-7 M3 16 16 3 M3 21 21 3 M9 21 21 9 M15 21l6-6',
  pin: 'M8 3h8l-1 6 4 5v1H5v-1l4-5-1-6Z M12 15v7',
  copy: 'M8 7h10a2 2 0 0 1 2 2v11H8V7Z M5 16H3V3h12v1',
  undo: 'M9 5 3 10l6 5 M4 10h10a6 6 0 0 1 0 12',
  redo: 'm15 5 6 5-6 5 M20 10H10a6 6 0 0 0 0 12',
  remove: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 10v7 M14 10v7',
  save: 'M12 3v12 m-5-5 5 5 5-5 M4 16v4h16v-4',
  cancel: 'm5 5 14 14 M19 5 5 19', attach: 'm3 13 6 6L21 6',
  fill: 'M5 5h14v14H5z',
  grip: 'M9 6h.1 M15 6h.1 M9 12h.1 M15 12h.1 M9 18h.1 M15 18h.1',
};

export function iconButton(icon: keyof typeof paths, label: string, onClick?: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', paths[icon]);
  if (icon === 'fill') path.setAttribute('fill', 'currentColor');
  svg.append(path);
  button.append(svg);
  if (onClick) button.addEventListener('click', onClick);
  return button;
}

function range(label: string, value: number, min: number, max: number, update: (n: number) => void) {
  const field = document.createElement('label');
  const input = document.createElement('input');
  const output = document.createElement('span');
  output.className = 'range-value';
  output.setAttribute('aria-hidden', 'true');
  field.className = 'range-field';
  field.append(label, input, output);
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.value = String(value);
  input.setAttribute('aria-label', label);
  const sync = () => {
    output.textContent = input.value;
    input.style.setProperty('--progress', (input.valueAsNumber - min) / (max - min) * 100 + '%');
    input.setAttribute('aria-valuetext', input.value + ' px');
  };
  sync();
  input.oninput = () => { sync(); update(input.valueAsNumber); };
  return field;
}

type Actions = {
  change(): void; undo(): void; redo(): void; deleteSelected(): void; cancel(): void; finish(action: ScreenshotOutput): void;
};
const shapes: Shape[] = ['rectangle', 'ellipse', 'line'];
const isShape = (tool: Tool): tool is Shape => shapes.some((shape) => shape === tool);

export function createToolbar(t: Translate, options: Options, actions: Actions) {
  const cropBar = document.querySelector<HTMLElement>('#crop-options')!;
  const bars = document.querySelector<HTMLElement>('#toolbars')!;
  const main = document.querySelector<HTMLElement>('#tools')!;
  const detail = document.querySelector<HTMLElement>('#tool-options')!;
  const size = document.createElement('output');
  const shadow = document.createElement('input');
  const shadowLabel = document.createElement('label');
  const ink = colorPicker(t, options.color, color => { options.color = color; });
  ink.panel.addEventListener('beforetoggle', () => requestAnimationFrame(actions.change));
  let tool: Tool = 'select';
  let lastShape: Shape = 'rectangle';
  let position: Point | null = null;
  size.className = 'dimensions';
  shadow.type = 'checkbox';
  shadow.setAttribute('role', 'switch');
  shadowLabel.className = 'shadow-field';
  shadow.onchange = () => { options.shadow = shadow.checked; actions.change(); };
  shadowLabel.append(t('Shadow', '阴影'), shadow);
  cropBar.append(size, range(t('Radius', '圆角'), options.radius, 0, 64, (n) => {
    options.radius = n;
    actions.change();
  }), shadowLabel);
  main.setAttribute('aria-label', t('Screenshot tools', '截图工具'));
  detail.setAttribute('aria-label', t('Tool options', '工具选项'));

  const toolButtons = new Map<string, HTMLButtonElement>();
  function addTool(key: 'select' | 'shapes' | 'arrow' | 'pen' | 'text' | 'mosaic', label: string) {
    const button = iconButton(key, label, () => {
      const next = key === 'shapes' ? lastShape : key;
      choose(next === tool ? 'select' : next);
    });
    button.setAttribute('aria-pressed', String(key === tool));
    toolButtons.set(key, button);
    main.append(button);
  }
  function divider() {
    const element = document.createElement('span');
    element.className = 'divider';
    main.append(element);
  }
  const grip = iconButton('grip', t('Move toolbar', '移动工具条'));
  grip.className = 'grip';
  let grab: Point | null = null;
  grip.onpointerdown = (event) => {
    if (event.button !== 0) return;
    const bounds = bars.getBoundingClientRect();
    grab = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    grip.setPointerCapture(event.pointerId);
  };
  grip.onpointermove = (event) => {
    if (!grab) return;
    position = { x: event.clientX - grab.x, y: event.clientY - grab.y };
    actions.change();
  };
  grip.onlostpointercapture = () => { grab = null; };
  grip.onkeydown = (event) => {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const bounds = bars.getBoundingClientRect();
    position = {
      x: bounds.x + (event.key === 'ArrowLeft' ? -12 : event.key === 'ArrowRight' ? 12 : 0),
      y: bounds.y + (event.key === 'ArrowUp' ? -12 : event.key === 'ArrowDown' ? 12 : 0),
    };
    actions.change();
    event.preventDefault();
  };
  main.append(grip);
  addTool('select', t('Select annotation', '选择标注'));
  addTool('shapes', t('Shapes', '形状'));
  addTool('arrow', t('Arrow', '箭头'));
  addTool('pen', t('Pen', '画笔'));
  addTool('text', t('Text', '文字'));
  addTool('mosaic', t('Mosaic', '马赛克'));
  divider();
  main.append(iconButton('pin', t('Pin to screen', '贴到屏幕'), () => actions.finish('pin')),
    iconButton('copy', t('Copy image', '复制图片'), () => actions.finish('copy')));
  divider();
  const undo = iconButton('undo', t('Undo', '撤销'), actions.undo);
  const redo = iconButton('redo', t('Redo', '重做'), actions.redo);
  const remove = iconButton('remove', t('Delete selected annotation', '删除所选标注'), actions.deleteSelected);
  const cancel = iconButton('cancel', t('Cancel', '取消'), actions.cancel);
  const confirm = iconButton('attach', t('Add to draft', '添加到草稿'), () => actions.finish('attach'));
  cancel.className = 'cancel';
  confirm.className = 'confirm';
  main.append(undo, redo, remove, iconButton('save', t('Save as PNG', '另存为 PNG'), () => actions.finish('save')), cancel, confirm);

  function choose(next: Tool) {
    tool = next;
    if (isShape(next)) lastShape = next;
    const group = isShape(next) ? 'shapes' : next;
    for (const [key, button] of toolButtons) button.setAttribute('aria-pressed', String(key === group));
    detail.replaceChildren();
    detail.hidden = tool === 'select';
    if (isShape(tool)) {
      const labels = { rectangle: t('Rectangle', '矩形'), ellipse: t('Ellipse', '椭圆'), line: t('Line', '直线') };
      const shapeGroup = document.createElement('div');
      shapeGroup.className = 'shape-group';
      shapeGroup.setAttribute('role', 'group');
      shapeGroup.setAttribute('aria-label', t('Shapes', '形状'));
      for (const shape of shapes) {
        const button = iconButton(shape, labels[shape], () => choose(shape));
        button.setAttribute('aria-pressed', String(tool === shape));
        shapeGroup.append(button);
      }
      detail.append(shapeGroup);
      if (tool !== 'line') {
        const fill = iconButton('fill', t('Solid fill', '实心填充'), () => {
          options.filled = !options.filled;
          fill.setAttribute('aria-pressed', String(options.filled));
        });
        fill.setAttribute('aria-pressed', String(options.filled));
        detail.append(fill);
      }
    }
    if (tool === 'mosaic') {
      detail.append(range(t('Block size', '块大小'), options.blockSize, 4, 40, (n) => { options.blockSize = n; }));
    } else if (tool !== 'select') {
      detail.append(tool === 'text'
        ? range(t('Font size', '字号'), options.fontSize, 10, 72, (n) => { options.fontSize = n; })
        : range(t('Width', '粗细'), options.width, 1, 16, (n) => { options.width = n; }));
      detail.append(ink.control);
    }
    actions.change();
  }

  function place(rect: Rect | null, pixelRect: Rect | null, dragging: boolean) {
    cropBar.hidden = !rect;
    bars.hidden = !rect || dragging;
    if (!rect || !pixelRect) return;
    size.value = pixelRect.width + ' × ' + pixelRect.height;
    const gap = 6;
    const align = (value: number, extent: number, viewport: number) => clamp(value, gap, viewport - extent - gap);
    cropBar.style.left = align(rect.x, cropBar.offsetWidth, innerWidth) + 'px';
    const topAbove = rect.y - cropBar.offsetHeight - gap;
    const cropTop = topAbove >= gap ? topAbove : align(rect.y + gap, cropBar.offsetHeight, innerHeight);
    cropBar.style.top = cropTop + 'px';
    if (bars.hidden) return;
    const height = bars.offsetHeight;
    const below = rect.y + rect.height + gap;
    const above = Math.min(rect.y, cropTop) - height - gap;
    const y = below + height + gap <= innerHeight ? below : above >= gap ? above : rect.y + rect.height - height - gap;
    // Keep the palette below its button. Move the stack up only by the space the open panel needs.
    let stackHeight = height;
    if (ink.panel.matches(':popover-open')) {
      ink.panel.style.maxHeight = Math.max(0, innerHeight - height - 3 * gap) + 'px';
      stackHeight += gap + ink.panel.offsetHeight;
    }
    bars.style.left = align(position?.x ?? rect.x + rect.width - bars.offsetWidth, bars.offsetWidth, innerWidth) + 'px';
    bars.style.top = align(position?.y ?? y, stackHeight, innerHeight) + 'px';
  }

  return {
    get tool() { return tool; }, place,
    select() { if (tool !== 'select') choose('select'); },
    editActions(canUndo: boolean, canRedo: boolean, hasSelection: boolean) {
      undo.disabled = !canUndo;
      redo.disabled = !canRedo;
      // Committing text on blur can change selection between pressing and releasing another tool.
      remove.disabled = !hasSelection;
    },
  };
}
