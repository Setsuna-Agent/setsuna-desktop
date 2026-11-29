import { designOwnerCodec } from '@setsuna-desktop/feature-design/contracts';
import { DEFAULT_BROWSER_URL } from '@setsuna-desktop/feature-browser/contracts';
import { pullRequestFromPanelId } from '@setsuna-desktop/feature-pull-requests/contracts';
import { readSessionRecord } from '../../shared/preferences/sessionStorage.js';
import { createDesignPanel, createEmptyPanelSlot, type DesktopPanelSlot, type DesktopPanelSlotState, type DesktopPanelTab } from './model.js';
import type { DesktopWorkspacePanelLayout } from './hooks/useDesktopWorkspacePanelSession.js';

const restorableTypes = new Set(['browser', 'file', 'files', 'terminal', 'overview', 'review', 'changes', 'design', 'pull-request']);

function restoredPanel(value: unknown): DesktopPanelTab | null {
  if (!value || typeof value !== 'object') return null;
  const panel = value as Partial<DesktopPanelTab>;
  if (typeof panel.id !== 'string' || !panel.id || panel.id.length > 2048 || !panel.type || !restorableTypes.has(panel.type)) return null;
  const result: DesktopPanelTab = { id: panel.id, type: panel.type };
  if (panel.type === 'design') {
    try { return createDesignPanel(designOwnerCodec.parse(panel.design)); } catch { return null; }
  }
  if (panel.type === 'pull-request' && !pullRequestFromPanelId(panel.id)) return null;
  if (typeof panel.title === 'string') result.title = panel.title.slice(0, 512);
  if (typeof panel.rootId === 'string' && panel.rootId) result.rootId = panel.rootId;
  if (panel.type === 'file') {
    // Recovery never bypasses the existing runtime workspace/path validation.
    if (typeof panel.filePath !== 'string' || !panel.filePath || panel.filePath.length > 16_384) return null;
    result.filePath = panel.filePath;
  }
  if (panel.type === 'browser') {
    const url = panel.browser?.url;
    if (typeof url !== 'string' || url.length > 32_768) return null;
    try {
      const parsed = new URL(url);
      if (url !== DEFAULT_BROWSER_URL && !['http:', 'https:', 'chrome-extension:'].includes(parsed.protocol)) return null;
    } catch { return null; }
    result.browser = { url, faviconUrl: null, loading: url !== DEFAULT_BROWSER_URL };
    // Side threads are discarded on shutdown. Older child-owned records were exclusively side threads.
    if (panel.browserOwnerThreadId !== undefined || panel.browserOwnerKind !== undefined) {
      if (panel.browserOwnerKind !== 'subagent' || typeof panel.browserOwnerThreadId !== 'string'
        || !panel.browserOwnerThreadId.trim() || panel.browserOwnerThreadId.length > 2048) return null;
      result.browserOwnerThreadId = panel.browserOwnerThreadId;
      result.browserOwnerKind = 'subagent';
    }
  }
  return result;
}

function restoredSlot(value: unknown, seen: Set<string>): DesktopPanelSlotState {
  if (!value || typeof value !== 'object') return createEmptyPanelSlot();
  const slot = value as Partial<DesktopPanelSlotState>;
  const panels = Array.isArray(slot.panels) ? slot.panels.slice(0, 100).flatMap((value) => {
    const panel = restoredPanel(value);
    if (!panel || seen.has(panel.id)) return [];
    seen.add(panel.id);
    return [panel];
  }) : [];
  return { panels, active: panels.find((panel) => panel.id === slot.active)?.id ?? panels[0]?.id ?? null };
}

export function recoverWorkspaceLayout(value: unknown): DesktopWorkspacePanelLayout {
  const layout = (value && typeof value === 'object' ? value : {}) as Partial<DesktopWorkspacePanelLayout>;
  const seen = new Set<string>();
  const sidePanelSlot = restoredSlot(layout.sidePanelSlot, seen);
  const bottomPanelSlot = restoredSlot(layout.bottomPanelSlot, seen);
  return {
    sidePanelSlot, bottomPanelSlot,
    sidePanelExpanded: layout.sidePanelExpanded === true && sidePanelSlot.panels.length > 0,
    bottomPanelExpanded: layout.bottomPanelExpanded === true && bottomPanelSlot.panels.length > 0,
  };
}

export function readWorkspaceLayout(windowKey: string | null, identity: string): DesktopWorkspacePanelLayout {
  return recoverWorkspaceLayout(readSessionRecord(windowKey, 'panels', identity));
}

/** Agent-opened tabs can already be live when deferred recovery reads the original workspace. */
export function mergeEarlyWorkspacePanels(saved: DesktopWorkspacePanelLayout, live: DesktopWorkspacePanelLayout,
  replaced: ReadonlySet<DesktopPanelSlot>): DesktopWorkspacePanelLayout {
  const liveIds = new Set([...live.sidePanelSlot.panels, ...live.bottomPanelSlot.panels].map(panel => panel.id));
  const mergeSlot = (previous: DesktopPanelSlotState, current: DesktopPanelSlotState): DesktopPanelSlotState => {
    const retained = previous.panels.filter(panel => !liveIds.has(panel.id) && (!current.panels.length || panel.type !== 'overview'));
    return { active: current.active ?? retained.find(panel => panel.id === previous.active)?.id ?? retained[0]?.id ?? null,
      panels: [...retained, ...current.panels] };
  };
  return {
    sidePanelSlot: replaced.has('side') ? live.sidePanelSlot : mergeSlot(saved.sidePanelSlot, live.sidePanelSlot),
    bottomPanelSlot: replaced.has('bottom') ? live.bottomPanelSlot : mergeSlot(saved.bottomPanelSlot, live.bottomPanelSlot),
    sidePanelExpanded: replaced.has('side') || live.sidePanelSlot.panels.length ? live.sidePanelExpanded : saved.sidePanelExpanded,
    bottomPanelExpanded: replaced.has('bottom') || live.bottomPanelSlot.panels.length ? live.bottomPanelExpanded : saved.bottomPanelExpanded,
  };
}

export function savedWorkspaceLayout(layout: DesktopWorkspacePanelLayout): DesktopWorkspacePanelLayout | null {
  const saved = recoverWorkspaceLayout(layout);
  return saved.sidePanelSlot.panels.length || saved.bottomPanelSlot.panels.length ? saved : null;
}
