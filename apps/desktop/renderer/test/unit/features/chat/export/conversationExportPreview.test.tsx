// @vitest-environment happy-dom
import type { DesktopConversationExportInput, DesktopConversationExportPreviewResult, DesktopConversationExportResult, DesktopRuntimeClient, RuntimeThread } from '@setsuna-desktop/contracts';
import { act, cleanup, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../../../../src/app/providers/ToastProvider.js';
import { createChatDisplayItems } from '../../../../../src/features/chat/conversation/chatMessageDisplay.js';
import { useConversationExportActions } from '../../../../../src/features/chat/export/useConversationExportActions.js';
import { useConversationExportPreview } from '../../../../../src/features/chat/export/useConversationExportPreview.js';
import { useChatMessageOperations } from '../../../../../src/features/chat/hooks/useChatMessageOperations.js';

const snapshot: RuntimeThread = {
  id: 'thread', title: 'Export', createdAt: '', updatedAt: '', archived: false,
  messageCount: 2, lastMessagePreview: '', lastSeq: 1, messages: [
    { id: 'question', role: 'user', content: 'unselected-question', createdAt: '' },
    { id: 'reply', role: 'assistant', content: '**selected-reply**', createdAt: '' },
  ],
};
const png = 'data:image/png;base64,prepared-image';
const prepared = (id: string, format: DesktopConversationExportInput['format'] = 'png'): DesktopConversationExportPreviewResult => ({
  ok: true, file: { id, format, name: `${id}.${format === 'markdown' ? 'md' : format}`, path: `/temporary/${id}`,
    ...(format === 'png' ? { imageDataUrl: png } : {}) },
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function useMessageExport(client: Pick<DesktopRuntimeClient, 'getThread'>, thread: RuntimeThread) {
  const preview = useConversationExportPreview(client, thread.id);
  const messages = useChatMessageOperations({
    activeTurnId: null, composerKey: 'chat', currentThreadId: thread.id,
    displayItems: createChatDisplayItems(thread.messages), onExportMessages: (ids, format) => preview.prepare(thread.id, format, ids),
  });
  return { preview, messages };
}

it('releases selection immediately when a slow preview closes and allows another format before native rendering finishes', async () => {
  let finishImage!: (result: DesktopConversationExportPreviewResult) => void;
  const image = new Promise<DesktopConversationExportPreviewResult>((resolve) => { finishImage = resolve; });
  const prepare = vi.fn(async (input: DesktopConversationExportInput) => prepared(input.format, input.format))
    .mockImplementationOnce(() => image);
  vi.stubGlobal('setsunaDesktop', { desktop: { prepareConversationExport: prepare } });
  const client = { getThread: async () => snapshot };
  const view = renderHook(() => useMessageExport(client, snapshot));
  act(() => view.result.current.messages.startExportSelection('reply'));
  let first!: Promise<void>;
  act(() => { first = view.result.current.messages.selection.confirm('png'); });
  await waitFor(() => expect(prepare).toHaveBeenCalledOnce());
  expect(view.result.current.messages.selection.loading).toBe(true);
  await act(async () => { view.result.current.preview.close(); await first; });
  expect(view.result.current.messages.selection.loading).toBe(false);
  expect(view.result.current.preview.state).toBeNull();
  expect(view.result.current.messages.selection.messageIds).toEqual(['reply']);
  await act(() => view.result.current.messages.selection.confirm('markdown'));
  expect(prepare.mock.calls.map(([input]) => input.format)).toEqual(['png', 'markdown']);
  expect(prepare.mock.calls[1][0].content).toContain('**selected-reply**');
  expect(prepare.mock.calls[1][0].content).not.toContain('unselected-question');
  await act(async () => { finishImage(prepared('old-image')); await image; });
  expect(view.result.current.preview.state?.preview?.file.format).toBe('markdown');
  expect(view.result.current.messages.selection.mode).toBe('export');
  act(() => { view.result.current.preview.close(); view.result.current.messages.selection.cancel(); });
  expect(view.result.current.messages.selection.mode).toBeNull();
});

it('reuses the prepared snapshot for save retries and file actions after cancellation or failure', async () => {
  const getThread = vi.fn(async () => snapshot);
  const prepare = vi.fn(async () => prepared('export'));
  const save = vi.fn<(id: string) => Promise<DesktopConversationExportResult>>()
    .mockResolvedValue({ ok: true, file: { name: 'saved.png', path: '/saved/export.png' } });
  const copyImage = vi.fn(async () => ({ ok: true }));
  const open = vi.fn(async () => ({ ok: true }));
  const reveal = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal('setsunaDesktop', { desktop: {
    prepareConversationExport: prepare, savePreparedConversationExport: save,
    copyImageToClipboard: copyImage, openPath: open, revealPath: reveal,
  } });
  const client = { getThread };
  const view = renderHook(() => {
    const preview = useConversationExportPreview(client, 'thread');
    return { preview, actions: useConversationExportActions(preview.state?.preview ?? null) };
  }, { wrapper: ToastProvider });
  await act(() => view.result.current.preview.prepare('thread', 'png', ['reply']));
  expect(view.result.current.preview.state?.preview?.file.imageDataUrl).toBe(png);
  expect(save).not.toHaveBeenCalled();
  getThread.mockResolvedValue({ ...snapshot, messageCount: 3, messages: [
    ...snapshot.messages, { id: 'new-reply', role: 'assistant', content: 'changed-after-preview', createdAt: '' },
  ] });
  let cancelSave!: (result: DesktopConversationExportResult) => void;
  save.mockReturnValueOnce(new Promise((resolve) => { cancelSave = resolve; }));
  let pending!: Promise<void>;
  await act(async () => {
    pending = view.result.current.actions.run('save');
    await view.result.current.actions.run('save');
  });
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => { cancelSave({ ok: true, cancelled: true }); await pending; });
  expect(view.result.current.actions.file?.path).toBe('/temporary/export');
  expect(screen.queryByRole('status')).toBeNull();
  save.mockResolvedValueOnce({ ok: false, error: 'Disk is full' });
  await act(() => view.result.current.actions.run('save'));
  expect(screen.getByRole('alert').textContent).toContain('Disk is full');
  await act(() => view.result.current.actions.run('save'));
  await act(() => view.result.current.actions.run('copy'));
  await act(() => view.result.current.actions.run('open'));
  await act(() => view.result.current.actions.run('reveal'));
  expect(getThread).toHaveBeenCalledOnce();
  expect(prepare).toHaveBeenCalledOnce();
  expect(save.mock.calls.map(([id]) => id)).toEqual(['export', 'export', 'export']);
  expect(copyImage).toHaveBeenCalledWith({ dataUrl: png, name: 'saved.png' });
  expect(open).toHaveBeenCalledWith('/saved/export.png');
  expect(reveal).toHaveBeenCalledWith('/saved/export.png');
});

it('keeps the new conversation selection and preview when an earlier native export finishes after navigation', async () => {
  const nextThread: RuntimeThread = { ...snapshot, id: 'next-thread', messageCount: 1, messages: [
    { id: 'next-reply', role: 'assistant', content: 'Another answer', createdAt: '' },
  ] };
  const completions: Array<(result: DesktopConversationExportPreviewResult) => void> = [];
  const prepare = vi.fn(() => new Promise<DesktopConversationExportPreviewResult>((resolve) => { completions.push(resolve); }));
  vi.stubGlobal('setsunaDesktop', { desktop: { prepareConversationExport: prepare } });
  const client = { getThread: async (id: string) => id === snapshot.id ? snapshot : nextThread };
  const view = renderHook(({ thread }) => useMessageExport(client, thread), { initialProps: { thread: snapshot } });
  act(() => view.result.current.messages.startExportSelection('reply'));
  let first!: Promise<void>;
  act(() => { first = view.result.current.messages.selection.confirm('markdown'); });
  await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
  view.rerender({ thread: nextThread });
  await act(() => first);
  act(() => view.result.current.messages.startExportSelection('next-reply'));
  let second!: Promise<void>;
  act(() => { second = view.result.current.messages.selection.confirm('markdown'); });
  await waitFor(() => expect(prepare).toHaveBeenCalledTimes(2));
  await act(async () => { completions[0](prepared('old', 'markdown')); });
  expect(view.result.current.preview.state?.preview).toBeNull();
  expect(view.result.current.messages.selection.messageIds).toEqual(['next-reply']);
  await act(async () => { completions[1](prepared('new', 'markdown')); await second; });
  expect(view.result.current.preview.state?.preview?.file.id).toBe('new');
});

it.each(['markdown', 'html'] as const)('copies selected %s content with the appropriate clipboard representation', async (format) => {
  const writes: Array<Record<string, Blob>> = [];
  const writeText = vi.fn(async (_text: string) => undefined);
  vi.stubGlobal('ClipboardItem', class { constructor(readonly data: Record<string, Blob>) {} });
  vi.stubGlobal('navigator', { clipboard: { writeText, write: async (items: Array<{ data: Record<string, Blob> }>) => { writes.push(items[0].data); } } });
  vi.stubGlobal('setsunaDesktop', { desktop: { prepareConversationExport: async () => prepared('text', format) } });
  const client = { getThread: async () => snapshot };
  const view = renderHook(() => {
    const preview = useConversationExportPreview(client, 'thread');
    return { preview, actions: useConversationExportActions(preview.state?.preview ?? null) };
  }, { wrapper: ToastProvider });
  await act(() => view.result.current.preview.prepare('thread', format, ['reply']));
  await act(() => view.result.current.actions.run('copy'));
  const text = format === 'html' ? await writes[0]['text/plain'].text() : writeText.mock.calls[0][0];
  expect(text).toContain('**selected-reply**');
  expect(text).not.toContain('unselected-question');
  if (format === 'html') expect(await writes[0]['text/html'].text()).toContain('<strong>selected-reply</strong>');
});
