import { hexToHsv, hsvToHex } from '@setsuna-desktop/renderer-ui/color';
import { clamp } from './geometry.js';
import type { Translate } from './toolbar.js';

const presets = ['#f04747', '#f29c38', '#e7cf3d', '#27a872', '#337fd7', '#9a5cca', '#24272c', '#ffffff'];

export function colorPicker(t: Translate, initial: string, update: (color: string) => void) {
  const template = document.querySelector<HTMLTemplateElement>('#annotation-color')!;
  const control = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  const trigger = control.querySelector<HTMLButtonElement>('.ink-trigger')!;
  const panel = control.querySelector<HTMLElement>('.ink-panel')!;
  const spectrum = control.querySelector<HTMLElement>('.ink-spectrum')!;
  const hue = control.querySelector<HTMLInputElement>('.ink-hue')!;
  const swatches = control.querySelector<HTMLElement>('.ink-presets')!;
  const code = control.querySelector<HTMLInputElement>('.ink-code input')!;
  const label = t('Color', '颜色');
  const fieldLabel = t('Saturation and brightness', '饱和度和亮度');
  trigger.title = label;
  trigger.setAttribute('aria-label', label);
  trigger.popoverTargetElement = panel;
  panel.setAttribute('aria-label', label);
  spectrum.setAttribute('aria-label', fieldLabel);
  hue.setAttribute('aria-label', t('Hue', '色相'));
  code.setAttribute('aria-label', label + ' (HEX)');

  let color = hexToHsv(initial);
  function render() {
    const hex = hsvToHex(color);
    control.style.setProperty('--ink', hex);
    panel.style.setProperty('--hue', String(color.h));
    spectrum.style.setProperty('--sat', color.s + '%');
    spectrum.style.setProperty('--val-y', (100 - color.v) + '%');
    spectrum.setAttribute('aria-valuenow', String(Math.round(color.s)));
    spectrum.setAttribute('aria-valuetext', hex.toUpperCase());
    hue.value = String(color.h);
    if (document.activeElement !== code) code.value = hex.toUpperCase();
    for (const button of presetButtons) button.setAttribute('aria-pressed', String(button.value === hex));
    update(hex);
  }
  function setFromHex(hex: string) { color = hexToHsv(hex, color); render(); }
  function close() { panel.hidePopover(); trigger.focus({ preventScroll: true }); }

  const presetButtons = presets.map(hex => {
    const button = document.createElement('button');
    button.type = 'button';
    button.value = hex;
    button.title = hex.toUpperCase();
    button.setAttribute('aria-label', hex);
    button.style.setProperty('--swatch', hex);
    button.onclick = () => { setFromHex(hex); close(); };
    return button;
  });
  swatches.append(...presetButtons);

  function sample(event: PointerEvent) {
    const bounds = spectrum.getBoundingClientRect();
    color.s = clamp((event.clientX - bounds.left) / bounds.width * 100, 0, 100);
    color.v = clamp((bounds.bottom - event.clientY) / bounds.height * 100, 0, 100);
    render();
  }
  spectrum.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    spectrum.setPointerCapture(event.pointerId);
    spectrum.focus({ preventScroll: true });
    sample(event);
  };
  spectrum.onpointermove = spectrum.onpointerup = event => {
    if (spectrum.hasPointerCapture(event.pointerId)) sample(event);
  };
  spectrum.onkeydown = event => {
    const step = event.shiftKey ? 10 : 1;
    switch (event.key) {
      case 'ArrowLeft': color.s = clamp(color.s - step, 0, 100); break;
      case 'ArrowRight': color.s = clamp(color.s + step, 0, 100); break;
      case 'ArrowDown': color.v = clamp(color.v - step, 0, 100); break;
      case 'ArrowUp': color.v = clamp(color.v + step, 0, 100); break;
      default: return;
    }
    event.preventDefault();
    render();
  };
  hue.oninput = () => { color.h = hue.valueAsNumber; render(); };
  code.onfocus = () => code.select();
  code.oninput = () => {
    const value = code.value.trim();
    if (/^#?[\da-f]{6}$/iu.test(value)) setFromHex('#' + value.replace(/^#/u, ''));
  };
  code.onblur = () => { code.value = hsvToHex(color).toUpperCase(); };
  panel.onkeydown = event => {
    if (!event.isComposing && (event.key === 'Escape' || (event.key === 'Enter' && event.target === code))) {
      event.preventDefault();
      close();
    }
    // Text editing and arrow keys belong to this popover while it is open.
    event.stopPropagation();
  };
  render();
  return { control, panel };
}
