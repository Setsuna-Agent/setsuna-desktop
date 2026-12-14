// @vitest-environment happy-dom

import { parsePluginMentions, pluginAppMentionText, type WorkspaceProject, type DesktopRuntimeClient, type RuntimeMessage, type RuntimePluginSummary, type RuntimeQueuedTurnInput, type RuntimeSkillSummary, type RuntimeThread } from '@setsuna-desktop/contracts';
import { designMentionText } from '@setsuna-desktop/feature-design/contracts';
import { parseDesignSelectionMentions } from '@setsuna-desktop/feature-design/contracts/design-selection-mention';
import type { DesignCanvasSelection, DesignClient } from '@setsuna-desktop/feature-design/renderer';
import { createChatCanvasSelections } from '../../../../src/composition/design/chatCanvasSelections.js';
import { DesignSelectionProvider } from '../../../../src/features/chat/mentions/DesignSelectionReference.js';
import { DesignFeatureServiceBoundary } from '../../../../src/composition/design/DesignClientContext.js';
import { browserTabMentionText, type BrowserTabReference } from '@setsuna-desktop/feature-browser/contracts';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { ConfirmationProvider } from '@setsuna-desktop/renderer-ui';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatComposer } from '../../../../src/features/chat/ChatComposer.js';
import { UserMessageEditor } from '../../../../src/features/chat/conversation/messages/UserMessageEditor.js';
import { chatScreenshotShortcutHandlers } from '../../../../src/app/controller/chatScreenshotShortcuts.js';
import { useAppKeyboardShortcuts } from '../../../../src/app/controller/useAppKeyboardShortcuts.js';
import { KeyboardShortcutsProvider } from '../../../../src/shared/shortcuts/KeyboardShortcutsProvider.js';
import { useChatComposerSession, type ChatComposerTargetIdentity } from '../../../../src/features/chat/hooks/useChatComposerSession.js';
import type { ChatQueuedTurnActions } from '../../../../src/features/chat/hooks/useQueuedTurnInputActions.js';
import { ChildBrowserMentions, WorkspaceBrowserMentions } from '../../../../src/features/chat/mentions/WorkspaceBrowserMentions.js';
import { createBrowserPanel } from '../../../../src/features/workspace/model.js';
import { BrowserTabMentionsProvider, useBrowserTabMentions } from '../../../../src/features/chat/mentions/BrowserTabReference.js';
import { CHAT_COMPOSER_CLIPBOARD_TYPE } from '../../../../src/features/chat/composer/chatComposerClipboard.js';
import { MAX_INLINE_PASTE_CHARACTERS } from '../../../../src/features/chat/composer/useChatComposerClipboard.js';
import { RendererPluginTestHost } from '../../support/RendererPluginTestHost.js';

afterEach(() => { cleanup(); localStorage.clear(); });

const plugin: RuntimePluginSummary = {
  id: 'editable-table', name: 'Tables', installedAt: '', skills: [], hooks: [], hookCount: 0, resources: [], mcpServers: [],
  extension: { apiVersion: 1, runtime: 'node-worker', trust: 'trusted', capabilities: ['ui'],
    rendererUi: { schemaVersion: 2, actions: [], contributions: [{ id: 'table.page', slot: 'renderer.plugin.page',
      navigation: { label: '我的表格' }, document: { htmlResourceId: 'html', actionIds: [] } }] } },
};

it.each(['plus', 'slash'])('助理输入框通过 %s 选择插件和 Skill 后，发送保留二者的引用标识', async (trigger) => {
  const skill: RuntimeSkillSummary = { id: 'review', name: 'Review', kind: 'builtin', enabled: true };
  const send = vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => false);
  render(<Harness presentation="messenger" plugins={[plugin]} skills={[skill]} send={send} />);
  const input = screen.getByRole('textbox');
  const openMenu = () => {
    if (trigger === 'plus') fireEvent.click(screen.getByRole('button', { name: '打开命令菜单' }));
    else paste(input, '/');
  };
  openMenu();
  fireEvent.mouseDown(await screen.findByRole('option', { name: /Review/ }));
  openMenu();
  fireEvent.mouseDown(await screen.findByRole('option', { name: /Tables/ }));
  paste(input, '解释一下');
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  const [content, options] = send.mock.calls[0]!;
  expect(parsePluginMentions(String(content))).toEqual([expect.objectContaining({ pluginId: plugin.id })]);
  expect(options).toMatchObject({ skillIds: ['review'], skillReferences: [{ skillId: 'review', start: 0, end: 6 }] });
});

it('attaches an app by @ without a project, restores its draft and preserves its identity when sent', async () => {
  const send = vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true);
  const view = render(<Harness initialDraft="@表格" plugins={[plugin]} send={send} />);
  const input = screen.getByRole('textbox');
  act(() => placeCaret(input, 3));
  const option = await screen.findByRole('option', { name: '我的表格' });
  fireEvent.mouseDown(option);
  const clipboard = new Map<string, string>();
  const clipboardData = { files: [], getData: (type: string) => clipboard.get(type) ?? '',
    setData: (type: string, value: string) => { clipboard.set(type, value); } };
  const range = document.createRange();
  range.selectNodeContents(input);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
  fireEvent.cut(input, { clipboardData });
  fireEvent.paste(input, { clipboardData });
  expect(send).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  const serialized = send.mock.calls[0][0] as unknown as string;
  expect(parsePluginMentions(serialized)).toEqual([expect.objectContaining({ pluginId: plugin.id, contributionId: 'table.page' })]);
  view.unmount();
  send.mockClear();
  render(<Harness initialDraft={`${serialized} 修改表头`} plugins={[plugin]} send={send} />);
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  await waitFor(() => expect(send).toHaveBeenCalledWith(`${serialized} 修改表头`, expect.anything()));
  expect(serialized.trim()).toBe(pluginAppMentionText({ pluginId: plugin.id, contributionId: 'table.page', name: '我的表格' }));
});

it.each(['/', '$'])('continues selecting @ apps and %s Skills after inserting an app reference', async (marker) => {
  const skill: RuntimeSkillSummary = { id: 'review', name: 'Review', kind: 'builtin', enabled: true };
  const send = vi.fn(async () => false);
  render(<Harness plugins={[plugin]} skills={[skill]} send={send} />);
  const input = screen.getByRole('textbox');
  paste(input, '@表格');
  fireEvent.mouseDown(await screen.findByRole('option', { name: '我的表格' }));
  paste(input, '@表格');
  await screen.findByRole('option', { name: '我的表格' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(send).not.toHaveBeenCalled();
  paste(input, `${marker}Review`);
  const option = await screen.findByRole('option', { name: /Review/ });
  expect(document.activeElement).toBe(input);
  fireEvent.mouseDown(option);
  expect(document.activeElement).toBe(input);
  await act(async () => fireEvent.keyDown(input, { key: 'Enter' }));
  const appText = pluginAppMentionText({ pluginId: plugin.id, contributionId: 'table.page', name: '我的表格' });
  expect(send).toHaveBeenCalledExactlyOnceWith(`${appText} ${appText} Review `, expect.objectContaining({ skillIds: ['review'] }));
});

it('selects only enabled Skills with $ and preserves surrounding text and reference identities', async () => {
  const skills: RuntimeSkillSummary[] = [
    { id: 'build', name: 'Build', kind: 'builtin', enabled: true, description: 'Compile project' },
    { id: 'review', name: 'Review', kind: 'builtin', enabled: true },
    { id: 'disabled', name: 'Disabled', kind: 'builtin', enabled: false },
  ];
  const send = vi.fn(async () => false);
  render(<Harness initialDraft="before  after" skills={skills} plugins={[plugin]} send={send} />);
  const input = screen.getByRole('textbox');
  act(() => placeCaret(input, 'before '.length));
  paste(input, '$');
  expect(screen.getAllByRole('option')).toHaveLength(2);
  expect(screen.getByRole('option', { name: /Build/ })).toBeTruthy();
  expect(screen.getByRole('option', { name: /Review/ })).toBeTruthy();
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(document.activeElement).toBe(input);
  expect(input.textContent).toBe('before $ after');
  paste(input, 'COMPILE');
  expect(screen.getAllByRole('option')).toHaveLength(1);
  fireEvent.keyDown(input, { key: 'Tab' });
  expect(send).not.toHaveBeenCalled();
  expect(caretSuffix(input)).toBe(' after');
  paste(input, '$');
  expect(screen.getAllByRole('option')).toHaveLength(1);
  expect(screen.getByRole('option', { name: /Review/ })).toBeTruthy();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(send).not.toHaveBeenCalled();
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  expect(send).toHaveBeenCalledExactlyOnceWith('before Build Review  after', expect.objectContaining({
    skillIds: ['build', 'review'],
    skillReferences: [{ skillId: 'build', start: 7, end: 12 }, { skillId: 'review', start: 13, end: 19 }],
  }));
});

it('uploads a long paste verbatim as TXT, preserves the draft, and sends the stored attachment', async () => {
  const text = '中文 🙂\r\n'.repeat(MAX_INLINE_PASTE_CHARACTERS);
  const uploaded = { id: 'text-1', assetId: 'text-1', source: 'runtime' as const, name: 'pasted.txt', type: 'text/plain', size: new TextEncoder().encode(text).length };
  const uploadAttachment = vi.fn<DesktopRuntimeClient['uploadAttachment']>(async () => uploaded);
  const linkAttachment = vi.fn(async () => null);
  const send = vi.fn(async () => true);
  render(<Harness initialDraft="请分析" client={{ linkAttachment, uploadAttachment, deleteAttachment: vi.fn() } as unknown as DesktopRuntimeClient} send={send} />);
  const input = screen.getByRole('textbox');
  placeCaret(input, 0);
  paste(input, text);
  await waitFor(() => expect(uploadAttachment).toHaveBeenCalledOnce());
  const [request] = uploadAttachment.mock.calls[0];
  expect(request.name).toMatch(/^pasted-\d+\.txt$/u);
  expect(request.type).toBe('text/plain');
  expect(new TextDecoder().decode(request.data)).toBe(text);
  expect(input.textContent).toBe('请分析');
  await waitFor(() => expect(screen.getByRole('button', { name: '发送' }).hasAttribute('disabled')).toBe(false));
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(send).toHaveBeenCalledWith('请分析', expect.objectContaining({ attachments: [uploaded] })));
});

it('attaches a confirmed slash screenshot to the originating draft across a conversation switch', async () => {
  const png = Uint8Array.of(137, 80, 78, 71);
  let accept!: () => void;
  const captureScreenshot = vi.fn(() => new Promise<{ ok: true; data: Uint8Array; type: string }>((resolve) => {
    accept = () => resolve({ ok: true, data: png, type: 'image/png' });
  }));
  vi.stubGlobal('setsunaDesktop', { desktop: { captureScreenshot } });
  const image = { id: 'image', assetId: 'asset', source: 'runtime' as const, type: 'image/png', name: 'shot.png', size: png.length };
  const uploadAttachment = vi.fn(async () => image);
  const client = { uploadAttachment, linkAttachment: vi.fn(async () => null), deleteAttachment: vi.fn() } as unknown as DesktopRuntimeClient;
  const send = vi.fn(async () => true);
  try {
    const view = render(<SessionHarness target="thread:A" client={client} send={send} />);
    const input = screen.getByRole('textbox');
    paste(input, '原草稿 /隐藏窗口并截图');
    await screen.findByRole('option', { name: /^隐藏窗口并截图/ });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(captureScreenshot).toHaveBeenCalledExactlyOnceWith(true);
    view.rerender(<SessionHarness target="thread:B" client={client} send={send} />);
    await act(async () => { accept(); });
    expect(uploadAttachment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ data: png, type: 'image/png' }));
    expect(send).not.toHaveBeenCalled();
    paste(screen.getByRole('textbox'), '另一个草稿');
    await act(async () => { fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }); });
    expect(send).toHaveBeenLastCalledWith('另一个草稿', expect.objectContaining({ attachments: [] }));
    view.rerender(<SessionHarness target="thread:A" client={client} send={send} />);
    await act(async () => { fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }); });
    expect(send).toHaveBeenLastCalledWith(expect.stringMatching(/^原草稿\s*$/u), expect.objectContaining({ attachments: [image] }));
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['darwin', 'win32'] as const)('captures into the focused draft when a message and a chat are both editable on %s', async (platform) => {
  const png = Uint8Array.of(137, 80, 78, 71);
  const captureScreenshot = vi.fn(async (hideWindow: boolean) => hideWindow ? { ok: true, data: png, type: 'image/png' } : null);
  vi.stubGlobal('setsunaDesktop', { desktop: { captureScreenshot, onKeyboardShortcutInput: () => () => {} } });
  const image = { id: 'shot', assetId: 'shot', source: 'runtime' as const, name: 'shot.png', type: 'image/png', size: png.length };
  const client = { uploadAttachment: vi.fn(async () => image), deleteAttachment: vi.fn(async () => ({ deleted: true })),
    linkAttachment: vi.fn(async () => null) };
  const send = vi.fn(async () => false);
  const edit = vi.fn(async () => false);
  const pressShortcut = async (input: HTMLElement, shiftKey: boolean) => {
    const event = new KeyboardEvent('keydown', { code: 'KeyS', key: 's', altKey: true, shiftKey,
      metaKey: platform === 'darwin', ctrlKey: platform === 'win32', bubbles: true, cancelable: true });
    // happy-dom reports ordinary Alt as AltGraph. This input uses the left Alt/Option key.
    Object.defineProperty(event, 'getModifierState', { value: () => false });
    await act(async () => { input.focus(); input.dispatchEvent(event); });
  };
  const handlers = chatScreenshotShortcutHandlers(true);
  function Shortcuts() { useAppKeyboardShortcuts(handlers); return null; }
  try {
    render(<KeyboardShortcutsProvider initialPlatform={platform}>
      <Shortcuts />
      <div hidden data-chat-workspace="side"><div data-chat-screenshot-target="draft" /></div>
      <section data-chat-workspace="side">
        <Harness initialDraft="主草稿" client={client as unknown as DesktopRuntimeClient} send={send} />
      </section>
      <RendererPluginTestHost><UserMessageEditor message={message('old', '修改后的消息')} client={client}
        disabled={false} submitting={false} plugins={[]} skills={[]} onSearchProjectEntries={vi.fn()} onCancel={vi.fn()} onSubmit={edit} /></RendererPluginTestHost>
    </KeyboardShortcutsProvider>);
    const main = screen.getByRole('textbox', { name: /输入消息/ });
    const inline = screen.getByRole('textbox', { name: '编辑' });
    await pressShortcut(main, false);
    // From the canvas, a design workspace routes to its visible chat sidebar.
    await pressShortcut(document.body, true);
    await pressShortcut(inline, true);
    expect(captureScreenshot.mock.calls).toEqual([[false], [true], [true]]);
    await act(async () => { fireEvent.keyDown(inline, { key: 'Enter' }); });
    expect(edit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: '修改后的消息', attachments: [image] }));
    await act(async () => { fireEvent.keyDown(main, { key: 'Enter' }); });
    expect(send).toHaveBeenCalledExactlyOnceWith('主草稿', expect.objectContaining({ attachments: [image] }));
  } finally {
    vi.unstubAllGlobals();
  }
});

it('links dropped local files through the attachment pipeline and sends them with the existing draft', async () => {
  const file = new File(['pdf'], 'report.pdf', { type: 'application/pdf' });
  const attachment = { id: 'drop', assetId: 'drop', source: 'runtime' as const, name: file.name, type: file.type, size: file.size };
  const linkAttachment = vi.fn(async () => attachment);
  const uploadAttachment = vi.fn();
  const send = vi.fn(async () => true);
  render(<Harness initialDraft="请分析" client={{ linkAttachment, uploadAttachment, deleteAttachment: vi.fn() } as unknown as DesktopRuntimeClient} send={send} />);
  const input = screen.getByRole('textbox');
  const data = new DataTransfer();
  data.items.add(file);
  await act(async () => { fireEvent.drop(input, { dataTransfer: data }); });
  expect(linkAttachment).toHaveBeenCalledExactlyOnceWith(file);
  expect(uploadAttachment).not.toHaveBeenCalled();
  expect(input.textContent).toBe('请分析');
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  expect(send).toHaveBeenCalledWith('请分析', expect.objectContaining({ attachments: [attachment] }));
});

it.each(['plain', 'structured'] as const)('keeps the caret after a %s paste so subsequent newlines stay at the insertion point', (format) => {
  render(<Harness initialDraft="before after" />);
  const input = screen.getByRole('textbox');
  placeCaret(input, 7);
  const text = 'x'.repeat(MAX_INLINE_PASTE_CHARACTERS);
  paste(input, text, format === 'structured' ? JSON.stringify({ version: 1, parts: [{ type: 'text', value: text }] }) : '');
  expect(input.textContent).toBe(`before ${text}after`);
  expect(document.activeElement).toBe(input);
  expect(caretSuffix(input)).toBe('after');
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
  expect(input.textContent).toBe(`before ${text}\nafter`);
  expect(caretSuffix(input)).toBe('after');
});

it('browses only user prompts from the start and restores the unsent draft', () => {
  const messages = [message('first', 'first\nquestion'), message('assistant', 'reply', 'assistant'), message('hidden', 'internal')];
  messages[2].visibility = 'model';
  messages.push({ ...message('hook', 'hook prompt'), promptSource: 'hook' }, message('last', 'last question'));
  render(<Harness initialDraft={'unsent\ndraft'} messages={messages} />);
  const input = screen.getByRole('textbox');
  placeCaret(input, 0);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input.textContent).toBe('last question');
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input.textContent).toBe('first\nquestion');
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input.textContent).toBe('first\nquestion');
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(input.textContent).toBe('last question');
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(input.textContent).toBe('unsent\ndraft');
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(input.textContent).toBe('unsent\ndraft');
});

it('leaves arrows to text editing, selection and IME unless the caret is at the first character', () => {
  render(<Harness initialDraft={'first\nsecond'} messages={[message('history', 'previous prompt')]} />);
  const input = screen.getByRole('textbox');
  for (const offset of [2, 6]) {
    placeCaret(input, offset);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.textContent).toBe('first\nsecond');
  }
  placeCaret(input, 0);
  const selection = document.getSelection()!;
  selection.extend(input.firstChild!, 2);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input.textContent).toBe('first\nsecond');
  placeCaret(input, 0);
  for (const modifier of ['shiftKey', 'altKey', 'metaKey', 'ctrlKey']) {
    fireEvent.keyDown(input, { key: 'ArrowUp', [modifier]: true });
    expect(input.textContent).toBe('first\nsecond');
  }
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input.textContent).toBe('first\nsecond');
  fireEvent.compositionEnd(input);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input.textContent).toBe('previous prompt');
});

it('starts a fresh history browse after editing a recalled prompt and isolates conversation changes', () => {
  const messages = [message('1', 'older'), message('2', 'newer')];
  const view = render(<Harness messages={messages} />);
  const input = screen.getByRole('textbox');
  placeCaret(input, 0);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  input.textContent = 'edited prompt';
  fireEvent.input(input);
  placeCaret(input, 0);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input.textContent).toBe('newer');
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(input.textContent).toBe('edited prompt');
  view.rerender(<Harness threadId="another-thread" messages={[message('3', 'another history')]} />);
  placeCaret(input, 0);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input.textContent).toBe('another history');
});

it('restores structured skill references with a recalled prompt and with the unsent draft', async () => {
  const skill: RuntimeSkillSummary = { id: 'skill-1', name: 'Skill', enabled: true, kind: 'builtin' };
  const history = { ...message('1', 'Skill explain'), skillIds: [skill.id], skillReferences: [{ skillId: skill.id, start: 0, end: 5 }] };
  const send = vi.fn(async () => false);
  render(<Harness messages={[history]} skills={[skill]} send={send} />);
  const input = screen.getByRole('textbox');
  placeCaret(input, 0);
  paste(input, 'Skill draft', JSON.stringify({ version: 1, parts: [{ type: 'skill', skillId: skill.id }, { type: 'text', value: ' draft' }] }));
  placeCaret(input, 0);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  expect(send).toHaveBeenLastCalledWith('Skill explain', expect.objectContaining({ skillIds: [skill.id], skillReferences: history.skillReferences }));
  placeCaret(input, 0);
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  expect(send).toHaveBeenLastCalledWith('Skill draft', expect.objectContaining({ skillIds: [skill.id] }));
});

it('sends the selected linked draft when two storage locations contain the same design filename', async () => {
  const origins = ['local', 'a'.repeat(64)].map((storageId, i) => ({
    ref: { storageId, path: '界面 (2).design.json' }, documentId: 'copied-id', directory: i ? '/design-studio' : '/local',
  }));
  const project = { id: 'logical-project', name: 'Project' } as WorkspaceProject;
  const client = { projectDesigns: async (id: string) => id === project.id ? origins : [] } as DesignClient;
  const send = vi.fn(async () => false);
  render(<DesignFeatureServiceBoundary client={client}>
    <Harness newThread project={project} initialDraft="@界面" send={send} />
  </DesignFeatureServiceBoundary>);
  const input = screen.getByRole('textbox');
  act(() => { placeCaret(input, 3); fireEvent.focus(input); });
  fireEvent.mouseDown(await screen.findByRole('option', { name: /界面.*design-studio/ }));
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  expect(send).toHaveBeenCalledExactlyOnceWith(designMentionText(origins[1]) + ' ', expect.anything());
});

it('sends the picked board from its source draft and drops a gesture started in the previous conversation', async () => {
  const send = vi.fn(async (..._args: unknown[]) => false);
  const owner = { documentId: 'copied-id', ref: { path: '首页 (A).design.json', storageId: 'local' } };
  const board = { documentId: owner.documentId, label: '首页', boards: ['home'], ids: ['home'] };
  let begin!: Parameters<DesignCanvasSelection['subscribePicks']>[0];
  function conversation(id: string, storageId: string) {
    const selections = createChatCanvasSelections(vi.fn());
    selections.connect({ ...owner, ref: { ...owner.ref, storageId } }, {
      subscribePicks(listener) { begin = listener; return () => {}; }, reveal: vi.fn(),
    });
    return <DesignSelectionProvider value={selections.composer}><Harness key={id} threadId={id} initialDraft="调整间距" send={send} /></DesignSelectionProvider>;
  }
  const ui = render(conversation('first', 'local'));
  const previousGesture = begin()!;
  const storageId = 'a'.repeat(64);
  ui.rerender(conversation('second', storageId));
  act(() => { begin()!(board); previousGesture(board); });
  await act(async () => { fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }); });
  expect(send).toHaveBeenCalledOnce();
  const content = String(send.mock.calls[0][0]);
  expect(content).toContain('调整间距');
  expect(parseDesignSelectionMentions(content).map((entry) => entry.reference)).toEqual([{ ...board, ref: { ...owner.ref, storageId } }]);
});

it.each(['primary', 'side'])('sends an @ reference owned by the %s composer in a shared layout', async (owner) => {
  const panels = ['primary', 'side', 'sibling'].map(id => ({
    ...createBrowserPanel(id, `https://${id}.example/`), title: 'Results',
    browserOwnerThreadId: id === 'primary' ? undefined : id,
  }));
  const send = vi.fn(async () => false);
  const composer = <Harness initialDraft="@" threadId={owner} send={send} />;
  render(<WorkspaceBrowserMentions side={panels.slice(0, 2)} bottom={panels.slice(2)} primaryThreadId="primary">
    {owner === 'primary' ? composer : <ChildBrowserMentions threadId={owner}>{composer}</ChildBrowserMentions>}
  </WorkspaceBrowserMentions>);
  const input = screen.getByRole('textbox');
  act(() => { placeCaret(input, 1); fireEvent.focus(input); });
  await screen.findByRole('listbox');
  expect(screen.getAllByRole('option')).toHaveLength(1);
  fireEvent.keyDown(input, { key: 'Enter' });
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  expect(send).toHaveBeenCalledWith(`${browserTabMentionText({ id: owner, url: `https://${owner}.example/`, title: 'Results' })} `, expect.anything());
});

it('sends the keyboard-selected tab even when another mention group arrives before it', async () => {
  const tabs = [
    { id: 'tab-one', title: '相同标题', url: 'https://one.example.com/' },
    { id: 'tab-two', title: '相同标题', url: 'https://two.example.com/' },
  ];
  const send = vi.fn(async () => false);
  const view = render(<Harness initialDraft="@" tabs={tabs} send={send} />);
  const input = screen.getByRole('textbox');
  act(() => { placeCaret(input, 1); fireEvent.focus(input); });
  await screen.findByRole('listbox');
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  view.rerender(<Harness initialDraft="@" tabs={tabs} plugins={[plugin]} send={send} />);
  await screen.findByRole('option', { name: '我的表格' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(send).not.toHaveBeenCalled();
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  expect(send).toHaveBeenCalledWith(`${browserTabMentionText(tabs[1])} `, expect.anything());
});

it('filters browser tabs by URL and inserts the clicked tab at the mention query', async () => {
  const tabs = [
    { id: 'one', title: '文档', url: 'https://one.example.com/' },
    { id: 'two', title: '搜索', url: 'https://two.example.com/' },
  ];
  const send = vi.fn(async () => false);
  render(<Harness initialDraft="请检查 @two.example" tabs={tabs} send={send} />);
  const input = screen.getByRole('textbox');
  act(() => { placeCaret(input, '请检查 @two.example'.length); fireEvent.focus(input); });
  const option = await screen.findByRole('option', { name: /搜索/ });
  fireEvent.mouseDown(option);
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  expect(send).toHaveBeenCalledWith(`请检查 ${browserTabMentionText(tabs[1])} `, expect.anything());
});

it('retains browser tab identities through draft, clipboard and history restoration even after the tab closes', async () => {
  const tab = { id: 'closed-tab', title: '页面', url: 'https://example.com/' };
  const reference = browserTabMentionText(tab);
  const send = vi.fn(async () => false);
  render(<Harness initialDraft={`${reference} 草稿`} messages={[message('old', `${reference} 历史`)]} send={send} />);
  const input = screen.getByRole('textbox');
  const submit = async (expected: string) => {
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
    expect(send).toHaveBeenLastCalledWith(expected, expect.anything());
  };
  await submit(`${reference} 草稿`);
  placeCaret(input, 0);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  await submit(`${reference} 历史`);
  placeCaret(input, 0);
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  await submit(`${reference} 草稿`);
  const copied = new Map<string, string>();
  const clipboardData = { files: [], getData: (type: string) => copied.get(type) ?? '', setData: (type: string, value: string) => copied.set(type, value) };
  const range = document.createRange();
  range.selectNodeContents(input);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
  fireEvent.cut(input, { clipboardData });
  expect(JSON.parse(copied.get(CHAT_COMPOSER_CLIPBOARD_TYPE)!)).toMatchObject({ parts: [{ type: 'browser-tab', tab }, { type: 'text', value: ' 草稿' }] });
  fireEvent.paste(input, { clipboardData });
  await submit(`${reference} 草稿`);
});

it('restores typed text and selected files into a remounted composer and submits them together', async () => {
  const attachment = { id: 'file-A', assetId: 'file-A', source: 'runtime' as const, name: 'A.pdf', size: 4, type: 'application/pdf' };
  const deleteAttachment = vi.fn().mockResolvedValue({ deleted: true });
  const client = { linkAttachment: vi.fn(async () => attachment), deleteAttachment } as unknown as DesktopRuntimeClient;
  const send = vi.fn(async () => true);
  const view = render(<SessionHarness target="thread:A" client={client} send={send} />);
  paste(screen.getByRole('textbox'), 'A 未发送的内容');
  await act(async () => fireEvent.change(view.container.querySelector('input[type="file"]')!, {
    target: { files: [new File(['file'], 'A.pdf', { type: 'application/pdf' })] },
  }));
  view.rerender(<SessionHarness target="thread:B" client={client} send={send} />);
  expect(screen.getByRole('textbox').textContent).toBe('');
  paste(screen.getByRole('textbox'), 'B 的内容');
  view.rerender(<SessionHarness target="new-thread-slot:global" client={client} send={send} />);
  expect(screen.getByRole('textbox').textContent).toBe('');
  view.rerender(<SessionHarness target="thread:A" client={client} send={send} />);
  expect(screen.getByRole('textbox').textContent).toBe('A 未发送的内容');
  expect(deleteAttachment).not.toHaveBeenCalled();
  await act(async () => fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }));
  expect(send).toHaveBeenCalledWith('A 未发送的内容', expect.objectContaining({ attachments: [attachment] }));
  view.rerender(<SessionHarness target="thread:B" client={client} send={send} />);
  expect(screen.getByRole('textbox').textContent).toBe('B 的内容');
});

it.each([true, false])('locks text-only submissions across editor remounts until the send settles (%s)', async (sent) => {
  let settle!: (sent: boolean) => void;
  const send = vi.fn<(...args: unknown[]) => Promise<boolean>>()
    .mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }))
    .mockResolvedValue(false);
  const client = {} as DesktopRuntimeClient;
  const view = render(<SessionHarness target="new-thread-slot:global" client={client} send={send} />);
  paste(screen.getByRole('textbox'), 'First message');
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  expect(send).toHaveBeenCalledExactlyOnceWith('First message', expect.objectContaining({ attachments: [] }));

  view.rerender(<SessionHarness target="thread:other" client={client} send={send} />);
  view.rerender(<SessionHarness target="new-thread-slot:global" client={client} send={send} />);
  expect(screen.getByRole('textbox').textContent).toBe('First message');
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  expect(send).toHaveBeenCalledOnce();

  await act(async () => settle(sent));
  if (sent) {
    const input = screen.getByRole('textbox');
    input.textContent = 'Next message';
    fireEvent.input(input);
  }
  await act(async () => fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }));
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith(sent ? 'Next message' : 'First message', expect.anything());
});

it('retains a Skill chosen from the slash menu after remounting the draft', async () => {
  const skills: RuntimeSkillSummary[] = [{ id: 'skill-1', name: 'Review', enabled: true, kind: 'builtin' }];
  const client = {} as DesktopRuntimeClient;
  const send = vi.fn(async () => false);
  const view = render(<SessionHarness target="thread:A" client={client} send={send} skills={skills} />);
  paste(screen.getByRole('textbox'), '/Review');
  fireEvent.mouseDown(await screen.findByRole('option', { name: /Review/ }));
  view.rerender(<SessionHarness target="thread:B" client={client} send={send} skills={skills} />);
  view.rerender(<SessionHarness target="thread:A" client={client} send={send} skills={skills} />);
  await act(async () => fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }));
  expect(send).toHaveBeenCalledWith('Review ', expect.objectContaining({
    skillIds: ['skill-1'], skillReferences: [{ skillId: 'skill-1', start: 0, end: 6 }],
  }));
});

it('restores selected Skills by ID and exact range after navigation, and removes them after editing or sending', async () => {
  const skills: RuntimeSkillSummary[] = [
    { id: 'builtin-review', name: 'Review', enabled: true, kind: 'builtin' },
    { id: 'user-review', name: 'Review', enabled: true, kind: 'user' },
  ];
  const client = {} as DesktopRuntimeClient;
  const send = vi.fn(async () => false);
  const view = render(<SessionHarness target="thread:A" client={client} send={send} skills={skills} />);
  paste(screen.getByRole('textbox'), '  Review Review then Review  ', JSON.stringify({ version: 1, parts: [
    { type: 'text', value: '  Review ' },
    { type: 'skill', skillId: skills[0].id },
    { type: 'text', value: ' then ' },
    { type: 'skill', skillId: skills[1].id },
    { type: 'text', value: '  ' },
  ] }));
  view.rerender(<SessionHarness target="thread:B" client={client} send={send} skills={skills} />);
  paste(screen.getByRole('textbox'), 'Review as plain text');
  view.rerender(<SessionHarness target="thread:A" client={client} send={send} skills={skills} />);
  await act(async () => fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }));
  expect(send).toHaveBeenLastCalledWith('  Review Review then Review  ', expect.objectContaining({
    skillIds: skills.map((skill) => skill.id),
    skillReferences: [
      { skillId: skills[0].id, start: 7, end: 13 },
      { skillId: skills[1].id, start: 19, end: 25 },
    ],
  }));
  // Replacing a tag with identical plain text must still remove its saved selection.
  const input = screen.getByRole('textbox');
  input.textContent = '  Review Review then Review  ';
  fireEvent.input(input);
  view.rerender(<SessionHarness target="thread:B" client={client} send={send} skills={skills} />);
  await act(async () => fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }));
  expect(send).toHaveBeenLastCalledWith('Review as plain text', expect.objectContaining({ skillIds: [] }));
  view.rerender(<SessionHarness target="thread:A" client={client} send={send} skills={skills} />);
  send.mockResolvedValueOnce(true);
  await act(async () => fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }));
  expect(send).toHaveBeenLastCalledWith('  Review Review then Review  ', expect.objectContaining({ skillIds: [] }));
  view.rerender(<SessionHarness target="thread:B" client={client} send={send} skills={skills} />);
  view.rerender(<SessionHarness target="thread:A" client={client} send={send} skills={skills} />);
  expect(screen.getByRole('textbox').textContent).toBe('');
});

it.each([false, true])('takes a queued input into an ordinary draft, protects existing text until confirmed and leaves other queue actions available (attachment only: %s)', async (attachmentOnly) => {
  const target = 'thread:thread-1';
  const windowKey = 'primary:0';
  const queued: RuntimeQueuedTurnInput = {
    id: 'queued-1', input: attachmentOnly ? '' : 'Queued task', createdAt: '',
    attachments: [{ id: 'original', assetId: 'original', source: 'runtime', name: 'original.txt', type: 'text/plain', size: 4 }],
  };
  const next: RuntimeQueuedTurnInput = { id: 'queued-2', input: 'Other pending input', createdAt: '' };
  const actions: ChatQueuedTurnActions = {
    deleteQueuedTurnInput: vi.fn(async () => true), reorderQueuedTurnInputs: vi.fn(async () => true),
    sendQueuedTurnInputNow: vi.fn(async () => true), retrieveQueuedTurnInput: vi.fn(async () => queued),
  };
  const send = vi.fn(async () => true);
  const client = { uploadAttachment: vi.fn(), linkAttachment: vi.fn(), deleteAttachment: vi.fn(async () => ({ deleted: true })) } as unknown as DesktopRuntimeClient;
  render(<SessionHarness target={target} windowKey={windowKey} client={client} send={send}
    queuedTurnInputs={[queued, next]} queuedTurnActions={actions} />);
  paste(screen.getByRole('textbox'), 'Replace this existing draft');
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '取回编辑' })[0]); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '取消' })); });
  expect(actions.retrieveQueuedTurnInput).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox').textContent).toBe('Replace this existing draft');
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '取回编辑' })[0]); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '确认' })); });
  expect(actions.retrieveQueuedTurnInput).toHaveBeenCalledExactlyOnceWith(queued.id);
  const input = screen.getByRole('textbox');
  expect(input.textContent).toBe(queued.input);
  paste(input, ' edited');
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '立即发送' })[1]); });
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '删除' })[1]); });
  expect(actions.sendQueuedTurnInputNow).toHaveBeenCalledExactlyOnceWith(next.id);
  expect(actions.deleteQueuedTurnInput).toHaveBeenCalledExactlyOnceWith(next.id);

  act(() => window.dispatchEvent(new Event('beforeunload')));
  const restored = renderHook(() => useChatComposerSession(target, client, windowKey));
  expect(restored.result.current.draft.trim()).toBe(`${queued.input} edited`.trim());
  restored.unmount();
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ attachments: queued.attachments }));
  expect((send.mock.calls[0] as unknown as [string])[0].trim()).toBe(`${queued.input} edited`.trim());
});

it('keeps an attachment-only draft when retrieval is cancelled or the queue has already dispatched the item', async () => {
  const queued: RuntimeQueuedTurnInput = { id: 'queued', input: 'Queued task', createdAt: '' };
  const image = { id: 'image', assetId: 'image', source: 'runtime' as const, name: 'draft.png', type: 'image/png', size: 4 };
  const client = { linkAttachment: vi.fn(async () => image), deleteAttachment: vi.fn() } as unknown as DesktopRuntimeClient;
  const actions: ChatQueuedTurnActions = {
    deleteQueuedTurnInput: vi.fn(), reorderQueuedTurnInputs: vi.fn(), sendQueuedTurnInputNow: vi.fn(),
    retrieveQueuedTurnInput: vi.fn(async () => null),
  };
  const send = vi.fn(async () => true);
  const view = render(<SessionHarness target="thread:A" client={client} send={send}
    queuedTurnInputs={[queued]} queuedTurnActions={actions} />);
  await act(async () => fireEvent.change(view.container.querySelector('input[type="file"]')!, {
    target: { files: [new File(['file'], image.name, { type: image.type })] },
  }));
  fireEvent.click(screen.getByRole('button', { name: '取回编辑' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '取消' })); });
  expect(actions.retrieveQueuedTurnInput).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '取回编辑' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '确认' })); });
  expect(actions.retrieveQueuedTurnInput).toHaveBeenCalledExactlyOnceWith(queued.id);
  expect(client.deleteAttachment).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '发送' })); });
  expect(send).toHaveBeenCalledExactlyOnceWith('', expect.objectContaining({ attachments: [image] }));
});

it.each(['message', 'goal'] as const)('keeps a late taken %s in its originating draft with its send intent', async (kind) => {
  const queued: RuntimeQueuedTurnInput = { id: 'queued-1', kind, input: 'Taken from A', createdAt: '' };
  let resolveRetrieve!: (input: RuntimeQueuedTurnInput) => void;
  const pending = new Promise<RuntimeQueuedTurnInput>((resolve) => { resolveRetrieve = resolve; });
  const actions: ChatQueuedTurnActions = {
    deleteQueuedTurnInput: vi.fn(), reorderQueuedTurnInputs: vi.fn(), sendQueuedTurnInputNow: vi.fn(),
    retrieveQueuedTurnInput: vi.fn(() => pending),
  };
  const client = {} as DesktopRuntimeClient;
  const send = vi.fn(async () => true);
  const view = render(<SessionHarness target="thread:A" client={client} send={send}
    queuedTurnInputs={[queued]} queuedTurnActions={actions} />);
  fireEvent.click(screen.getByRole('button', { name: '取回编辑' }));
  view.rerender(<SessionHarness target="thread:B" client={client} send={send} />);
  paste(screen.getByRole('textbox'), 'Keep B draft');
  await act(async () => { resolveRetrieve(queued); });
  expect(screen.getByRole('textbox').textContent).toBe('Keep B draft');
  view.rerender(<SessionHarness target="thread:A" client={client} send={send} />);
  expect(screen.getByRole('textbox').textContent).toBe('Taken from A');
  await act(async () => { fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }); });
  expect(send).toHaveBeenCalledWith(queued.input, expect.any(Object));
  expect((send.mock.calls[0] as unknown as [string, { goalMode?: boolean }])[1].goalMode)
    .toBe(kind === 'goal' ? true : undefined);
  view.rerender(<SessionHarness target="thread:B" client={client} send={send} />);
  view.rerender(<SessionHarness target="thread:A" client={client} send={send} />);
  paste(screen.getByRole('textbox'), 'Ordinary follow-up');
  await act(async () => { fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }); });
  expect((send.mock.calls[1] as unknown as [string, { goalMode?: boolean }])[1].goalMode).toBeUndefined();
});

it.each(['', ' extra'])('replaces old Skill references in a remounted editor when a taken draft shares its prefix %j', async (suffix) => {
  const skill: RuntimeSkillSummary = { id: 'build', name: 'Build', kind: 'builtin', enabled: true };
  const queued: RuntimeQueuedTurnInput = { id: 'queued-plain', input: `Build run tests${suffix}`, createdAt: '' };
  let resolveRetrieve!: (input: RuntimeQueuedTurnInput) => void;
  const pending = new Promise<RuntimeQueuedTurnInput>((resolve) => { resolveRetrieve = resolve; });
  const actions: ChatQueuedTurnActions = {
    deleteQueuedTurnInput: vi.fn(), reorderQueuedTurnInputs: vi.fn(), sendQueuedTurnInputNow: vi.fn(),
    retrieveQueuedTurnInput: vi.fn(() => pending),
  };
  const send = vi.fn(async () => false);
  const client = {} as DesktopRuntimeClient;
  const view = render(<SessionHarness target="thread:A" client={client} send={send} skills={[skill]}
    queuedTurnInputs={[queued]} queuedTurnActions={actions} />);
  const input = screen.getByRole('textbox');
  paste(input, '$Build');
  fireEvent.mouseDown(await screen.findByRole('option', { name: /Build/ }));
  paste(input, 'run tests');
  fireEvent.click(screen.getByRole('button', { name: '取回编辑' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '确认' })); });
  view.rerender(<SessionHarness target="thread:B" client={client} send={send} skills={[skill]} />);
  view.rerender(<SessionHarness target="thread:A" client={client} send={send} skills={[skill]} />);
  await act(async () => { resolveRetrieve(queued); });
  await act(async () => { fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }); });
  expect(send).toHaveBeenCalledExactlyOnceWith(queued.input, expect.objectContaining({ skillIds: [] }));
});

it('keeps a form reply in the queue while busy and sends it by its original ID when idle', async () => {
  const reply: RuntimeQueuedTurnInput = { id: 'form-reply', input: 'Continue with the form response.', createdAt: '',
    userInputReply: { questionMessageId: 'question', resultMessageId: 'answer' } };
  const actions: ChatQueuedTurnActions = {
    deleteQueuedTurnInput: vi.fn(), reorderQueuedTurnInputs: vi.fn(),
    sendQueuedTurnInputNow: vi.fn(async () => true), retrieveQueuedTurnInput: vi.fn(),
  };
  const props = { queuedTurnInputs: [reply], queuedTurnActions: actions };
  const view = render(<Harness {...props} activeTurnId="running" />);
  fireEvent.click(screen.getByRole('button', { name: '取回编辑' }));
  fireEvent.click(screen.getByRole('button', { name: '等待当前轮次结束' }));
  expect(actions.retrieveQueuedTurnInput).not.toHaveBeenCalled();
  expect(actions.sendQueuedTurnInputNow).not.toHaveBeenCalled();

  view.rerender(<Harness {...props} activeTurnId={null} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '立即发送' })); });
  expect(actions.sendQueuedTurnInputNow).toHaveBeenCalledExactlyOnceWith(reply.id);
});

it('waits for queue retrieval before sending through the active-turn footer or keyboard', async () => {
  const queued: RuntimeQueuedTurnInput = { id: 'queued-1', input: 'Retrieved draft', createdAt: '' };
  let resolveRetrieve!: (input: RuntimeQueuedTurnInput) => void;
  const pending = new Promise<RuntimeQueuedTurnInput>((resolve) => { resolveRetrieve = resolve; });
  const actions: ChatQueuedTurnActions = {
    deleteQueuedTurnInput: vi.fn(), reorderQueuedTurnInputs: vi.fn(), sendQueuedTurnInputNow: vi.fn(),
    retrieveQueuedTurnInput: vi.fn(() => pending),
  };
  const send = vi.fn(async () => true);
  render(<Harness activeTurnId="active-turn" send={send} queuedTurnInputs={[queued]} queuedTurnActions={actions} />);
  const input = screen.getByRole('textbox');
  paste(input, 'Existing draft');
  fireEvent.click(screen.getByRole('button', { name: '取回编辑' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '确认' })); });
  fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(send).not.toHaveBeenCalled();
  await act(async () => { resolveRetrieve(queued); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '加入发送队列' })); });
  expect(send).toHaveBeenCalledExactlyOnceWith(queued.input, expect.any(Object));
});

it('retains the retrieval lock when returning to the original conversation', async () => {
  const first: RuntimeQueuedTurnInput = { id: 'first', input: 'First recovered draft', createdAt: '' };
  const second: RuntimeQueuedTurnInput = { id: 'second', input: 'Second recovered draft', createdAt: '' };
  let resolveRetrieve!: (input: RuntimeQueuedTurnInput) => void;
  const pending = new Promise<RuntimeQueuedTurnInput>((resolve) => { resolveRetrieve = resolve; });
  const actions: ChatQueuedTurnActions = {
    deleteQueuedTurnInput: vi.fn(), reorderQueuedTurnInputs: vi.fn(), sendQueuedTurnInputNow: vi.fn(),
    retrieveQueuedTurnInput: vi.fn(() => pending),
  };
  const client = {} as DesktopRuntimeClient;
  const send = vi.fn(async () => false);
  const conversation = (target: ChatComposerTargetIdentity) => <SessionHarness target={target} client={client} send={send}
    queuedTurnInputs={[first, second]} queuedTurnActions={actions} />;
  const view = render(conversation('thread:A'));
  paste(screen.getByRole('textbox'), 'Existing draft');
  fireEvent.click(screen.getAllByRole('button', { name: '取回编辑' })[0]);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '确认' })); });
  view.rerender(conversation('thread:B'));
  view.rerender(conversation('thread:A'));
  fireEvent.click(screen.getAllByRole('button', { name: '取回编辑' })[1]);
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  expect(actions.retrieveQueuedTurnInput).toHaveBeenCalledExactlyOnceWith(first.id);
  expect(send).not.toHaveBeenCalled();
  await act(async () => { resolveRetrieve(first); });
  expect(screen.getByRole('textbox').textContent).toBe(first.input);
  await act(async () => { fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }); });
  expect(send).toHaveBeenCalledExactlyOnceWith(first.input, expect.any(Object));
});

it('waits for a retained submission before retrieving a Goal after navigation', async () => {
  const queued: RuntimeQueuedTurnInput = { id: 'goal', kind: 'goal', input: 'Recovered objective', createdAt: '' };
  const actions: ChatQueuedTurnActions = {
    deleteQueuedTurnInput: vi.fn(), reorderQueuedTurnInputs: vi.fn(), sendQueuedTurnInputNow: vi.fn(),
    retrieveQueuedTurnInput: vi.fn(async () => queued),
  };
  let completeSend!: (sent: boolean) => void;
  const pending = new Promise<boolean>((resolve) => { completeSend = resolve; });
  const send = vi.fn<(...args: unknown[]) => Promise<boolean>>()
    .mockImplementationOnce(() => pending).mockResolvedValue(false);
  const client = {} as DesktopRuntimeClient;
  const conversation = (target: ChatComposerTargetIdentity) => <SessionHarness target={target} client={client} send={send}
    queuedTurnInputs={[queued]} queuedTurnActions={actions} />;
  const view = render(conversation('thread:A'));
  paste(screen.getByRole('textbox'), 'Submitting draft');
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  view.rerender(conversation('thread:B'));
  view.rerender(conversation('thread:A'));
  fireEvent.click(screen.getByRole('button', { name: '取回编辑' }));
  expect(actions.retrieveQueuedTurnInput).not.toHaveBeenCalled();
  await act(async () => { completeSend(true); });
  fireEvent.click(screen.getByRole('button', { name: '取回编辑' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '确认' })); });
  expect(actions.retrieveQueuedTurnInput).toHaveBeenCalledExactlyOnceWith(queued.id);
  await act(async () => { fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' }); });
  expect(send).toHaveBeenLastCalledWith(queued.input, expect.objectContaining({ goalMode: true }));
});

it.each(['', 'Restored draft'])('keeps project default skills out of the composer draft %j', async (initialDraft) => {
  const project: WorkspaceProject = { id: 'project', name: 'Project', createdAt: '', updatedAt: '', conversationDefaults: { skillIds: ['review'] } };
  const skill: RuntimeSkillSummary = { id: 'review', name: 'Review', enabled: true, kind: 'builtin' };
  const send = vi.fn(async () => true);
  const view = render(<Harness newThread project={project} initialDraft={initialDraft} skills={[]} send={send} />);
  view.rerender(<Harness newThread project={project} initialDraft={initialDraft} skills={[skill]} send={send} />);
  const input = screen.getByRole('textbox');
  expect(input.textContent).toBe(initialDraft);
  input.textContent = 'ask'; fireEvent.input(input);
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(send).toHaveBeenCalledWith('ask', expect.objectContaining({ skillIds: [] })));
});

function SessionHarness({ target, client, send, skills, windowKey, queuedTurnInputs, queuedTurnActions }: {
  target: ChatComposerTargetIdentity;
  client: DesktopRuntimeClient;
  send: (...args: unknown[]) => Promise<boolean>;
  skills?: RuntimeSkillSummary[];
  windowKey?: string;
  queuedTurnInputs?: RuntimeQueuedTurnInput[];
  queuedTurnActions?: ChatQueuedTurnActions;
}) {
  const session = useChatComposerSession(target, client, windowKey);
  return <Harness client={client} session={session} send={send} skills={skills}
    queuedTurnInputs={queuedTurnInputs} queuedTurnActions={queuedTurnActions} />;
}

function Harness({ presentation, preferenceKey, project, newThread = false, initialDraft = '', activeTurnId = null, client = {} as DesktopRuntimeClient, messages = [], skills = [], plugins = [], tabs, threadId = 'thread-1', send = async () => false, session, queuedTurnInputs = [], queuedTurnActions }: {
  presentation?: Parameters<typeof ChatComposer>[0]['presentation'];
  preferenceKey?: string; project?: WorkspaceProject; newThread?: boolean;
  initialDraft?: string;
  activeTurnId?: string | null;
  client?: DesktopRuntimeClient;
  messages?: RuntimeMessage[];
  skills?: RuntimeSkillSummary[];
  plugins?: RuntimePluginSummary[];
  tabs?: BrowserTabReference[];
  threadId?: string;
  send?: (...args: unknown[]) => Promise<boolean>;
  session?: ReturnType<typeof useChatComposerSession>;
  queuedTurnInputs?: RuntimeQueuedTurnInput[];
  queuedTurnActions?: ChatQueuedTurnActions;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const inheritedTabs = useBrowserTabMentions();
  return <RendererPluginTestHost><ConfirmationProvider><BrowserTabMentionsProvider value={tabs ?? inheritedTabs}><ChatComposer
    presentation={presentation}
    key={session?.composerKey} attachmentStore={session?.attachmentStore}
    draftSkillReferences={session?.draftSkillReferences}
    draftSendIntent={session?.draftSendIntent}
    retrievingQueuedInput={session?.retrievingQueuedInput}
    draftWorkspaceReferences={session?.draftWorkspaceReferences}
    activeTurnId={activeTurnId} client={client} config={null} canClearContext={false}
    contextUsage={{ compactedMessageCount: 0, percent: 0, totalTokens: 256_000, triggerScopes: [], usedTokens: 0, visiblePercent: 0 }}
    preferenceKey={preferenceKey} activeProject={project} currentThread={newThread ? null : { id: threadId, messages, queuedTurnInputs } as unknown as RuntimeThread}
    draft={session?.draft ?? draft} skills={skills} plugins={plugins} onDraftChange={session?.setDraft ?? setDraft} onSend={send}
    queuedTurnActions={queuedTurnActions ?? { deleteQueuedTurnInput: vi.fn(), retrieveQueuedTurnInput: vi.fn(), reorderQueuedTurnInputs: vi.fn(), sendQueuedTurnInputNow: vi.fn() }}
    onAccessModeChange={vi.fn()} onCancelActiveTurn={vi.fn()} onClearContext={vi.fn()} onCompactContext={vi.fn()}
    onSelectModel={vi.fn()} onStartThreadReview={vi.fn()} onSearchProjectEntries={vi.fn()}
  /></BrowserTabMentionsProvider></ConfirmationProvider></RendererPluginTestHost>;
}

function message(id: string, content: string, role: RuntimeMessage['role'] = 'user'): RuntimeMessage {
  return { id, content, role, createdAt: '2026-09-28T00:00:00.000Z' };
}

function placeCaret(input: HTMLElement, offset: number) {
  input.focus();
  const range = document.createRange();
  range.setStart(input.firstChild ?? input, offset);
  range.collapse(true);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
}

function paste(input: HTMLElement, text: string, structured = '') {
  fireEvent.paste(input, { clipboardData: { files: [], getData: (type: string) => type === CHAT_COMPOSER_CLIPBOARD_TYPE ? structured : text } });
}

function caretSuffix(input: HTMLElement) {
  const range = document.getSelection()!.getRangeAt(0).cloneRange();
  range.setEnd(input, input.childNodes.length);
  return range.toString();
}
