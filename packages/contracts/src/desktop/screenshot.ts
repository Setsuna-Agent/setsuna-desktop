import type { RuntimeInterfaceLanguage } from '../config.js';

export type ScreenshotOutput = 'attach' | 'copy' | 'pin' | 'save';
export type ScreenshotRect = { x: number; y: number; width: number; height: number };
export type ScreenshotPick = { windowIndex: number } | { area: ScreenshotRect };
export type ScreenshotFrame = { png: ArrayBuffer; language: RuntimeInterfaceLanguage };
export type ScreenshotPoint = { x: number; y: number };
export type ScreenshotDisplayImage = { type: 'image/png' | 'image/bmp'; data: ArrayBuffer };

/** Only the local screenshot editor receives this bridge. */
export interface ScreenshotEditorBridge {
  loadPicker(): Promise<{ windows: ScreenshotRect[]; cursor: ScreenshotPoint; display: ScreenshotRect; language: RuntimeInterfaceLanguage }>;
  loadDisplayImage(): Promise<ScreenshotDisplayImage>;
  pickerReady(): Promise<void>;
  choose(pick: ScreenshotPick): Promise<{ png: ArrayBuffer; imageBounds: ScreenshotRect } | { area: ScreenshotRect } | null>;
  onPickerLocked(callback: () => void): void;
  onCopyColor(callback: (point: ScreenshotPoint) => void): void;
  copyColor(hex: string): Promise<boolean>;
  load(): Promise<ScreenshotFrame | null>;
  movePin(x: number, y: number): void;
  ready(): void;
  finish(action: ScreenshotOutput, png: ArrayBuffer): void;
  cancel(): void;
  fail(): void;
}
