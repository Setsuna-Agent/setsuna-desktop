import { setImmediate } from 'node:timers/promises';
import type { DesktopBrowserKeyModifier } from '../contracts/index.js';
import type { KeyboardInputEvent, WebContents } from 'electron';

export type NativeBrowserKeyOptions = {
  key: string;
  modifiers: DesktopBrowserKeyModifier[];
  repeat: number;
};

type NativeInputModifier = NonNullable<KeyboardInputEvent['modifiers']>[number];

const keyCodeAliases: Readonly<Record<string, string>> = {
  ' ': 'Space',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  Space: 'Space',
};

const nativeModifierByBrowserModifier: Record<DesktopBrowserKeyModifier, NativeInputModifier> = {
  Alt: 'alt',
  Control: 'control',
  Meta: 'meta',
  Shift: 'shift',
};

/**
 * 向 Electron guest 发送原生键盘事件。
 * 后台页也要直接向 guest 投递，CDP 键盘事件可能被 Chromium 转交给前台输入框。
 */
export function dispatchNativeBrowserKey(
  contents: WebContents,
  options: NativeBrowserKeyOptions,
  signal?: AbortSignal,
): string {
  const keyCode = electronKeyCode(options.key);
  const modifiers = options.modifiers.map((modifier) => nativeModifierByBrowserModifier[modifier]);
  // Chromium performs implicit form submission on the character event for Return.
  const character = keyCode === 'Enter' && options.modifiers.every(modifier => modifier === 'Shift') ? '\r' : undefined;

  for (let index = 0; index < options.repeat; index += 1) {
    throwIfAborted(signal);
    sendKey(contents, keyCode, modifiers, character);
  }

  const chord = `${options.modifiers.length ? `${options.modifiers.join('+')}+` : ''}${options.key}`;
  return `Dispatched ${chord}${options.repeat > 1 ? ` ${options.repeat} times` : ''} using Electron native keyboard input.`;
}

function electronKeyCode(rawKey: string): string {
  const alias = keyCodeAliases[rawKey];
  if (alias) return alias;
  if ([...rawKey].length !== 1) {
    const supportedNamedKeys = new Set([
      'Backspace',
      'Delete',
      'End',
      'Enter',
      'Escape',
      'Home',
      'PageDown',
      'PageUp',
      'Tab',
    ]);
    if (!supportedNamedKeys.has(rawKey)) throw new Error(`Unsupported browser key: ${rawKey}`);
  }
  return /^[a-z]$/i.test(rawKey) ? rawKey.toUpperCase() : rawKey;
}

/** Typeahead widgets consume keydown; editable comboboxes also need each character's native text event. */
export async function typeNativeBrowserCharacters(contents: WebContents, text: string, signal?: AbortSignal): Promise<void> {
  for (let index = 0; index < text.length; index++) {
    // Let window events and cancellation run between batches of native input.
    if (index > 0 && index % 64 === 0) await setImmediate();
    throwIfAborted(signal);
    const character = text[index];
    const modifiers: NativeInputModifier[] = /^[A-Z]$/.test(character) ? ['shift'] : [];
    sendKey(contents, electronKeyCode(character), modifiers, character);
  }
}

function sendKey(contents: WebContents, keyCode: string, modifiers: NativeInputModifier[], character?: string): void {
  contents.sendInputEvent({ type: 'rawKeyDown', keyCode, modifiers });
  if (character !== undefined) contents.sendInputEvent({ type: 'char', keyCode: character, modifiers });
  contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new Error('Browser operation was cancelled.');
  }
}
