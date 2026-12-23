// @vitest-environment happy-dom

import { ToastProvider } from '@setsuna-desktop/renderer-ui';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatAttachmentTray } from '../../../../../src/features/chat/composer/ChatAttachmentTray.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('copies a pending screenshot without a thread and follows the visible image when browsing the draft', async () => {
  const copy = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('setsunaDesktop', { desktop: { copyImageToClipboard: copy } });
  const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue();
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1280);
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(720);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AQID');
  const onRemove = vi.fn();
  const second = { name: 'second.png', type: 'image/png', size: 3 };
  const secondPreview = 'data:image/png;base64,BAUG';
  render(<ToastProvider><ChatAttachmentTray items={[
    { key: 'shot', name: 'shot.png', type: 'image/png', size: 3, status: 'preparing', previewUrl: 'blob:draft-shot' },
    { ...second, key: 'second', status: 'ready', previewUrl: secondPreview,
      attachment: { ...second, id: 'second', source: 'runtime', assetId: 'asset-2' } },
  ]} onRemove={onRemove} /></ToastProvider>);

  fireEvent.contextMenu(screen.getByRole('img', { name: 'shot.png' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '复制图片' }));
  await waitFor(() => expect(copy).toHaveBeenCalledExactlyOnceWith({ name: 'shot.png', dataUrl: 'data:image/png;base64,AQID' }));
  expect(decode.mock.instances[0]).toMatchObject({ src: 'blob:draft-shot' });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

  fireEvent.click(screen.getByRole('button', { name: 'shot.png' }));
  const preview = within(screen.getByRole('dialog'));
  fireEvent.click(preview.getByRole('button', { name: '下一张图片' }));
  fireEvent.contextMenu(preview.getByRole('img', { name: second.name }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '复制图片' }));
  await waitFor(() => expect(copy).toHaveBeenCalledTimes(2));
  expect(copy).toHaveBeenLastCalledWith({ name: second.name, dataUrl: secondPreview });
  expect(onRemove).not.toHaveBeenCalled();
});
