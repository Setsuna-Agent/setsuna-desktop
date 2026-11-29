import { chatDesignTitle, designFileKey, type DesignConversationOwner } from '@setsuna-desktop/feature-design/contracts';
import type { WorkspaceEntry } from '@setsuna-desktop/contracts';
import { pullRequestPanelId, type PullRequestReference } from '@setsuna-desktop/feature-pull-requests/contracts';
import {
  DEFAULT_BROWSER_URL,
  type BrowserChildThreadKind,
  type BrowserPanelState,
} from '@setsuna-desktop/feature-browser/contracts';
import type {
  DesktopDiffFile,
  DesktopDiffLine,
  DesktopDiffSummary,
  DesktopReviewFocusRequest,
  DesktopReviewOpenHandler,
  DesktopReviewState,
} from '@setsuna-desktop/feature-review/contracts';
import type {
  DesktopTerminalEvent,
  DesktopTerminalSession,
} from '@setsuna-desktop/feature-terminal/contracts';
import type { DesktopWorkspaceApp } from '@setsuna-desktop/feature-workspace-apps/contracts';
import type { RendererWorkspacePanelType } from '@setsuna-desktop/renderer-contracts/workspace';
import { isWorkspaceEntryWithin, renamedWorkspaceEntryPath } from './workspaceEntryPaths.js';

export type {
  DesktopDiffFile,
  DesktopDiffLine,
  DesktopDiffSummary,
  DesktopReviewFocusRequest,
  DesktopReviewOpenHandler,
  DesktopReviewState,
  DesktopTerminalEvent,
  DesktopTerminalSession,
  DesktopWorkspaceApp
};

export type DesktopPanelSlot = 'side' | 'bottom';
export type DesktopPanelType = RendererWorkspacePanelType;
export type DesktopBrowserPanelState = BrowserPanelState;
export type DesktopPanelTab = {
  design?: DesignConversationOwner;
  browser?: DesktopBrowserPanelState;
  /** Child-owned pages share their parent's workspace, not its tool permissions. */
  browserOwnerThreadId?: string;
  browserOwnerKind?: BrowserChildThreadKind;
  id: string;
  type: DesktopPanelType;
  title?: string;
  filePath?: string;
  rootId?: string;
  subagent?: {
    /** Null selects the parent thread's collaboration task list. */
    threadId: string | null;
    parentThreadId: string;
  };
};
export type DesktopPanelTabPatch = Partial<Pick<DesktopPanelTab, 'browser' | 'title' | 'rootId' | 'subagent'>>;
export type DesktopPanelDropPlacement = 'before' | 'after';
export type DesktopPanelSlotState = {
  active: string | null;
  panels: DesktopPanelTab[];
};

export const REVIEW_PANEL_ID = 'review';
export const FILES_PANEL_ID = 'files';
export const WORKSPACE_OVERVIEW_PANEL_ID = 'workspace-overview';
export const SIDE_CHAT_PANEL_ID = 'side-chat';
export const CONVERSATION_DEBUG_PANEL_ID = 'conversation-debug';

export const createEmptyPanelSlot = (): DesktopPanelSlotState => ({ active: null, panels: [] });
export const createDefaultSidePanelSlot = (): DesktopPanelSlotState => {
  const overviewPanel = createWorkspaceOverviewPanel();
  return { active: overviewPanel.id, panels: [overviewPanel] };
};
export const createWorkspaceOverviewPanel = (): DesktopPanelTab => ({ id: WORKSPACE_OVERVIEW_PANEL_ID, type: 'overview', title: '汇总目录' });
export const createSideChatPanel = (id = SIDE_CHAT_PANEL_ID, title = '侧边对话'): DesktopPanelTab => ({ id, type: 'chat', title });
export const createSubagentPanel = (threadId: string | null, parentThreadId: string, title?: string): DesktopPanelTab => ({
  id: `collaboration:${parentThreadId}`,
  type: 'subagent',
  title: title ?? '子代理',
  subagent: { threadId, parentThreadId },
});
export const createConversationDebugPanel = (): DesktopPanelTab => ({
  id: CONVERSATION_DEBUG_PANEL_ID,
  type: 'conversation-debug',
  title: '对话调试',
});
export const createBrowserPanel = (id: string, url = DEFAULT_BROWSER_URL): DesktopPanelTab => {
  // A zero-argument callback can still receive React's click event at runtime.
  // Never let that object become a relative `[object Object]` renderer URL.
  const initialUrl = typeof url === 'string' && url.trim() ? url.trim() : DEFAULT_BROWSER_URL;
  return {
    browser: { faviconUrl: null, loading: initialUrl !== DEFAULT_BROWSER_URL, url: initialUrl },
    id,
    type: 'browser',
    title: '新标签页',
  };
};
export const createReviewPanel = (): DesktopPanelTab => ({ id: REVIEW_PANEL_ID, type: 'review', title: '审查' });
export const createPullRequestPanel = (reference: PullRequestReference): DesktopPanelTab => ({
  id: pullRequestPanelId(reference), type: 'pull-request', title: `${reference.repository} #${reference.number}`,
});
export const createChangesPanel = (): DesktopPanelTab => ({ id: 'changes', type: 'changes', title: '变更' });
export const createFilesPanel = (): DesktopPanelTab => ({ id: FILES_PANEL_ID, type: 'files', title: '打开文件' });
export const createDesignPanel = (design: DesignConversationOwner): DesktopPanelTab => ({
  type: 'design', id: JSON.stringify(['design', designFileKey(design.ref), design.documentId]), title: chatDesignTitle(design),
  design: { ref: design.ref, documentId: design.documentId },
});
export const createFilePanel = (filePath: string, rootId?: string): DesktopPanelTab => ({
  id: rootId ? `file:${rootId}:${filePath}` : `file:${filePath}`, type: 'file', title: fileName(filePath), filePath, ...(rootId ? { rootId } : {}),
});
export const activePanelInSlot = (slot: DesktopPanelSlotState) => slot.panels.find((panel) => panel.id === slot.active) ?? null;
export const slotHasPanelType = (slot: DesktopPanelSlotState, type: DesktopPanelType) => slot.panels.some((panel) => panel.type === type);
export const isFileWorkspacePanel = (panel: DesktopPanelTab): boolean => panel.type === 'files' || panel.type === 'file';
export const findFileWorkspacePanelSlot = (
  sidePanelSlot: DesktopPanelSlotState,
  bottomPanelSlot: DesktopPanelSlotState,
): DesktopPanelSlot | null => {
  if (sidePanelSlot.panels.some(isFileWorkspacePanel)) return 'side';
  return bottomPanelSlot.panels.some(isFileWorkspacePanel) ? 'bottom' : null;
};
export const fileWorkspacePanelTargetSlot = (
  requestedSlot: DesktopPanelSlot,
  sidePanelSlot: DesktopPanelSlotState,
  bottomPanelSlot: DesktopPanelSlotState,
): DesktopPanelSlot => findFileWorkspacePanelSlot(sidePanelSlot, bottomPanelSlot) ?? requestedSlot;
export const canMoveDesktopPanelAcrossSlots = (
  panel: DesktopPanelTab,
  sourcePanels: readonly DesktopPanelTab[],
): boolean => {
  // Overview is the side panel's empty-state launcher. Moving it would let the
  // same singleton be recreated in both slots when the side panel is reopened.
  if (panel.type === 'overview') return false;
  // File preview and draft state is workspace-scoped. Keep all file workspace
  // tabs together so two slots cannot render or edit the same global draft.
  if (isFileWorkspacePanel(panel)) {
    return sourcePanels.filter(isFileWorkspacePanel).length === 1;
  }
  return true;
};
export const findDesktopPanelLocationByType = (
  sidePanelSlot: DesktopPanelSlotState,
  bottomPanelSlot: DesktopPanelSlotState,
  type: DesktopPanelType,
): { panelId: string; slot: DesktopPanelSlot } | null => {
  const sidePanel = sidePanelSlot.panels.find((panel) => panel.type === type);
  if (sidePanel) return { panelId: sidePanel.id, slot: 'side' };
  const bottomPanel = bottomPanelSlot.panels.find((panel) => panel.type === type);
  return bottomPanel ? { panelId: bottomPanel.id, slot: 'bottom' } : null;
};
export const addPanelToSlotState = (slot: DesktopPanelSlotState, panel: DesktopPanelTab): DesktopPanelSlotState => {
  if (panel.type === 'overview') {
    const existing = slot.panels.find((item) => item.type === 'overview');
    if (existing) return { ...slot, active: existing.id };
  }
  const panelsWithoutOverview = panel.type === 'overview' ? slot.panels : slot.panels.filter((item) => item.type !== 'overview');
  if (panel.type === 'review' || panel.type === 'changes') {
    const existing = panelsWithoutOverview.find((item) => item.type === panel.type);
    if (existing) return { active: existing.id, panels: panelsWithoutOverview };
  }
  if (panel.type === 'files') {
    const existing = panelsWithoutOverview.find((item) => item.type === 'files');
    if (existing) return { active: existing.id, panels: panelsWithoutOverview };
  }
  if (panel.type === 'conversation-debug') {
    const existing = panelsWithoutOverview.find((item) => item.type === 'conversation-debug');
    if (existing) return { active: existing.id, panels: panelsWithoutOverview };
  }
  return {
    active: panel.id,
    panels: panelsWithoutOverview.some((item) => item.id === panel.id) ? panelsWithoutOverview : [...panelsWithoutOverview, panel],
  };
};
export const updatePanelInSlotState = (
  slot: DesktopPanelSlotState,
  panelId: string,
  patch: DesktopPanelTabPatch,
): DesktopPanelSlotState => {
  const panelIndex = slot.panels.findIndex((panel) => panel.id === panelId);
  if (panelIndex < 0) return slot;
  const panel = slot.panels[panelIndex];
  if (!panel) return slot;
  const browserUnchanged = patch.browser === undefined
    || (
      panel.browser?.faviconUrl === patch.browser.faviconUrl
      && panel.browser?.loading === patch.browser.loading
      && panel.browser?.url === patch.browser.url
    );
  const titleUnchanged = patch.title === undefined || panel.title === patch.title;
  const rootUnchanged = !Object.hasOwn(patch, 'rootId') || panel.rootId === patch.rootId;
  const subagentUnchanged = patch.subagent === undefined
    || (panel.subagent?.threadId === patch.subagent.threadId && panel.subagent?.parentThreadId === patch.subagent.parentThreadId);
  if (browserUnchanged && titleUnchanged && rootUnchanged && subagentUnchanged) return slot;

  const panels = [...slot.panels];
  panels[panelIndex] = { ...panel, ...patch };
  return { ...slot, panels };
};

export function renameFilePanelsInSlot(slot: DesktopPanelSlotState, previousPath: string, nextPath: string, rootId?: string): DesktopPanelSlotState {
  let active = slot.active;
  const panels = slot.panels.map((panel) => {
    if (panel.type !== 'file' || !panel.filePath || panel.rootId !== rootId) return panel;
    const filePath = renamedWorkspaceEntryPath(panel.filePath, previousPath, nextPath);
    if (filePath === panel.filePath) return panel;
    const renamed = { ...panel, ...createFilePanel(filePath, panel.rootId) };
    if (active === panel.id) active = renamed.id;
    return renamed;
  });
  return panels.every((panel, index) => panel === slot.panels[index]) ? slot : {
    active, panels: [...new Map(panels.map((panel) => [panel.id, panel])).values()],
  };
}

export function deleteFilePanelsInSlot(slot: DesktopPanelSlotState, entryPath: string, rootId?: string): DesktopPanelSlotState {
  const panels = slot.panels.filter((panel) => panel.type !== 'file'
    || panel.rootId !== rootId || !panel.filePath || !isWorkspaceEntryWithin(panel.filePath, entryPath));
  if (panels.length === slot.panels.length) return slot;
  if (panels.some((panel) => panel.id === slot.active)) return { ...slot, panels };
  // Return to the directory navigator when the displayed file was removed.
  return addPanelToSlotState({ active: null, panels }, createFilesPanel());
}
export const activatePanelInSlotState = (slot: DesktopPanelSlotState, panelId: string): DesktopPanelSlotState =>
  slot.panels.some((panel) => panel.id === panelId) ? { ...slot, active: panelId } : slot;
export const reorderPanelInSlotState = (
  slot: DesktopPanelSlotState,
  panelId: string,
  targetPanelId: string,
  placement: DesktopPanelDropPlacement,
): DesktopPanelSlotState => {
  if (panelId === targetPanelId) return slot;
  const sourceIndex = slot.panels.findIndex((panel) => panel.id === panelId);
  const targetIndex = slot.panels.findIndex((panel) => panel.id === targetPanelId);
  if (sourceIndex < 0 || targetIndex < 0) return slot;

  const panels = [...slot.panels];
  const [panel] = panels.splice(sourceIndex, 1);
  if (!panel) return slot;
  const adjustedTargetIndex = panels.findIndex((item) => item.id === targetPanelId);
  if (adjustedTargetIndex < 0) return slot;
  const insertIndex = placement === 'after' ? adjustedTargetIndex + 1 : adjustedTargetIndex;
  panels.splice(insertIndex, 0, panel);
  if (panels.every((item, index) => item.id === slot.panels[index]?.id)) return slot;
  return { ...slot, panels };
};

export const movePanelBetweenSlotStates = (
  source: DesktopPanelSlotState,
  target: DesktopPanelSlotState,
  panelId: string,
  targetPanelId?: string | null,
  placement: DesktopPanelDropPlacement = 'after',
): { source: DesktopPanelSlotState; target: DesktopPanelSlotState } => {
  const panel = source.panels.find((item) => item.id === panelId);
  if (!panel || !canMoveDesktopPanelAcrossSlots(panel, source.panels)) return { source, target };

  const nextSource = removePanelFromSlotState(source, panelId);
  let nextTarget = addPanelToSlotState(target, panel);
  if (targetPanelId && targetPanelId !== panelId) {
    nextTarget = reorderPanelInSlotState(nextTarget, panel.id, targetPanelId, placement);
  }
  return { source: nextSource, target: nextTarget };
};

export function removePanelsFromSlotState(slot: DesktopPanelSlotState, matches: (panel: DesktopPanelTab) => boolean): DesktopPanelSlotState {
  const panels: DesktopPanelTab[] = [];
  let activeIndex = -1;
  for (const panel of slot.panels) {
    if (!matches(panel)) panels.push(panel);
    else if (panel.id === slot.active) activeIndex = panels.length;
  }
  if (panels.length === slot.panels.length) return slot;
  // Select the next surviving tab, or its left neighbor when the active tab was last.
  const active = activeIndex < 0 ? slot.active : panels[Math.min(activeIndex, panels.length - 1)]?.id ?? null;
  return { active, panels };
}

export const removePanelFromSlotState = (slot: DesktopPanelSlotState, panelId: string): DesktopPanelSlotState =>
  removePanelsFromSlotState(slot, panel => panel.id === panelId);

/** An unbound file must never silently reopen as the same relative path in the primary directory. */
export function reconcilePanelRoots(slot: DesktopPanelSlotState, rootIds: ReadonlySet<string>): DesktopPanelSlotState {
  let next = slot;
  for (const panel of slot.panels) {
    if (!panel.rootId || rootIds.has(panel.rootId)) continue;
    next = panel.type === 'file' || panel.type === 'commit-message'
      ? removePanelFromSlotState(next, panel.id)
      : updatePanelInSlotState(next, panel.id, { rootId: undefined });
  }
  return next;
}

export type WorkspaceFileFocusRequest = {
  line: number;
  path: string;
  version: number;
};

export type ProjectTreeNode = {
  children: ProjectTreeNode[];
  entry: WorkspaceEntry;
  name: string;
  path: string;
  type: WorkspaceEntry['type'];
};

export function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

export function fileName(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? path;
}

export function isSingletonDesktopPanelType(type: DesktopPanelType): boolean {
  return type === 'overview' || type === 'conversation-debug' || type === 'review' || type === 'changes' || type === 'files';
}
