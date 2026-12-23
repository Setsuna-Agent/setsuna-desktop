// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { resolveWorkspaceFileReference } from '@setsuna-desktop/contracts';
import type { ArtifactRendererHost, RuntimeArtifact } from '../../src/contracts/index.js';
import { ArtifactToolResultView } from '../../src/renderer/ArtifactToolResultView.js';
import { ArtifactNavigationProvider } from '../../src/renderer/context.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const artifact: RuntimeArtifact = {
  id: 'artifact', kind: 'file', name: 'report.md', path: 'docs/report.md',
  projectId: 'project', workspaceRoot: '/repo', mimeType: 'text/markdown', size: 128,
};
const hostDefaults: ArtifactRendererHost = {
  platform: 'darwin',
  startFileDrag: null,
  createWorkspaceFilePreview: null,
  openWorkspaceFile: null,
  revealWorkspaceFile: null,
};

it.each([
  ['docs/report.md', 'text/markdown'],
  ['docs/REPORT.MD', 'application/octet-stream'],
  ['docs/report', 'text/markdown; charset=utf-8'],
])('reveals Markdown %s in Files without creating a browser preview, and keeps system opening', async (path, mimeType) => {
  const user = userEvent.setup();
  const onShowInFiles = vi.fn().mockResolvedValue(undefined);
  const onOpenBrowser = vi.fn();
  const host = { ...hostDefaults, createWorkspaceFilePreview: vi.fn(), openWorkspaceFile: vi.fn().mockResolvedValue({ ok: true }) };
  render(<ArtifactNavigationProvider projectId="project" onOpenBrowser={onOpenBrowser} onShowInFiles={onShowInFiles}>
    <ArtifactToolResultView host={host} payload={{ ...artifact, path, mimeType }} threadId="thread" translate={(key) => key} />
  </ArtifactNavigationProvider>);
  await user.click(screen.getByRole('button', { name: 'feature.artifact.openMode' }));
  expect(screen.queryByRole('menuitem', { name: 'feature.artifact.openInBrowser' })).toBeNull();
  await user.click(await screen.findByRole('menuitem', { name: 'feature.artifact.showInFiles' }));
  await waitFor(() => expect(onShowInFiles).toHaveBeenCalledExactlyOnceWith(`/repo/${path}`));
  expect(host.createWorkspaceFilePreview).not.toHaveBeenCalled();
  expect(onOpenBrowser).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'feature.artifact.openMode' }));
  await user.click(await screen.findByRole('menuitem', { name: 'feature.artifact.openDefault' }));
  await waitFor(() => expect(host.openWorkspaceFile).toHaveBeenCalledExactlyOnceWith('/repo', path));
});

it('keeps browser previews for PDF and does not reveal an artifact in an unrelated project', async () => {
  const user = userEvent.setup();
  const onShowInFiles = vi.fn();
  const onOpenBrowser = vi.fn();
  const host = { ...hostDefaults, createWorkspaceFilePreview: vi.fn().mockResolvedValue({ ok: true, url: 'https://example.test/report.pdf' }), openWorkspaceFile: vi.fn() };
  render(<ArtifactNavigationProvider projectId="another-project" onOpenBrowser={onOpenBrowser} onShowInFiles={onShowInFiles}>
    <ArtifactToolResultView host={host} payload={{ ...artifact, path: 'report.pdf', mimeType: 'application/pdf' }} threadId="thread" translate={(key) => key} />
  </ArtifactNavigationProvider>);
  await user.click(screen.getByRole('button', { name: 'feature.artifact.openMode' }));
  expect(screen.queryByRole('menuitem', { name: 'feature.artifact.showInFiles' })).toBeNull();
  await user.click(await screen.findByRole('menuitem', { name: 'feature.artifact.openInBrowser' }));
  await waitFor(() => expect(onOpenBrowser).toHaveBeenCalledExactlyOnceWith('https://example.test/report.pdf'));
  expect(onShowInFiles).not.toHaveBeenCalled();
});

it('reveals an artifact in the system file manager using its own workspace even when another project is active', async () => {
  const user = userEvent.setup();
  const onShowInFiles = vi.fn();
  const onOpenBrowser = vi.fn();
  const host = {
    ...hostDefaults,
    revealWorkspaceFile: vi.fn().mockResolvedValue({ ok: true }),
    createWorkspaceFilePreview: vi.fn(),
    openWorkspaceFile: vi.fn(),
  };
  const csv = { ...artifact, name: 'sample-data.csv', path: 'data/sample-data.csv', mimeType: 'text/csv' };
  render(<ArtifactNavigationProvider projectId="another-project" onOpenBrowser={onOpenBrowser} onShowInFiles={onShowInFiles}>
    <ArtifactToolResultView host={host} payload={csv} threadId="thread" translate={(key) => key} />
  </ArtifactNavigationProvider>);
  await user.click(screen.getByRole('button', { name: 'feature.artifact.openMode' }));
  await user.click(await screen.findByRole('menuitem', { name: 'feature.artifact.openInFinder' }));
  await waitFor(() => expect(host.revealWorkspaceFile).toHaveBeenCalledExactlyOnceWith('/repo', 'data/sample-data.csv'));
  expect(onShowInFiles).not.toHaveBeenCalled();
  expect(onOpenBrowser).not.toHaveBeenCalled();
  expect(host.createWorkspaceFilePreview).not.toHaveBeenCalled();
  expect(host.openWorkspaceFile).not.toHaveBeenCalled();
});

it('blocks other open actions while revealing and reports native failures before allowing another action', async () => {
  const user = userEvent.setup();
  let finishReveal!: (result: { ok: false; error: string }) => void;
  const host = {
    ...hostDefaults,
    revealWorkspaceFile: vi.fn(() => new Promise<{ ok: false; error: string }>((resolve) => { finishReveal = resolve; })),
    openWorkspaceFile: vi.fn().mockResolvedValue({ ok: true }),
  };
  render(<ArtifactToolResultView host={host} payload={artifact} threadId="thread" translate={(key, values) => String(values?.error ?? key)} />);
  await user.click(screen.getByRole('button', { name: 'feature.artifact.openMode' }));
  await user.click(await screen.findByRole('menuitem', { name: 'feature.artifact.openInFinder' }));
  await user.dblClick(screen.getByText(artifact.name));
  expect(host.revealWorkspaceFile).toHaveBeenCalledExactlyOnceWith('/repo', 'docs/report.md');
  expect(host.openWorkspaceFile).not.toHaveBeenCalled();
  finishReveal({ ok: false, error: 'File no longer exists.' });
  expect((await screen.findByRole('alert')).textContent).toContain('File no longer exists.');
  await user.dblClick(screen.getByText(artifact.name));
  await waitFor(() => expect(host.openWorkspaceFile).toHaveBeenCalledExactlyOnceWith('/repo', 'docs/report.md'));
});

it('keeps the publishing root and honors double-clicks before and during file preview', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const roots = [{ id: 'new', path: '/other' }, { id: 'original', path: '/repo' }];
  const project = { id: 'project', name: 'Project', path: '/other', roots, createdAt: '', updatedAt: '' };
  const onShowInFiles = vi.fn();
  const host = { ...hostDefaults, createWorkspaceFilePreview: vi.fn(), openWorkspaceFile: vi.fn().mockResolvedValue({ ok: true }) };
  render(<ArtifactNavigationProvider projectId="project" onOpenBrowser={vi.fn()} onShowInFiles={onShowInFiles}>
    <ArtifactToolResultView host={host} payload={artifact} threadId="thread" translate={(key) => key} />
  </ArtifactNavigationProvider>);
  const name = screen.getByText(artifact.name);
  fireEvent.click(name, { detail: 1 });
  await act(async () => { await vi.runOnlyPendingTimersAsync(); });
  expect(resolveWorkspaceFileReference(project, onShowInFiles.mock.calls[0]![0]))
    .toMatchObject({ root: { id: 'original' }, path: artifact.path });
  expect(host.openWorkspaceFile).not.toHaveBeenCalled();

  fireEvent.click(name, { detail: 1 });
  fireEvent.click(name, { detail: 2 });
  fireEvent.dblClick(name, { detail: 2 });
  await act(async () => { await vi.runOnlyPendingTimersAsync(); });
  expect(onShowInFiles).toHaveBeenCalledTimes(1);
  expect(host.openWorkspaceFile).toHaveBeenCalledExactlyOnceWith('/repo', 'docs/report.md');
  expect(host.createWorkspaceFilePreview).not.toHaveBeenCalled();

  // The system may recognize a double-click after Files has started reading the file.
  const preview = Promise.withResolvers<void>();
  onShowInFiles.mockReturnValueOnce(preview.promise);
  fireEvent.click(name, { detail: 1 });
  await act(async () => { await vi.runOnlyPendingTimersAsync(); });
  expect(onShowInFiles).toHaveBeenCalledTimes(2);
  fireEvent.click(name, { detail: 2 });
  fireEvent.dblClick(name, { detail: 2 });
  await act(async () => { preview.resolve(); await preview.promise; });
  expect(host.openWorkspaceFile).toHaveBeenCalledTimes(2);
});

it('cancels a pending card click on project change and cannot open it in the new project', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const onShowInFiles = vi.fn();
  const host = { ...hostDefaults, openWorkspaceFile: vi.fn() };
  const card = (projectId: string) => (
    <ArtifactNavigationProvider projectId={projectId} onOpenBrowser={vi.fn()} onShowInFiles={onShowInFiles}>
      <ArtifactToolResultView host={host} payload={artifact} threadId="thread" translate={(key) => key} />
    </ArtifactNavigationProvider>
  );
  const view = render(card('project'));
  fireEvent.click(screen.getByText(artifact.name), { detail: 1 });
  view.rerender(card('another-project'));
  fireEvent.click(screen.getByText(artifact.name), { detail: 1 });
  await act(async () => { await vi.runOnlyPendingTimersAsync(); });
  expect(onShowInFiles).not.toHaveBeenCalled();
  expect(host.openWorkspaceFile).not.toHaveBeenCalled();
});

it('does not open the default app when the open-mode button is double-clicked', async () => {
  const user = userEvent.setup();
  const host = { ...hostDefaults, openWorkspaceFile: vi.fn() };
  render(<ArtifactToolResultView host={host} payload={artifact} threadId="thread" translate={(key) => key} />);
  await user.dblClick(screen.getByRole('button', { name: 'feature.artifact.openMode' }));
  expect(host.openWorkspaceFile).not.toHaveBeenCalled();
});

it('ignores repeated double-clicks while opening and reports native open failures', async () => {
  const user = userEvent.setup();
  let finishOpen!: (result: { ok: false; error: string }) => void;
  const openWorkspaceFile = vi.fn(() => new Promise<{ ok: false; error: string }>((resolve) => { finishOpen = resolve; }));
  render(<ArtifactToolResultView host={{ ...hostDefaults, openWorkspaceFile }}
    payload={artifact} threadId="thread" translate={(key, values) => String(values?.error ?? key)} />);
  await user.dblClick(screen.getByText(artifact.name));
  await user.dblClick(screen.getByText(artifact.name));
  expect(openWorkspaceFile).toHaveBeenCalledExactlyOnceWith('/repo', 'docs/report.md');
  finishOpen({ ok: false, error: 'File no longer exists.' });
  expect((await screen.findByRole('alert')).textContent).toContain('File no longer exists.');
});

it('reports unavailable native opening on double-click', async () => {
  const user = userEvent.setup();
  render(<ArtifactToolResultView host={hostDefaults}
    payload={artifact} threadId="thread" translate={(key, values) => String(values?.error ?? key)} />);
  await user.dblClick(screen.getByText(artifact.name));
  expect((await screen.findByRole('alert')).textContent).toContain('feature.artifact.localUnsupported');
});

it('exports the artifact file through the native bridge and reports a missing file', async () => {
  const host = {
    ...hostDefaults,
    startFileDrag: vi.fn().mockResolvedValue({ ok: false, error: 'File no longer exists.' }),
  };
  render(<ArtifactToolResultView host={host} payload={artifact} threadId="thread" translate={(key, values) => String(values?.error ?? key)} />);
  expect(fireEvent.dragStart(screen.getByText(artifact.name))).toBe(false);
  expect(host.startFileDrag).toHaveBeenCalledExactlyOnceWith({
    kind: 'workspace-file', workspaceRoot: '/repo', filePath: 'docs/report.md',
  });
  expect((await screen.findByRole('alert')).textContent).toContain('File no longer exists.');
});
