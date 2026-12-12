import type { ScreenshotEditorBridge } from '@setsuna-desktop/contracts';
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('screenshotEditor', {
  loadPicker: () => ipcRenderer.invoke('screenshot-picker:load'),
  loadDisplayImage: () => ipcRenderer.invoke('screenshot-picker:image'),
  pickerReady: () => ipcRenderer.invoke('screenshot-picker:ready'),
  choose: (pick) => ipcRenderer.invoke('screenshot-picker:choose', pick),
  onPickerLocked: (callback) => { ipcRenderer.once('screenshot-picker:lock', () => callback()); },
  onCopyColor: (callback) => { ipcRenderer.on('screenshot-picker:copy', (_event, point) => callback(point)); },
  copyColor: (hex) => ipcRenderer.invoke('screenshot-picker:copy-color', hex),
  load: () => ipcRenderer.invoke('screenshot-editor:load'),
  movePin: (x, y) => ipcRenderer.send('screenshot-pin:move', x, y),
  ready: () => ipcRenderer.send('screenshot-editor:ready'),
  finish: (action, png) => ipcRenderer.send('screenshot-editor:finish', action, png),
  cancel: () => ipcRenderer.send('screenshot-editor:finish', 'cancel'),
  fail: () => ipcRenderer.send('screenshot-editor:finish', 'error'),
} satisfies ScreenshotEditorBridge);
