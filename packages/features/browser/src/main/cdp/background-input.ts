import type { BrowserDebuggerTransport, BrowserTypeOptions } from './automation.js';

export type BrowserNodeTarget = { backendNodeId: number; frameId: string; targetFrameId?: string; sessionId?: string };
export type BackgroundChoiceInput = 'native' | 'frame';
type BackgroundEdit = BrowserTypeOptions & { choiceInput?: BackgroundChoiceInput };
type BackgroundAction = { kind: 'click'; x: number; y: number } | ({ kind: 'type' } & BackgroundEdit);

/** Chromium's Input domain can route keystrokes to the focused host widget. Bind the action
 * to the snapshot node in its own frame, including for out-of-process iframes. */
export async function dispatchBackgroundInput(
  transport: BrowserDebuggerTransport, target: BrowserNodeTarget, action: BackgroundAction, signal?: AbortSignal,
): Promise<boolean> {
  signal?.throwIfAborted();
  const send = (method: string, params: unknown) => transport.sendCommand(method, params, target.sessionId);
  const input = action.kind === 'click' && target.targetFrameId && target.frameId !== target.targetFrameId
    ? await frameClickPoint(send, target.frameId, action) : action;
  const { executionContextId } = await send('Page.createIsolatedWorld', {
    frameId: target.frameId, worldName: 'setsuna-browser-input',
  }) as { executionContextId: number };
  const { object } = await send('DOM.resolveNode', { backendNodeId: target.backendNodeId, executionContextId }) as { object: { objectId?: string } };
  if (!object.objectId) throw new Error('Browser element is no longer available. Take a new browser snapshot.');
  try {
    signal?.throwIfAborted();
    const result = await send('Runtime.callFunctionOn', {
      objectId: object.objectId, functionDeclaration: (action.kind === 'click' ? clickNode : editNode).toString(),
      arguments: [{ value: input }], userGesture: true, returnByValue: true,
    }) as { result: { value?: string | boolean }; exceptionDetails?: unknown };
    if (result.exceptionDetails) throw new Error('Could not interact with the background browser element.');
    if (typeof result.result.value === 'string') throw new Error(result.result.value);
    // A role-based wrapper can resolve to a native select that already handled the entire edit.
    return result.result.value === true;
  } finally {
    void send('Runtime.releaseObject', { objectId: object.objectId }).catch(() => undefined);
  }
}

/** Hit testing uses the CDP target viewport. Invert the iframe content quad (including CSS
 * transforms) to locate that same point in the child viewport without traversing page origins. */
async function frameClickPoint(send: (method: string, params: unknown) => Promise<unknown>, frameId: string, point: { x: number; y: number }) {
  const { backendNodeId } = await send('DOM.getFrameOwner', { frameId }) as { backendNodeId: number };
  const { model } = await send('DOM.getBoxModel', { backendNodeId }) as { model: { content: number[] } };
  const [x0, y0, x1, y1, x2, y2, x3, y3] = model.content;
  // Opposite edges of a perspective-transformed rectangle can meet at a finite vanishing point.
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const skewX = x0 - x1 + x2 - x3, skewY = y0 - y1 + y2 - y3;
  const denominator = dx1 * dy2 - dx2 * dy1;
  const g = (skewX * dy2 - dx2 * skewY) / denominator, h = (dx1 * skewY - skewX * dy1) / denominator;
  const a = x1 - x0 + g * (x1 - point.x), b = x3 - x0 + h * (x3 - point.x);
  const c = y1 - y0 + g * (y1 - point.y), d = y3 - y0 + h * (y3 - point.y);
  const det = a * d - b * c, x = point.x - x0, y = point.y - y0;
  if (!Number.isFinite(det) || det === 0) throw new Error('Browser frame no longer has a clickable layout box.');
  return { x: (x * d - b * y) / det, y: (a * y - x * c) / det, relativeToFrame: true };
}

// These two functions execute in the isolated world. All arguments cross CDP as values.
function clickNode(this: Node, point: { x: number; y: number; relativeToFrame?: boolean }): string | void {
  const element = this instanceof Element ? this : this.parentElement;
  if (!element?.isConnected) return 'Browser element is no longer available.';
  if (element.closest(':disabled')) return 'Browser element is disabled.';
  const init = { bubbles: true, cancelable: true, composed: true,
    clientX: point.relativeToFrame ? point.x * window.innerWidth : point.x,
    clientY: point.relativeToFrame ? point.y * window.innerHeight : point.y,
    pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, view: window };
  const down = { ...init, buttons: 1 };
  const pointerAccepted = element.dispatchEvent(new PointerEvent('pointerdown', down));
  if (pointerAccepted && element.dispatchEvent(new MouseEvent('mousedown', down))) {
    const focusable = element.closest<HTMLElement>('button,input,select,textarea,a[href],[tabindex],[contenteditable="true"]');
    focusable?.focus({ preventScroll: true });
  }
  element.dispatchEvent(new PointerEvent('pointerup', init));
  if (pointerAccepted) element.dispatchEvent(new MouseEvent('mouseup', init));
  element.dispatchEvent(new PointerEvent('click', { ...init, detail: 1 }));
}

function editNode(this: Node, action: BackgroundEdit): string | true | void {
  const element = this instanceof Element ? this : this.parentElement;
  if (!element?.isConnected) return 'Browser element is no longer available.';
  const fields = 'input,textarea,select';
  const editingHosts = '[contenteditable="true" i],[contenteditable=""],[contenteditable="plaintext-only" i]';
  const editingHost = element.closest<HTMLElement>(editingHosts);
  const choice = action.choiceInput && element instanceof HTMLElement ? element : null;
  const focusableChoice = choice && choice.tabIndex >= 0 ? choice : null;
  // An explicitly non-editable token can sit inside a rich-text editor. Never clear its ancestor's selection.
  const nativeField = element.closest<HTMLElement>(fields);
  const inheritsEditing = element instanceof HTMLElement ? element.isContentEditable : element.parentElement?.isContentEditable;
  if (!inheritsEditing && !nativeField && !choice && element.closest('[contenteditable="false" i]')) return 'Browser element is not editable.';
  const field = nativeField ?? focusableChoice ?? (inheritsEditing ? editingHost : null)
    ?? element.querySelector<HTMLElement>(fields + ',' + editingHosts) ?? choice;
  if (!field || field.matches(':disabled') || (!choice && field.matches('[readonly]')) || field.closest('[aria-disabled="true"]')) {
    return 'Browser element is not editable.';
  }
  field.focus({ preventScroll: true });
  if (field instanceof HTMLSelectElement) {
    const option = Array.from(field.options).find(item => !item.matches(':disabled') && (item.label === action.text || item.value === action.text));
    if (!option) return 'No matching browser select option.';
    field.selectedIndex = option.index;
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  const root = field.getRootNode() as Document | ShadowRoot;
  if (root.activeElement !== field) return 'Browser text field could not be focused.';
  const canEdit = (field.isContentEditable || field.matches('input,textarea')) && !field.matches('[readonly]');
  if (action.clear && canEdit) {
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.select();
    else field.ownerDocument.getSelection()?.selectAllChildren(field);
  }
  if (choice) {
    if (action.clear && canEdit) field.ownerDocument.execCommand('delete', false);
    if (action.choiceInput === 'frame') {
      for (const key of action.text) {
        const target = root.activeElement;
        if (!(target instanceof HTMLElement)) return 'Browser choice lost focus.';
        const options = { key, bubbles: true, composed: true, cancelable: true };
        const accepted = target.dispatchEvent(new KeyboardEvent('keydown', options))
          && target.dispatchEvent(new KeyboardEvent('keypress', options));
        if (accepted && (target.isContentEditable || target.matches('input,textarea')) && !target.matches('[readonly],:disabled')) {
          target.ownerDocument.execCommand('insertText', false, key);
        }
        target.dispatchEvent(new KeyboardEvent('keyup', options));
      }
    }
    return true;
  }
  if (action.text || action.clear) {
    // Use Chromium editing to preserve undo and input events, with the selection confined to this document.
    const edited = field.ownerDocument.execCommand(action.text ? 'insertText' : 'delete', false, action.text);
    if (!edited) return 'Browser text editing is unavailable for this element.';
  }
}
