// @vitest-environment happy-dom

import { act, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { designDocumentVersion } from '../../../src/contracts/document.js';
import type { DesignChatBinding } from '../../../src/renderer/agent/DesignChatBridge.js';
import { DesignTasks } from '../../../src/runtime/design-tasks.js';
import { drawing, mountEditor } from '../support/mount-design-editor.js';

it('captures a rotated board in board coordinates while isolating unrelated asset failures', async () => {
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(async function (this: HTMLImageElement) {
    Object.defineProperties(this, { naturalWidth: { value: 16 }, naturalHeight: { value: 16 } });
  });
  const photo = { kind: 'image', x: 16, width: 64, height: 40 } as const;
  let chat!: DesignChatBinding;
  let tasks!: DesignTasks;
  await mountEditor({ schemaVersion: designDocumentVersion, documentId: 'region', rootIds: ['board'], nodes: {
    board: { kind: 'frame', x: 600, y: 450, width: 720, height: 3700, rotation: 90, flipX: true, childIds: ['photo', 'missing'] },
    photo: { ...photo, y: 1160, assetPath: 'response.png' }, missing: { ...photo, y: 200, assetPath: 'missing.png' },
  } }, undefined, {
    readImage: async (_ref, path) => {
      if (path === 'missing.png') throw new Error('Missing image');
      return { kind: 'image', mimeType: 'image/png', base64: 'cGhvdG8=' };
    },
    renderChat: binding => { chat = binding; return null; },
    tasks: service => (tasks = new DesignTasks({ resolveOwnedRoot: async () => '/project', cancel: async () => undefined }, service)),
  });
  await waitFor(() => expect(chat).toBeDefined());
  await act(() => chat.bind('region'));
  const preview = (rect: { x: number; y: number; width: number; height: number }, scale?: number) =>
    tasks.execute('region', 'design_preview', { ids: ['board'], rect, scale }, new AbortController().signal);
  try {
    await act(async () => {
      const result = await preview({ x: -8, y: 1176, width: 728, height: 256 });
      expect(JSON.parse(result.content)).toMatchObject({ coordinateSpace: 'board', bounds: { x: 0, y: 1176, width: 720, height: 256 } });
      expect(result.attachments?.[0].type).toBe('image/png');
      expect([...drawing.exportedImages.keys()]).toEqual(['photo']);
      const closeUp = await preview({ x: 16, y: 1176, width: 64, height: 24 }, 3);
      expect(JSON.parse(closeUp.content)).toMatchObject({ scale: 3, pixelWidth: 192, pixelHeight: 72, bounds: { width: 64, height: 24 } });
      const detail = await preview({ x: 0, y: 1160, width: 720, height: 720 }, 3);
      expect(JSON.parse(detail.content)).toMatchObject({ scale: 3, pixelWidth: 2160, pixelHeight: 2160 });
      await expect(preview({ x: 0, y: 200, width: 720, height: 40 })).rejects.toThrow('Missing image');
      await expect(preview({ x: 0, y: 3700, width: 720, height: 1 })).rejects.toThrow('outside the board');
    });
  } finally { await act(() => chat.release()); }
});

it('honors explicit whole-board scale and reports when pixels or PNG transfer size force rerendering', async () => {
  let chat!: DesignChatBinding;
  let tasks!: DesignTasks;
  await mountEditor({ schemaVersion: designDocumentVersion, documentId: 'dashboard', rootIds: ['wide', 'phone'], nodes: {
    wide: { kind: 'frame', x: 0, y: 0, width: 1440, height: 900, childIds: [] },
    phone: { kind: 'frame', x: 8000, y: -4000, width: 360, height: 800, childIds: [] },
  } }, undefined, {
    renderChat: binding => { chat = binding; return null; },
    tasks: service => (tasks = new DesignTasks({ resolveOwnedRoot: async () => '/project', cancel: vi.fn() }, service)),
  });
  const signal = new AbortController().signal;
  const preview = async (scale?: number) => JSON.parse((await tasks.execute('dashboard', 'design_preview', { ids: ['wide'], scale }, signal)).content);
  try {
    await waitFor(() => expect(chat).toBeDefined());
    await act(() => chat.bind('dashboard'));
    await act(async () => {
      expect((await preview()).pixelWidth).toBe(1024);
      const comparison = await tasks.execute('dashboard', 'design_preview', { ids: ['phone', 'wide'], layout: 'grid', scale: 1 }, signal);
      expect(JSON.parse(comparison.content)).toMatchObject({ coordinateSpace: 'grid', pixelWidth: 1800, pixelHeight: 900,
        tiles: [{ id: 'phone', bounds: { x: 0, y: 0, width: 360 } }, { id: 'wide', bounds: { x: 360, y: 0, width: 1440 } }] });
      expect(JSON.parse((await tasks.execute('dashboard', 'design_preview', { ids: ['phone'], scale: 1 }, signal)).content))
        .toMatchObject({ bounds: { x: 8000, y: -4000 } });
      expect(await preview(1)).toMatchObject({ scale: 1, pixelWidth: 1440, pixelHeight: 900 });
      expect(await preview(2)).toMatchObject({ scale: 2, pixelWidth: 2880, pixelHeight: 1800 });
      const large = await preview(5);
      expect(large).toMatchObject({ requestedScale: 5, limitedBy: 'pixels' });
      expect(large.pixelWidth * large.pixelHeight).toBeLessThanOrEqual(16_000_000);
      const oversized = new Blob(['oversized'], { type: 'image/png' });
      Object.defineProperty(oversized, 'size', { value: 8 * 1024 ** 2 });
      drawing.encodePng.mockReturnValueOnce(oversized);
      const reduced = await preview(2);
      expect(reduced).toMatchObject({ requestedScale: 2, limitedBy: 'bytes' });
      expect(reduced.scale).toBeLessThan(2);
      expect(drawing.encodePng.mock.lastCall?.[0]).toEqual({ width: reduced.pixelWidth, height: reduced.pixelHeight });
    });
  } finally { await act(() => chat?.release()); }
});
