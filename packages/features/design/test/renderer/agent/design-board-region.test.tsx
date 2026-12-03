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
  const preview = (rect: { x: number; y: number; width: number; height: number }) =>
    tasks.execute('region', 'design_preview', { ids: ['board'], rect }, new AbortController().signal);
  try {
    await act(async () => {
      const result = await preview({ x: -8, y: 1176, width: 728, height: 256 });
      expect(JSON.parse(result.content)).toMatchObject({ coordinateSpace: 'board', bounds: { x: 0, y: 1176, width: 720, height: 256 } });
      expect(result.attachments?.[0].type).toBe('image/png');
      expect([...drawing.exportedImages.keys()]).toEqual(['photo']);
      await expect(preview({ x: 0, y: 200, width: 720, height: 40 })).rejects.toThrow('Missing image');
      await expect(preview({ x: 0, y: 3700, width: 720, height: 1 })).rejects.toThrow('outside the board');
    });
  } finally { await act(() => chat.release()); }
});
