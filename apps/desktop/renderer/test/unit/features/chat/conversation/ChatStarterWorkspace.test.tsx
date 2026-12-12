// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatStarterWorkspace } from '../../../../../src/features/chat/conversation/ChatStarterWorkspace.js';
import { I18nProvider } from '../../../../../src/shared/i18n/I18nProvider.js';

afterEach(cleanup);

it('selects the intended worktree when two directories point to the same detached commit', async () => {
  const project = { id: 'project', name: 'App', path: '/repo/app', createdAt: '', updatedAt: '' };
  const worktrees = ['review-one', 'review-two'].map((name) => ({
    id: name, gitRoot: `/trees/${name}/repo`, path: `/trees/${name}/repo/app`, head: 'a'.repeat(40), canRemove: true,
  }));
  const onChange = vi.fn();
  render(<I18nProvider initialLocale="zh-CN">
    <ChatStarterWorkspace activeProject={project} projects={[project]} onSelectProject={vi.fn()} onCreateProject={vi.fn()}
      locationSelection={{ value: worktrees[0], worktrees, canCreateWorktree: true, disabled: false, onOpen: vi.fn(), onChange }} />
  </I18nProvider>);

  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: '工作位置' }));
  await user.click(await screen.findByRole('menuitem', { name: /review-two/u }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith(worktrees[1]);
});

it('finds a project by folder, selects it, and provides global-chat and project-creation actions', async () => {
  const projects = [
    { id: 'one', name: 'First', path: '/work/frontend', createdAt: '', updatedAt: '' },
    { id: 'two', name: 'Second', path: '/work/backend', createdAt: '', updatedAt: '' },
  ];
  const select = vi.fn().mockResolvedValue(undefined);
  const create = vi.fn();
  render(<I18nProvider initialLocale="zh-CN">
    <ChatStarterWorkspace activeProject={projects[0]} projects={projects} onSelectProject={select} onCreateProject={create} />
  </I18nProvider>);

  fireEvent.click(screen.getByRole('button', { name: '切换项目' }));
  fireEvent.change(await screen.findByRole('textbox', { name: '搜索项目' }), { target: { value: 'BACKEND' } });
  expect(screen.queryByRole('button', { name: 'First' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Second' }));
  await waitFor(() => expect(screen.queryByRole('textbox', { name: '搜索项目' })).toBeNull());
  expect(select).toHaveBeenCalledExactlyOnceWith('two');

  fireEvent.click(screen.getByRole('button', { name: '切换项目' }));
  fireEvent.click(await screen.findByRole('button', { name: '不在项目中工作' }));
  await waitFor(() => expect(screen.queryByRole('textbox', { name: '搜索项目' })).toBeNull());
  expect(select).toHaveBeenLastCalledWith(null);

  fireEvent.click(screen.getByRole('button', { name: '切换项目' }));
  fireEvent.click(await screen.findByRole('button', { name: '新建项目' }));
  expect(create).toHaveBeenCalledOnce();
});
