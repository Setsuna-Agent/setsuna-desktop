import type { DesktopImageDataResult, DesktopScreenshotRequest, DesktopScreenshotShortcuts } from '@setsuna-desktop/contracts';
import type { BrowserWindow, GlobalShortcut } from 'electron';

const keyNames = new Map(Object.entries({
  ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up',
  Backquote: '`', Backslash: '\\', BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.',
  Minus: '-', Equal: '=', Semicolon: ';', Quote: "'", Slash: '/',
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec',
}));

// Accept the editor's canonical KeyboardEvent.code bindings only. Never register bare typing keys.
function accelerator(binding: string): string | undefined {
  if (!/^(Control\+)?(Alt\+)?(Shift\+)?(Meta\+)?[A-Za-z0-9]+$/u.test(binding)) return;
  const parts = binding.split('+');
  const code = parts.pop()!;
  const fn = /^F(?:[1-9]|1\d|2[0-4])$/u.test(code);
  if (!fn && !parts.some(part => part !== 'Shift')) return;
  let key = keyNames.get(code);
  if (/^(?:Key[A-Z]|Digit\d)$/u.test(code)) key = code.slice(-1);
  if (/^Numpad\d$/u.test(code)) key = 'num' + code.slice(-1);
  if (fn || /^(?:Space|Enter|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown)$/u.test(code)) key = code;
  if (key) return [...parts.map(part => part === 'Meta' ? 'Command' : part), key].join('+');
}

function isShortcuts(value: unknown): value is DesktopScreenshotShortcuts {
  const valid = (list: unknown) => Array.isArray(list) && list.length <= 32
    && list.every(binding => typeof binding === 'string' && binding.length <= 80);
  return !!value && typeof value === 'object' && 'capture' in value && valid(value.capture)
    && 'hideWindow' in value && valid(value.hideWindow) && 'recording' in value && typeof value.recording === 'boolean';
}

type Options = {
  keys: Pick<GlobalShortcut, 'register' | 'unregister' | 'isRegistered'>;
  captureWithoutWindow(): Promise<DesktopImageDataResult | null>;
  openWindow(): Promise<void>;
};

/** Bind once per process, even when several conversation windows share the same preferences. */
export class ScreenshotShortcuts {
  private windows: BrowserWindow[] = [];
  private readonly recording = new Set<BrowserWindow>();
  private readonly registered = new Map<string, boolean>();
  private bindings: DesktopScreenshotShortcuts | undefined;
  private pending: DesktopImageDataResult | undefined;

  constructor(private readonly options: Options) {}

  update(window: BrowserWindow, value: unknown): string[] {
    if (!isShortcuts(value)) throw new Error('Invalid screenshot shortcuts.');
    if (!this.windows.includes(window)) this.track(window);
    if (value.recording) this.recording.add(window);
    else this.recording.delete(window);
    this.bindings = value;
    if (this.pending) {
      this.send(window, { result: this.pending });
      this.pending = undefined;
    }
    return this.sync();
  }

  private track(window: BrowserWindow) {
    const contents = window.webContents;
    const focus = () => { this.windows = [window, ...this.windows.filter(other => other !== window)]; };
    const remove = () => {
      window.off('focus', focus);
      window.off('closed', remove);
      contents.off('render-process-gone', remove);
      this.windows = this.windows.filter(other => other !== window);
      if (this.recording.delete(window)) this.sync();
    };
    this.windows.push(window);
    if (window.isFocused()) focus();
    window.on('focus', focus);
    window.once('closed', remove);
    contents.once('render-process-gone', remove);
  }

  private sync(): string[] {
    const { keys } = this.options;
    const desired = new Map<string, { binding: string; hide: boolean }>();
    const failed: string[] = [];
    if (this.bindings && !this.recording.size) {
      for (const hide of [false, true]) {
        for (const binding of hide ? this.bindings.hideWindow : this.bindings.capture) {
          const key = accelerator(binding);
          if (key) desired.set(key, { binding, hide });
          else failed.push(binding);
        }
      }
    }
    for (const key of this.registered.keys()) {
      if (desired.has(key)) continue;
      keys.unregister(key);
      this.registered.delete(key);
    }
    for (const [key, { binding, hide }] of desired) {
      if (!this.registered.has(key)) {
        try {
          if (keys.isRegistered(key) || !keys.register(key, () => this.trigger(key))) {
            failed.push(binding);
            continue;
          }
        } catch {
          failed.push(binding);
          continue;
        }
      }
      this.registered.set(key, hide);
    }
    return failed;
  }

  private send(window: BrowserWindow, request: DesktopScreenshotRequest) {
    window.webContents.send('desktop:screenshot-shortcut', request);
  }

  private trigger(key: string) {
    const hideWindow = this.registered.get(key);
    if (hideWindow === undefined || this.pending) return;
    const owner = this.windows[0];
    if (owner) this.send(owner, { hideWindow });
    else void this.captureWithoutWindow().catch(error => console.error('[screenshot] background capture failed', error));
  }

  private async captureWithoutWindow() {
    // Closing the last macOS window leaves the app running. Copy, save, pin and cancel need no renderer.
    const result = await this.options.captureWithoutWindow();
    if (!result || !this.bindings) return;
    const owner = this.windows[0];
    if (owner) return this.send(owner, { result });
    this.pending = result;
    try { await this.options.openWindow(); }
    catch (error) { this.pending = undefined; throw error; }
  }

  dispose() {
    this.bindings = undefined;
    this.pending = undefined;
    this.sync();
  }
}
