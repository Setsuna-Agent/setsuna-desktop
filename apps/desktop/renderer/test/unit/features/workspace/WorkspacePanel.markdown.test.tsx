// @vitest-environment happy-dom

import { Editor } from '@pierre/diffs/edit';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkspaceFileRead } from '@setsuna-desktop/contracts';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../../../src/app/providers/ToastProvider.js';
import { WorkspacePanel } from '../../../../src/features/workspace/WorkspacePanel.js';
import { useWorkspaceFileTree, type WorkspaceFileRevealRequest } from '../../../../src/features/workspace/hooks/useWorkspaceFileTree.js';
import { useWorkspaceFileLineWrap } from '../../../../src/features/workspace/hooks/useWorkspaceFileViewMode.js';
import { createFilePanel, type WorkspaceFileFocusRequest } from '../../../../src/features/workspace/model.js';
import { I18nProvider } from '../../../../src/shared/i18n/I18nProvider.js';
import { CONTENT_FIND_REQUEST } from '../../../../src/shared/find/contentFindTarget.js';

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const file: WorkspaceFileRead = { projectId: 'project', path: 'README.md', content: '# Original',
  size: 10, truncated: false, revision: 'r1', preview: { kind: 'text' } };
const noop = () => undefined;
const workspaceKey = JSON.stringify(['project', '/repo']);
const listFiles = async () => ({
  entries: [file.path, 'other.md'].map((path) => ({ kind: 'file' as const, name: path, path, parent: '' })),
  query: '', scanned: 2, truncated: false, workspaceRoot: '/repo',
});

function Document({ currentFile = file, initialContent = currentFile.content, focus = null, editing = false, revealRequest }: {
  currentFile?: WorkspaceFileRead; initialContent?: string; focus?: WorkspaceFileFocusRequest | null; editing?: boolean;
  revealRequest?: WorkspaceFileRevealRequest;
}) {
  const [content, setContent] = useState(initialContent);
  const tree = useWorkspaceFileTree({ workspaceKey, enabled: Boolean(revealRequest), searchEntries: listFiles, revealRequest });
  const fileLineWrap = useWorkspaceFileLineWrap(currentFile.projectId);
  return <I18nProvider initialLocale="zh-CN"><ToastProvider><WorkspacePanel
    fileLineWrap={fileLineWrap}
    activePanel={createFilePanel(currentFile.path)} activeProject={{ id: 'project', name: 'Repo', path: '/repo', createdAt: '', updatedAt: '' }}
    filePreview={currentFile} fileFocusRequest={focus} fileTree={tree} entryOperationPending={false} onSearchProjectEntries={vi.fn()} onSearchProjectText={noop}
    fileDraft={{ content, editing, canEdit: editing, dirty: content !== currentFile.content,
      error: null, errorMessage: null, preparing: false, saving: false, isSaving: () => false,
      save: async () => true, confirmDiscardChanges: async () => true, confirmDiscardAllChanges: async () => true, hasUnsavedChanges: false, hasDirtyEntry: () => false, discardEntry: () => undefined, getDraftContent: () => editing ? content : undefined, isFileDirty: () => false, updateContent: setContent, relocateEntry: noop }}
    latestReviewSummary={null} latestReviewFindings={[]} reviewError={null} reviewFocusRequest={null}
    reviewLoading={false} reviewState={null} selectedWorkspaceApp={null} workspaceApps={[]}
    onAddFileToConversation={noop} onCopyFilePath={noop} onCreateEntry={async () => null}
    onRenameEntry={async () => null} onMoveEntry={async () => null} onDeleteEntry={async () => false}
    onExternalOpenFile={noop} onOpenFileWithApp={noop} onOpenEntry={noop} onOpenProjectFile={noop}
    onOpenFilesPanel={noop} onOpenBrowser={noop} onOpenSideChat={noop} onOpenTerminalPanel={noop}
    onReviewRefresh={noop} onReviewBaseRefChange={noop} onReviewSourceChange={noop} onRevealFile={noop}
  /></ToastProvider></I18nProvider>;
}

it('opens Markdown in preview by default and switches to source for a line navigation', async () => {
  const view = render(<Document />);
  await screen.findByRole('heading', { name: 'Original' });
  fireEvent.click(screen.getByRole('button', { name: '查看源码' }));
  expect(screen.queryByRole('heading')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看预览' }));
  await screen.findByRole('heading', { name: 'Original' });
  view.rerender(<Document focus={{ path: file.path, line: 1, version: 1 }} />);
  expect(screen.queryByRole('heading')).toBeNull();
  view.rerender(<Document currentFile={{ ...file, path: 'other.MD' }} />);
  await screen.findByRole('heading', { name: 'Original' });
  view.rerender(<Document currentFile={{ ...file, path: 'main.ts' }} />);
  expect(screen.queryByRole('button', { name: /^(查看源码|查看预览)$/u })).toBeNull();
});

it('previews a previously revealed file when revisited, until another explicit reveal', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(314);
  const revealRequest = { workspaceKey, path: file.path, version: 1 };
  const view = render(<Document revealRequest={revealRequest} />);
  const revealedRow = () => screen.getByRole('button', { name: file.path, current: true });
  await waitFor(() => expect(document.activeElement).toBe(revealedRow()));

  view.rerender(<Document currentFile={{ ...file, path: 'other.md', content: '# Other' }} revealRequest={revealRequest} />);
  await screen.findByRole('heading', { name: 'Other' });
  view.rerender(<Document revealRequest={revealRequest} />);
  await screen.findByRole('heading', { name: 'Original' });

  view.rerender(<Document revealRequest={{ ...revealRequest, version: 2 }} />);
  await waitFor(() => expect(document.activeElement).toBe(revealedRow()));
});

it.each(['split', 'compact'])('keeps unsaved input, selection and undo history while switching views in the %s file panel', async (layout) => {
  if (layout === 'compact') vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(314);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    measureText: (text: string) => ({ width: text.length * 8 }),
  } as CanvasRenderingContext2D);
  let editor!: Editor<undefined>;
  let fileInstance!: Parameters<Editor<undefined>['edit']>[0];
  const edit = Editor.prototype.edit;
  vi.spyOn(Editor.prototype, 'edit').mockImplementation(function (this: Editor<undefined>, instance) {
    editor = this;
    fileInstance = instance;
    return edit.call(this, instance);
  });
  const view = render(<Document editing />);
  const user = userEvent.setup();
  const toggleWrap = async (expandedLabel: RegExp) => {
    if (layout === 'compact') {
      await user.click(screen.getByRole('button', { name: '文件操作' }));
      await user.click(screen.getByRole('menuitemcheckbox', { name: '自动换行' }));
    } else {
      await user.click(screen.getByRole('button', { name: expandedLabel }));
    }
  };
  await screen.findByRole('heading', { name: 'Original' });
  const getInput = () => view.container.querySelector('diffs-container')?.shadowRoot?.querySelector<HTMLElement>('[role="textbox"]');
  await waitFor(() => expect(getInput()).toBeTruthy());
  const input = getInput()!;
  await act(async () => { await new Promise(requestAnimationFrame); });
  expect((input.getRootNode() as ShadowRoot).activeElement).not.toBe(input);
  fireEvent.click(screen.getByRole('button', { name: '查看源码' }));
  act(() => editor.focus({ lineNumber: 1 }));
  await act(async () => {
    fireEvent(input, new InputEvent('beforeinput', { bubbles: true, composed: true, cancelable: true,
      inputType: 'insertText', data: 'Draft ' }));
  });
  const changed = editor.getText();
  const selection = editor.getState().selections;
  if (layout === 'compact') {
    await user.click(screen.getByRole('button', { name: '展开文件目录' }));
    await user.click(screen.getByRole('button', { name: '收起文件目录' }));
  }
  await toggleWrap(/自动换行已开启/u);
  await waitFor(() => expect(fileInstance.options.overflow).toBe('scroll'));
  fireEvent.click(screen.getByRole('button', { name: '查看预览' }));
  const article = await screen.findByRole('article');
  expect(article.textContent).toContain('Draft');
  expect(changed).not.toBe(file.content);
  expect(getInput()).toBe(input);
  fireEvent.click(screen.getByRole('button', { name: '查看源码' }));
  await toggleWrap(/自动换行已关闭/u);
  await waitFor(() => expect(fileInstance.options.overflow).toBe('wrap'));
  expect(getInput()).toBe(input);
  expect(editor.getText()).toBe(changed);
  expect(editor.getState().selections).toEqual(selection);
  expect(editor.canUndo).toBe(true);
  await act(async () => { editor.undo(); });
  expect(editor.getText()).toBe(file.content);
  // An empty unsaved draft must not fall back to the saved Markdown text.
  view.rerender(<Document editing initialContent="" key="empty" />);
  expect((await screen.findByRole('article')).textContent).toBe('');
});

it('searches the open file and releases its search state when switching to another document', async () => {
  const highlights = new Map<string, Set<Range>>();
  vi.stubGlobal('Highlight', class extends Set<Range> {
    priority = 0;
    constructor(...ranges: Range[]) { super(ranges); }
  });
  vi.stubGlobal('CSS', { highlights });
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 10, 50, 20));
  const firstFile = { ...file, path: 'first.ts', content: 'needle\nother needle' };
  const view = render(<Document currentFile={firstFile} />);
  const openFind = () => act(() => {
    view.container.querySelector('[data-content-find-scope]')!.dispatchEvent(new Event(CONTENT_FIND_REQUEST));
  });
  openFind();
  fireEvent.change(screen.getByRole('textbox', { name: '搜索当前面板内容' }), { target: { value: 'needle' } });
  await waitFor(() => expect(highlights.get('content-find-match')?.size).toBe(2));
  view.rerender(<Document currentFile={{ ...file, path: 'second.ts', content: 'other content' }} />);
  expect(screen.queryByRole('search')).toBeNull();
  expect(highlights.size).toBe(0);
  openFind();
  fireEvent.change(screen.getByRole('textbox', { name: '搜索当前面板内容' }), { target: { value: 'needle' } });
  await waitFor(() => expect(highlights.get('content-find-match')?.size).toBe(0));
});
