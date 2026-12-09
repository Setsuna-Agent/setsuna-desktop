// @vitest-environment happy-dom

import { Popover } from '@setsuna-desktop/renderer-ui';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSidebarHoverPreview } from '../../../../src/app/controller/useSidebarHoverPreview.js';
import { ShellFrame } from '../../../../src/app/layout/ShellFrame.js';
import { SidebarNavigationFooter } from '../../../../src/app/sidebar/SidebarNavigationFooter.js';
import { chatComposerTargetIdentity } from '../../../../src/features/chat/session/chatComposerIdentity.js';
import { AppSidebar, AppSidebarPortal } from '../../../../src/shared/ui/AppSidebar.js';

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function Workbench() {
  const [collapsed, setCollapsed] = useState(true);
  const [draftProject, setDraftProject] = useState('A');
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const preview = useSidebarHoverPreview(collapsed, 'chat', chatComposerTargetIdentity(null, draftProject));
  const showFooter = !collapsed || Boolean(preview.phase);
  return <ShellFrame sidebarPreview={preview} sidebarCollapsed={collapsed} sidebarLocation="chat"
    onToggleSidebar={() => setCollapsed(!collapsed)} sidebarNavigationRef={showFooter ? setFooter : undefined}
    navigation={footer && <AppSidebarPortal container={footer}><SidebarNavigationFooter items={[]} menu={
      <Popover content={<button>切换主题</button>}>
        <button>更多操作</button>
      </Popover>
    } /></AppSidebarPortal>}>
    <AppSidebar aria-hidden={(collapsed && preview.phase !== 'open') || undefined}>
      <button onClick={() => setDraftProject('B')}>项目 B 草稿</button>
    </AppSidebar>
    <main>{draftProject}</main>
  </ShellFrame>;
}

const mouse = { pointerType: 'mouse' };
const settle = () => act(() => { vi.runOnlyPendingTimers(); });
const toggle = () => screen.getByRole('button', { name: '展开侧栏' });

it('keeps the preview interactive across the footer portal and dismisses it after switching between unsent project drafts', () => {
  render(<Workbench />);
  fireEvent.pointerEnter(toggle(), mouse);
  settle();
  fireEvent.pointerLeave(toggle(), mouse);
  const row = screen.getByRole('button', { name: '项目 B 草稿' });
  fireEvent.pointerEnter(row, mouse);
  settle();
  fireEvent.pointerLeave(row, mouse);
  const more = screen.getByRole('button', { name: '更多操作' });
  fireEvent.pointerEnter(more, mouse);
  fireEvent.click(more);
  const action = screen.getByRole('button', { name: '切换主题' });
  fireEvent.pointerLeave(more, mouse);
  fireEvent.pointerEnter(action, mouse);
  fireEvent.pointerDown(action, mouse);
  settle();
  expect(toggle().getAttribute('aria-expanded')).toBe('true');
  fireEvent.keyDown(action, { key: 'Escape' });
  expect(screen.queryByRole('button', { name: '切换主题' })).toBeNull();
  fireEvent.pointerEnter(row, mouse);
  fireEvent.pointerDown(row, mouse);
  fireEvent.click(row);
  expect(screen.getByRole('main').textContent).toBe('B');
  settle();
  expect(toggle().getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('button', { name: '更多操作' })).toBeNull();
});

it('cancels a passing hover and keeps an explicit expansion when the pointer leaves', () => {
  render(<Workbench />);
  fireEvent.pointerEnter(toggle(), mouse);
  fireEvent.pointerLeave(toggle(), mouse);
  settle();
  expect(toggle().getAttribute('aria-expanded')).toBe('false');

  fireEvent.pointerEnter(toggle(), mouse);
  settle();
  expect(toggle().getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(toggle());
  const collapse = screen.getByRole('button', { name: '收起侧栏' });
  fireEvent.pointerLeave(collapse, mouse);
  settle();
  expect(screen.getByRole('button', { name: '项目 B 草稿' })).toBeTruthy();
  fireEvent.click(collapse);
  expect(toggle().getAttribute('aria-expanded')).toBe('false');
});
