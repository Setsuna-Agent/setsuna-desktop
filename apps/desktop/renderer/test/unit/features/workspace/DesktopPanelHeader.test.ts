// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DesktopPanelHeader,
  panelCrossSlotDropTargetAtPoint,
} from '../../../../src/features/workspace/DesktopPanelHeader.js';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('DesktopPanelHeader tab context menu', () => {
  it('dismisses on a blank header click and moves only the next right-clicked tab', async () => {
    const user = userEvent.setup();
    const onMovePanel = vi.fn();
    const onClosePanels = vi.fn();
    const onSelectPanel = vi.fn();
    const { container } = render(createElement(DesktopPanelHeader, {
      activePanel: 'browser', activePanelId: 'docs', placement: 'side',
      panels: [{ id: 'docs', type: 'browser', title: 'Docs' }, { id: 'build', type: 'terminal', title: 'Build' }],
      onClose: vi.fn(), onClosePanels, onMovePanel, onSelectPanel,
    }));
    await user.pointer({ target: screen.getByTitle('Docs'), keys: '[MouseRight]' });
    await screen.findByRole('menu');
    await user.click(container.querySelector<HTMLElement>('[data-desktop-panel-placement="side"]')!);
    expect(screen.queryByRole('menu')).toBeNull();

    await user.pointer({ target: screen.getByTitle('Build'), keys: '[MouseRight]' });
    await user.click(await screen.findByRole('menuitem', { name: '移到底栏' }));
    expect(onMovePanel).toHaveBeenCalledExactlyOnceWith('build', 'bottom', null, 'after');
    expect(onClosePanels).not.toHaveBeenCalled();
    expect(onSelectPanel).not.toHaveBeenCalled();
  });

  it.each([
    ['关闭', ['file:b.ts']],
    ['关闭其他标签页', ['file:a.ts', 'file:c.ts']],
    ['关闭右侧标签页', ['file:c.ts']],
    ['关闭所有标签页', ['file:a.ts', 'file:b.ts', 'file:c.ts']],
  ])('targets the right-clicked tab when choosing %s', async (label, expected) => {
    const user = userEvent.setup();
    const onClosePanels = vi.fn();
    const onSelectPanel = vi.fn();
    const view = render(createElement(DesktopPanelHeader, {
      activePanel: 'file', activePanelId: 'file:c.ts', placement: 'side',
      panels: ['a.ts', 'b.ts', 'c.ts'].map((filePath) => ({ id: `file:${filePath}`, type: 'file' as const, filePath })),
      onClose: vi.fn(), onClosePanel: vi.fn(), onClosePanels, onSelectPanel,
    }));
    fireEvent.contextMenu(view.getByRole('button', { name: 'b.ts' }));
    await user.click(await screen.findByRole('menuitem', { name: label }));
    expect(onClosePanels).toHaveBeenCalledExactlyOnceWith(expected);
    expect(onSelectPanel).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });
});

describe('DesktopPanelHeader tab dragging', () => {

  it('moves the blank slot once per frame and deduplicates a stable target', () => {
    const animationFrames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      animationFrames.push(callback);
      return animationFrames.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const onReorderPanels = vi.fn();
    const { container } = render(createElement(DesktopPanelHeader, {
      activePanel: 'terminal',
      activePanelId: 'terminal-1',
      onClose: () => undefined,
      onClosePanel: () => undefined,
      onMovePanel: () => undefined,
      onReorderPanels,
      panels: [
        { id: 'terminal-1', type: 'terminal' },
        { id: 'files', type: 'files' },
      ],
      placement: 'bottom',
    }));
    const header = container.querySelector<HTMLElement>('[data-desktop-panel-placement="bottom"]');
    const terminalTab = container.querySelector<HTMLElement>('[data-desktop-panel-tab-id="terminal-1"]');
    const filesTab = container.querySelector<HTMLElement>('[data-desktop-panel-tab-id="files"]');
    expect(header && terminalTab && filesTab).toBeTruthy();
    if (!header || !terminalTab || !filesTab) return;

    header.getBoundingClientRect = () => domRect(0, 0, 300, 42);
    terminalTab.getBoundingClientRect = () => domRect(8, 7, 100, 28);
    filesTab.getBoundingClientRect = () => domRect(114, 7, 100, 28);
    header.setPointerCapture = vi.fn();
    header.hasPointerCapture = vi.fn(() => true);
    header.releasePointerCapture = vi.fn();

    fireEvent.pointerDown(terminalTab, { button: 0, clientX: 24, clientY: 18, pointerId: 1 });
    expect(header.setPointerCapture).toHaveBeenCalledWith(1);
    fireEvent.pointerMove(header, { clientX: 180, clientY: 18, pointerId: 1 });

    expect(onReorderPanels).not.toHaveBeenCalled();
    animationFrames.shift()?.(0);
    expect(onReorderPanels).toHaveBeenCalledWith('terminal-1', 'files', 'after');

    fireEvent.pointerMove(header, { clientX: 182, clientY: 18, pointerId: 1 });
    animationFrames.shift()?.(16);
    expect(onReorderPanels).toHaveBeenCalledTimes(1);

    fireEvent.pointerUp(header, { clientX: 180, clientY: 18, pointerId: 1 });
    expect(onReorderPanels).toHaveBeenCalledTimes(1);
  });

  it('moves the blank slot into the other header before committing the cross-slot drop', () => {
    const animationFrames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      animationFrames.push(callback);
      return animationFrames.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const onMovePanel = vi.fn();
    const { container } = render(createElement(DesktopPanelHeader, {
      activePanel: 'review',
      activePanelId: 'review',
      onClose: () => undefined,
      onClosePanel: () => undefined,
      onMovePanel,
      panels: [{ id: 'review', type: 'review' }],
      placement: 'bottom',
    }));
    const sourceHeader = container.querySelector<HTMLElement>('[data-desktop-panel-placement="bottom"]');
    const sourceTab = container.querySelector<HTMLElement>('[data-desktop-panel-tab-id="review"]');
    expect(sourceHeader && sourceTab).toBeTruthy();
    if (!sourceHeader || !sourceTab) return;

    sourceHeader.getBoundingClientRect = () => domRect(0, 100, 300, 42);
    sourceHeader.setPointerCapture = vi.fn();
    sourceHeader.hasPointerCapture = vi.fn(() => true);
    sourceHeader.releasePointerCapture = vi.fn();
    sourceTab.getBoundingClientRect = () => domRect(8, 107, 100, 28);

    const targetHeader = document.createElement('div');
    targetHeader.dataset.desktopPanelPlacement = 'side';
    targetHeader.getBoundingClientRect = () => domRect(400, 0, 300, 42);
    const targetTabs = document.createElement('span');
    targetTabs.className = 'chat-file-review-panel__tabs';
    const targetTab = document.createElement('span');
    targetTab.dataset.desktopPanelTabId = 'terminal-1';
    targetTab.getBoundingClientRect = () => domRect(410, 7, 100, 28);
    targetTabs.append(targetTab);
    targetHeader.append(targetTabs);
    document.body.append(targetHeader);

    fireEvent.pointerDown(sourceTab, { button: 0, clientX: 24, clientY: 118, pointerId: 1 });
    fireEvent.pointerMove(sourceHeader, { clientX: 430, clientY: 18, pointerId: 1 });
    animationFrames.shift()?.(0);

    const placeholder = targetTabs.querySelector('.desktop-panel-tab-drop-placeholder');
    expect(placeholder?.nextSibling).toBe(targetTab);
    expect(onMovePanel).not.toHaveBeenCalled();

    fireEvent.pointerUp(sourceHeader, { clientX: 430, clientY: 18, pointerId: 1 });
    expect(onMovePanel).toHaveBeenCalledWith('review', 'side', 'terminal-1', 'before');
    expect(targetTabs.querySelector('.desktop-panel-tab-drop-placeholder')).toBeNull();
  });

  it('does not start a cross-slot drag for the side overview launcher', () => {
    const onMovePanel = vi.fn();
    const { container } = render(createElement(DesktopPanelHeader, {
      activePanel: 'overview',
      activePanelId: 'workspace-overview',
      onClose: () => undefined,
      onMovePanel,
      panels: [{ id: 'workspace-overview', type: 'overview' }],
      placement: 'side',
    }));
    const header = container.querySelector<HTMLElement>('[data-desktop-panel-placement="side"]');
    const overviewTab = container.querySelector<HTMLElement>('[data-desktop-panel-tab-id="workspace-overview"]');
    expect(header && overviewTab).toBeTruthy();
    if (!header || !overviewTab) return;

    header.setPointerCapture = vi.fn();
    fireEvent.pointerDown(overviewTab, { button: 0, clientX: 24, clientY: 18, pointerId: 1 });

    expect(header.setPointerCapture).not.toHaveBeenCalled();
    expect(onMovePanel).not.toHaveBeenCalled();
  });
});

describe('DesktopPanelHeader cross-slot drop targeting', () => {
  it('targets an empty side overview toolbar', () => {
    const sideToolbar = document.createElement('div');
    sideToolbar.dataset.desktopPanelPlacement = 'side';
    sideToolbar.getBoundingClientRect = () => domRect(500, 0, 300, 42);
    const emptyTabs = document.createElement('span');
    emptyTabs.className = 'chat-file-review-panel__tabs';
    sideToolbar.append(emptyTabs);
    document.body.append(sideToolbar);

    expect(panelCrossSlotDropTargetAtPoint(620, 20, 'bottom')).toEqual({
      panelId: null,
      placement: 'side',
      position: 'after',
    });
  });

  it('targets the nearest tab in the other panel slot', () => {
    const sideHeader = document.createElement('div');
    sideHeader.dataset.desktopPanelPlacement = 'side';
    sideHeader.getBoundingClientRect = () => domRect(500, 0, 300, 42);
    const reviewTab = document.createElement('span');
    reviewTab.dataset.desktopPanelTabId = 'review';
    reviewTab.getBoundingClientRect = () => domRect(510, 7, 90, 28);
    const terminalTab = document.createElement('span');
    terminalTab.dataset.desktopPanelTabId = 'terminal-1';
    terminalTab.getBoundingClientRect = () => domRect(606, 7, 110, 28);
    sideHeader.append(reviewTab, terminalTab);
    document.body.append(sideHeader);

    expect(panelCrossSlotDropTargetAtPoint(620, 20, 'bottom')).toEqual({
      panelId: 'terminal-1',
      placement: 'side',
      position: 'before',
    });
  });

  it('does not select the source slot as a cross-slot target', () => {
    const bottomHeader = document.createElement('div');
    bottomHeader.dataset.desktopPanelPlacement = 'bottom';
    bottomHeader.getBoundingClientRect = () => domRect(0, 500, 800, 42);
    document.body.append(bottomHeader);

    expect(panelCrossSlotDropTargetAtPoint(200, 520, 'bottom')).toBeNull();
  });
});

function domRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    bottom: top + height,
    height,
    left,
    right: left + width,
    top,
    width,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}
