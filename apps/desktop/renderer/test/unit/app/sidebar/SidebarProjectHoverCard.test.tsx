// @vitest-environment happy-dom

import type { WorkspaceProject } from '@setsuna-desktop/contracts';
import { Button } from '@setsuna-desktop/renderer-ui';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SidebarProjectHoverCard } from '../../../../src/app/sidebar/SidebarProjectHoverCard.js';
import { SidebarHoverCardGroup } from '../../../../src/app/sidebar/SidebarHoverCard.js';

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('hands the edit action to the newly hovered project and keeps it reachable across the gap', async () => {
  const project: WorkspaceProject = {
    id: 'project-1', name: 'viper', path: '/workspace/viper',
    createdAt: '', updatedAt: '',
  };
  const onEditProject = vi.fn();
  const onSelectProject = vi.fn();
  const previous = { ...project, id: 'project-2', name: 'archive' };
  const content = (disabled = false) => (
    <SidebarHoverCardGroup>
      {[previous, project].map((item) => (
        <SidebarProjectHoverCard key={item.id} disabled={disabled} project={item} threadCount={3} onEditProject={onEditProject}>
          <div><Button onClick={onSelectProject}>{item.name}</Button></div>
        </SidebarProjectHoverCard>
      ))}
    </SidebarHoverCardGroup>
  );
  const view = render(content());
  const previousTrigger = screen.getByRole('button', { name: previous.name }).parentElement!;
  const trigger = screen.getByRole('button', { name: project.name }).parentElement!;
  const preview = () => document.querySelector<HTMLElement>('.desktop-agent-project-preview');
  // Supply the visible anchor geometry that happy-dom cannot lay out itself.
  vi.spyOn(previousTrigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(8, 24, 220, 32));
  vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(8, 60, 220, 32));
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1024);
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(768);

  fireEvent.pointerEnter(previousTrigger, { pointerType: 'mouse' });
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  expect(within(preview()!).getByRole('button', { name: '编辑项目' })).toBeTruthy();
  fireEvent.pointerLeave(previousTrigger, { pointerType: 'mouse' });
  fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
  expect(preview()).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  expect(preview()).not.toBeNull();
  const card = preview()!;

  // Crossing from the sidebar into the card must keep its edit action available.
  fireEvent.pointerLeave(trigger, { pointerType: 'mouse' });
  fireEvent.pointerEnter(card, { pointerType: 'mouse' });
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(preview()).toBe(card);
  fireEvent.click(within(card).getByRole('button', { name: '编辑项目' }));
  expect(onEditProject).toHaveBeenCalledExactlyOnceWith(project);
  expect(onSelectProject).not.toHaveBeenCalled();
  expect(preview()).toBeNull();

  view.rerender(content(true));
  fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  expect(preview()).toBeNull();
});
