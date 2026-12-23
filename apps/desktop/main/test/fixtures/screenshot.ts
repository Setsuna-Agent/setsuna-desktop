import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { platform as hostPlatform } from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, nativeImage, screen, systemPreferences, type WebContents } from 'electron';
import { captureScreenshot } from '../../src/screenshot/capture-screenshot.js';
import { bitmapFile, windowList } from './screenshot-window-list.js';

const root = process.argv[2];
app.setPath('userData', path.join(root, 'profile'));
app.getAppPath = () => root;
app.disableHardwareAcceleration();
if (hostPlatform() === 'darwin') app.setActivationPolicy('prohibited');

// Send real pointer input to a hidden editor so that pointer capture, canvas and preload run together.
async function drag(contents: WebContents, start: number[], end: number[], { transferCapture = false } = {}) {
  if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
  const send = (type: string, [x, y]: number[], buttons: number) =>
    contents.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
  await send('mousePressed', start, 1);
  let move = end;
  if (transferCapture) {
    // Move while pressed, then release over a different element before the next movement sample.
    await contents.executeJavaScript(`document.addEventListener('pointermove', e => document.body.setPointerCapture(e.pointerId), { once: true })`);
    move = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  }
  // The same CDP session delivers input in order. A physical release does not wait for a hidden compositor's move acknowledgement.
  const moved = (move[0] !== start[0] || move[1] !== start[1]) && send('mouseMoved', move, 1);
  await Promise.all([moved, send('mouseReleased', end, 0)]);
}

function click(contents: WebContents, label: string, closesWindow = false) {
  const selector = JSON.stringify('button[aria-label="' + label + '"]');
  // Return before dispatching an action that can destroy its renderer.
  return contents.executeJavaScript(`(() => {
    const button = document.querySelector(${selector});
    if (!button || button.disabled || button.hidden) throw new Error('Unavailable action: ' + ${selector});
    ${closesWindow ? 'setTimeout(() => button.click(), 0)' : 'button.click()'};
  })()`);
}

async function clickWithPointer(contents: WebContents, label: string) {
  const selector = JSON.stringify('button[aria-label="' + label + '"]');
  const point = await contents.executeJavaScript(`new Promise(resolve => requestAnimationFrame(() => {
    const { x, y, width, height } = document.querySelector(${selector}).getBoundingClientRect();
    resolve([x + width / 2, y + height / 2]);
  }))`);
  await drag(contents, point, point);
}

async function press(contents: WebContents, key: string, windowsVirtualKeyCode: number) {
  for (const type of ['keyDown', 'keyUp']) {
    await contents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode });
  }
}

async function main() {
  await app.whenReady();
  const owner = new BrowserWindow({ show: false });
  const bounds = { x: 0, y: 0, width: 720, height: 480 };
  const workArea = { x: 48, y: 24, width: bounds.width - 48, height: bounds.height - 24 };
  const display = { ...screen.getDisplayMatching(owner.getBounds()), bounds, workArea, scaleFactor: 2 };
  const external = { ...display, id: display.id + 1, scaleFactor: 1 };
  let displays = [display];
  // Synthetic display geometry and events should change together.
  const displayEvents = new EventEmitter();
  screen.on = (event, listener) => {
    displayEvents.on(event, listener);
    return screen;
  };
  screen.off = (event, listener) => {
    displayEvents.off(event, listener);
    return screen;
  };
  screen.getDisplayMatching = () => display;
  screen.getAllDisplays = () => displays;
  screen.getDisplayNearestPoint = () => displays[0];
  screen.getCursorScreenPoint = () => ({ x: 620, y: 380 });
  const physical = { x: -1440, y: 80, width: 1440, height: 960 };
  screen.dipToScreenRect = (_window, rect) => displays[0] === external && rect.x === external.bounds.x ? external.bounds : physical;
  const width = bounds.width * 2;
  const height = bounds.height * 2;
  const bitmap = Buffer.alloc(4 * width * height, 255);
  // The striped lower half makes an unmasked source pixel distinguishable from a mosaic block.
  for (let i = width * height / 2; i < width * height; i += 2) bitmap.fill(0, i * 4, i * 4 + 3);
  bitmap.set([0x56, 0x34, 0x12, 255], 4 * (760 * width + 1240));
  const fixture = nativeImage.createFromBitmap(bitmap, { width, height });
  const externalPixels = fixture.crop({ x: 0, y: height / 2, width: bounds.width, height: bounds.height });
  const mac = process.platform === 'darwin';
  const upper = { x: 120, y: 120, width: 560, height: 340 };
  let windowState: 'visible' | 'overlapped' | 'missing' = 'visible';
  const windowRequests: Array<Electron.Size | string> = [];
  let captureFailure = false;
  const visibilityAtCapture: boolean[] = [];
  let visible = true;
  let focused = true;
  owner.hide = () => { visible = focused = false; };
  owner.show = () => { visible = focused = true; };
  owner.showInactive = () => { visible = true; };
  owner.focus = () => { focused = true; };
  owner.isFocused = () => focused;
  owner.isVisible = () => visible;
  const keys = new Map<string, () => void>();
  globalShortcut.isRegistered = key => keys.has(key);
  globalShortcut.register = (key, callback) => { keys.set(key, callback); return true; };
  globalShortcut.unregister = key => { keys.delete(key); };
  systemPreferences.getMediaAccessStatus = () => captureFailure ? 'denied' : 'granted';
  const presented = new WeakSet<BrowserWindow>();
  const cleanDesktop = () => assert.ok(BrowserWindow.getAllWindows().every(w => !presented.has(w)),
    'screen pixels and window bounds must be sampled before any picker is shown');
  windowList.display = rect => {
    cleanDesktop();
    if (captureFailure) throw new Error('Display disconnected');
    visibilityAtCapture.push(visible);
    if (rect.x === physical.x) { assert.deepEqual(rect, physical); return bitmapFile(fixture); }
    assert.deepEqual(rect, external.bounds);
    return bitmapFile(externalPixels);
  };
  windowList.window = id => {
    assert.equal(id, '42', 'ask only the chosen window for its obscured pixels');
    windowRequests.push(id);
    return windowState === 'missing' ? Buffer.alloc(0) : fixture.crop(upper).toPNG();
  };
  desktopCapturer.getSources = async (options) => {
    assert.ok(mac, 'Windows captures the specified display or HWND directly');
    if (captureFailure) throw new Error('Display disconnected');
    const source = { display_id: String(display.id), id: 'screen:0:0', name: 'fixture', appIcon: nativeImage.createEmpty(), thumbnail: fixture };
    if (options.types.includes('window')) {
      windowRequests.push(options.thumbnailSize!);
      assert.equal(BrowserWindow.getAllWindows().length, 2, 'the selection mask stays in place while capturing the target window');
      if (windowState === 'missing') return [];
      return [{ ...source, id: 'window:17:0' }, { ...source, id: 'window:42:1', thumbnail: fixture.crop(upper) }];
    }
    cleanDesktop();
    visibilityAtCapture.push(visible);
    if (displays.length > 1) {
      // getSources fits every screen into the one requested thumbnail size.
      const size = options.thumbnailSize!;
      return [
        { ...source, thumbnail: fixture.resize(size) },
        { ...source, display_id: String(external.id), id: 'screen:1:0', thumbnail: externalPixels.resize(size) },
      ];
    }
    assert.deepEqual(options.thumbnailSize, { width, height });
    return [source];
  };

  windowList.read = () => {
    cleanDesktop();
    const front = mac ? { x: 60, y: 60, width: 280, height: 170 } : { ...upper, x: physical.x + upper.x, y: physical.y + upper.y };
    if (windowState === 'missing') front.x -= mac ? 80 : 160;
    const covering = windowState === 'overlapped' ? [{ id: '99', x: front.x + 90, y: front.y + 80, width: 20, height: 20 }] : [];
    return [...covering, { id: '42', ...front }, { id: '17', ...(mac ? bounds : physical) }];
  };

  let onReady: (window: BrowserWindow) => void = () => undefined;
  const systemUiOverrides: string[] = [];
  app.on('browser-window-created', (_event, window) => {
    window.showInactive = () => { presented.add(window); onReady(window); };
    window.show = () => {
      assert.equal(keys.size, 0, 'only the annotation phase may take keyboard focus');
      presented.add(window);
      onReady(window);
    };
    window.focus = () => {
      assert.ok(presented.has(window), 'annotation focuses the existing Windows picker');
      assert.equal(keys.size, 0);
      onReady(window);
    };
    window.setVisibleOnAllWorkspaces = () => undefined;
    // Observe these native requests without changing the desktop running the test.
    window.setSimpleFullScreen = window.setFullScreen = (enabled) => {
      if (enabled) systemUiOverrides.push('fullscreen');
    };
    window.setKiosk = enabled => { if (enabled) systemUiOverrides.push('kiosk'); };
    window.setAlwaysOnTop = () => undefined;
  });
  async function startPicker(hideWindow: boolean) {
    const ready = new Promise<BrowserWindow>((resolve) => { onReady = resolve; });
    const result = captureScreenshot(owner, hideWindow, 'en-US');
    const failed = result.then((value) => { throw new Error('Screenshot session ended early: ' + JSON.stringify(value)); });
    const picker = await Promise.race([ready, failed]);
    return { result, picker, failed };
  }
  async function open(hideWindow: boolean, area = upper, snap = true) {
    const { result, picker, failed } = await startPicker(hideWindow);
    const ready = new Promise<BrowserWindow>((resolve) => { onReady = resolve; });
    const view = picker.getContentBounds();
    const local = (x: number, y: number) => [bounds.x + x - view.x, bounds.y + y - view.y];
    if (snap) await drag(picker.webContents, local(62, 62), local(63, 63));
    else {
      const scale = displays[0].scaleFactor;
      await drag(picker.webContents, local((area.x + area.width) / scale, (area.y + area.height) / scale), local(area.x / scale, area.y / scale), { transferCapture: true });
    }
    const editor = await Promise.race([ready, failed]);
    assert.equal(picker, editor, 'switch to annotation on the existing surface');
    assert.deepEqual(systemUiOverrides, [], 'the transient mask must not switch into fullscreen or kiosk mode');
    const contents = editor.webContents;
    const selection: Electron.Rectangle = await contents.executeJavaScript('document.querySelector("#selection").getBoundingClientRect().toJSON()');
    // All editing gestures below use source pixels relative to the requested selection.
    const point = (x: number, y: number) => [
      selection.x + x / area.width * selection.width, selection.y + y / area.height * selection.height,
    ];
    const stroke = (x1: number, y1: number, x2: number, y2: number, options?: { transferCapture: boolean }) =>
      drag(contents, point(x1, y1), point(x2, y2), options);
    return { result, contents, point, stroke };
  }

  try {
    const crop = await open(true);
    assert.equal(windowRequests.length, 0, 'a fully visible window reuses the original display pixels');
    assert.equal(await captureScreenshot(owner, false, 'en-US'), null, 'another capture cannot include the open editor');
    await click(crop.contents, 'Pen');
    await click(crop.contents, 'Color');
    await crop.contents.executeJavaScript(`document.querySelector('[aria-label="Color (HEX)"]').focus()`);
    await crop.contents.debugger.sendCommand('Input.insertText', { text: '167A53' });
    await press(crop.contents, 'Escape', 27);
    const [turnX, turnY] = crop.point(160, 135);
    // Supply a bend between dispatched moves, as a high-rate pointing device would.
    await crop.contents.executeJavaScript(`window.addEventListener('pointermove', function batch(event) {
      if (!(event.buttons & 1)) return;
      window.removeEventListener('pointermove', batch, true);
      const bend = new PointerEvent('pointermove', { clientX: ${turnX}, clientY: ${turnY} });
      Object.defineProperty(event, 'getCoalescedEvents', { value: () => [bend, event] });
    }, true)`);
    await crop.stroke(80, 100, 320, 100, { transferCapture: true });
    await crop.stroke(80, 190, 320, 190);
    await click(crop.contents, 'Undo');
    await click(crop.contents, 'Text');
    await crop.stroke(360, 230, 360, 230);
    await crop.contents.debugger.sendCommand('Input.insertText', { text: 'T' });
    await click(crop.contents, 'Add to draft', true);
    const result = await crop.result;
    assert.ok(result?.ok);
    const image = nativeImage.createFromBuffer(Buffer.from(result.data));
    assert.deepEqual(image.getSize(), { width: upper.width, height: upper.height });
    const pixels = image.toBitmap();
    const pixel = (px: number, py: number) => {
      const index = 4 * (py * upper.width + px);
      return pixels.subarray(index, index + 4);
    };
    assert.deepEqual(pixel(300, 100), Buffer.from([0x53, 0x7a, 0x16, 255]), 'the exported stroke reaches the release point even when pointer capture changes');
    const bend = pixel(160, 135);
    assert.ok(bend[1] > bend[2], 'the PNG retains the turn between browser movement events');
    assert.deepEqual(pixel(200, 190), Buffer.alloc(4, 255), 'undo removes the other stroke from the PNG');
    const containsText = Array.from({ length: 60 }, (_, dy) => {
      const left = 4 * ((230 + dy) * upper.width + 360);
      return pixels.subarray(left, left + 4 * 60).some((value) => value < 240);
    }).some(Boolean);
    assert.ok(containsText, 'confirmation commits the current text annotation');
    assert.ok(visible);

    const cancel = await open(false);
    await cancel.contents.executeJavaScript('void setTimeout(() => window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"})), 0)');
    assert.equal(await cancel.result, null);
    assert.deepEqual(visibilityAtCapture, [false, true]);

    // This region includes the striped background and the unique cursor pixel, so a moved crop changes the PNG.
    const editArea = { x: 720, y: 300, width: 600, height: 520 };
    const edit = await open(false, editArea, false);
    await click(edit.contents, 'Text');
    await edit.stroke(32, 24, 32, 24);
    await edit.contents.debugger.sendCommand('Input.insertText', { text: 'first\nsecond' });
    // Clicking a tool must commit the text on blur and activate that same tool on release.
    await clickWithPointer(edit.contents, 'Shapes');
    await edit.stroke(16, 12, 240, 150);
    // Select the second line of the text through the hollow rectangle drawn above it.
    await edit.stroke(42, 86, 42, 86);
    await press(edit.contents, 'Backspace', 8);
    await edit.stroke(240, 110, 240, 110);
    await click(edit.contents, 'Delete selected annotation');
    // Even with all annotations deleted, dragging the background, an old handle or outside must keep this crop.
    await edit.stroke(160, 130, 210, 150);
    await edit.stroke(0, 260, 44, 260);
    await edit.stroke(-60, 200, 80, 240);

    await click(edit.contents, 'Arrow');
    await edit.stroke(160, 100, 42, 100);
    await click(edit.contents, 'Shapes');
    await click(edit.contents, 'Solid fill');
    await click(edit.contents, 'Color');
    await click(edit.contents, '#337fd7');
    await edit.stroke(100, 100, 200, 160);
    await edit.stroke(60, 112, 60, 112);
    await press(edit.contents, 'Delete', 46);
    await click(edit.contents, 'Undo');
    // Restoring the older arrow must leave the blue rectangle on top and draggable from their overlap.
    await edit.stroke(130, 100, 220, 100);
    await click(edit.contents, 'Undo');
    await click(edit.contents, 'Redo');
    await edit.stroke(60, 112, 60, 112);
    await click(edit.contents, 'Delete selected annotation');
    await edit.stroke(210, 100, 210, 100);
    await click(edit.contents, 'Add to draft', true);
    const editedResult = await edit.result;
    assert.ok(editedResult?.ok);
    const edited = nativeImage.createFromBuffer(Buffer.from(editedResult.data));
    assert.deepEqual(edited.getSize(), { width: editArea.width, height: editArea.height });
    const expected = fixture.crop(editArea).toBitmap();
    const blue = Buffer.from([0xd7, 0x7f, 0x33, 255]);
    for (let y = 100; y < 160; y++) {
      expected.fill(blue, 4 * (y * editArea.width + 190), 4 * (y * editArea.width + 290));
    }
    assert.ok(edited.toBitmap().equals(expected), 'export the original crop with just the moved blue annotation and no selection outline');

    const saved = path.join(root, 'saved.png');
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved });
    windowState = 'overlapped';
    const save = await open(true);
    assert.deepEqual(windowRequests, mac ? [{ width: upper.width, height: upper.height }] : ['42'], 'an overlapped window requests its own image');
    await click(save.contents, 'Shapes');
    await click(save.contents, 'Solid fill');
    await click(save.contents, 'Color');
    await clickWithPointer(save.contents, '#337fd7');
    await save.stroke(80, 80, 320, 190, { transferCapture: true });
    await save.contents.executeJavaScript(`document.querySelector('[aria-label="Radius"]').focus()`);
    for (let step = 0; step < 4; step++) await press(save.contents, 'ArrowRight', 39);
    await click(save.contents, 'Save as PNG', true);
    assert.equal(await save.result, null);
    const rounded = nativeImage.createFromBuffer(await readFile(saved));
    const savedPixels = rounded.toBitmap();
    assert.equal(savedPixels[3], 0, 'saving a rounded crop preserves transparency');
    const insideRelease = 4 * (170 * rounded.getSize().width + 300);
    assert.ok(savedPixels[insideRelease] > savedPixels[insideRelease + 2], 'the saved blue rectangle includes the area beyond the last move');
    assert.ok(visible);

    displays = [external, { ...display, bounds: { ...bounds, x: -bounds.width } }];
    const copy = await open(false, { ...upper, y: 80 }, false);
    // A zero-area fill paints nothing, so the crop must still accept the resize and move below.
    await click(copy.contents, 'Mosaic');
    await copy.stroke(80, 60, 160, 60);
    await click(copy.contents, 'Shapes');
    await click(copy.contents, 'Solid fill');
    await copy.stroke(160, 60, 160, 120);
    await click(copy.contents, 'Select annotation');
    await copy.stroke(upper.width, upper.height / 2, upper.width + 20, upper.height / 2);
    await copy.stroke(280, 165, 259, 165);
    let copied = nativeImage.createEmpty();
    clipboard.writeImage = (value) => { copied = value; };
    clipboard.readImage = () => copied;
    await click(copy.contents, 'Mosaic');
    // Model releasing outside the native window and returning with the mouse button up.
    await copy.contents.executeJavaScript(`window.addEventListener('pointerup', e => e.stopImmediatePropagation(), { capture: true, once: true })`);
    await copy.stroke(80, 60, 320, 210);
    const [hoverX, hoverY] = copy.point(445, 240);
    await copy.contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverX, y: hoverY, buttons: 0 });
    await click(copy.contents, 'Copy image', true);
    assert.equal(await copy.result, null);
    assert.deepEqual(copied.getSize(), { width: upper.width + 20, height: upper.height }, 'dragging the handle includes pixels beyond the initial crop at native resolution');
    const copiedPixels = copied.toBitmap();
    const adjacent = (px: number) => {
      const index = 4 * (120 * copied.getSize().width + px);
      return [copiedPixels[index], copiedPixels[index + 4]];
    };
    const [masked, neighbor] = adjacent(180);
    assert.equal(masked, neighbor, 'mosaic removes the fine stripes in its rectangle');
    const [original, stripe] = adjacent(370);
    assert.deepEqual([original, stripe], [255, 0], 'moving the crop by 21 pixels shifts the single-pixel stripes without resampling');

    displays = [display];
    windowState = 'missing';
    const pin = await open(false);
    const pinned = new Promise<BrowserWindow>((resolve) => { onReady = resolve; });
    await click(pin.contents, 'Pin to screen', true);
    assert.equal(await pin.result, null);
    const pinnedWindow = await pinned;
    const pngWidth = await pinnedWindow.webContents.executeJavaScript('document.querySelector("img").naturalWidth');
    assert.equal(pngWidth, upper.width - 40, 'an unavailable window still exports its visible intersection with the display');
    const pinnedContents = pinnedWindow.webContents;
    pinnedContents.debugger.attach('1.3');
    await pinnedContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 40, y: 40 });
    assert.ok(await pinnedContents.executeJavaScript(`document.querySelector('[aria-label="Close pinned image"]').checkVisibility({ opacityProperty: true })`),
      'hovering the image reveals its close action before the pointer reaches the button');
    const [left, top] = pinnedWindow.getPosition();
    const moved = new Promise<void>(resolve => pinnedWindow.once('move', () => resolve()));
    await drag(pinnedContents, [40, 40], [64, 56]);
    await moved;
    assert.deepEqual(pinnedWindow.getPosition(), [left + 24, top + 16], 'drag the same pinned window by the pointer displacement');
    const closed = new Promise<void>((resolve) => pinnedWindow.once('closed', resolve));
    await Promise.race([clickWithPointer(pinnedContents, 'Close pinned image'), closed]);
    await closed;

    const cancelled = await startPicker(true);
    // Opening a Windows picker can emit these notifications without changing a single capture coordinate.
    displayEvents.emit('display-metrics-changed', {}, display, []);
    displayEvents.emit('display-metrics-changed', {}, display, ['workArea']);
    let copiedHex = '';
    const written = new Promise<void>(resolve => {
      clipboard.writeText = hex => { copiedHex = hex; resolve(); };
      clipboard.readText = () => copiedHex;
    });
    keys.get('C')!();
    await written;
    assert.equal(copiedHex, '#123456', 'C copies the original pixel in sRGB at the current scaled cursor position');
    assert.ok(!cancelled.picker.isDestroyed(), 'copying a color keeps selection active');
    keys.get('Escape')!();
    assert.equal(await cancelled.result, null);
    assert.equal(keys.size, 0, 'ordinary C and Escape must be returned to the foreground app');
    assert.ok(visible, 'cancelling selection restores the hidden owner');
    for (const metric of ['bounds', 'scaleFactor']) {
      const interrupted = await startPicker(true);
      displayEvents.emit('display-metrics-changed', {}, display, [metric]);
      assert.equal(await interrupted.result, null);
      assert.ok(interrupted.picker.isDestroyed(), 'a display change closes the picker');
      assert.equal(keys.size, 0, 'a display change releases the picker shortcuts');
      assert.ok(visible, 'a display change restores the hidden owner');
    }

    focused = false;
    const background = await startPicker(true);
    keys.get('Escape')!();
    assert.equal(await background.result, null);
    assert.ok(visible && !focused, 'restoring a background window after capture must not take focus');
    owner.hide();
    const tray = await startPicker(true);
    keys.get('Escape')!();
    assert.equal(await tray.result, null);
    assert.ok(!visible && !focused, 'a hidden owner stays hidden on cancellation');
    const attached = await open(false);
    await click(attached.contents, 'Add to draft', true);
    assert.ok((await attached.result)?.ok && visible && focused, 'only Add to draft reveals the hidden owner');

    captureFailure = true;
    assert.deepEqual(await captureScreenshot(owner, true, 'en-US'), { ok: false, error: mac
      ? 'Allow screen recording for Setsuna Desktop in System Settings, then try again.' : 'Could not capture this display.' });
    assert.ok(visible, 'capture failure restores a hidden window');
    assert.deepEqual(BrowserWindow.getAllWindows(), [owner]);
  } finally {
    owner.destroy();
  }
}

void main().then(() => { console.log('SCREENSHOT_OK'); app.exit(0); }, (error) => { console.error(error); app.exit(1); });
