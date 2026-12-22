import type { DesignConversationOwner } from '@setsuna-desktop/feature-design/contracts';
import { workspaceProjectRoots, workspaceProjectForRoot, workspaceTarget, workspaceTargetKey, type WorkspaceProject } from '@setsuna-desktop/contracts';
import type { CollaborationTask } from '@setsuna-desktop/feature-collaboration/contracts';
import type { PullRequestReference } from '@setsuna-desktop/feature-pull-requests/contracts';
import type { TerminalCommand } from '@setsuna-desktop/feature-terminal/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clearTerminalWorkspaceRestoreBuffer } from '../../../composition/TerminalWorkspaceFeatureBoundary.js';
import {
  readPreferredWorkspaceAppId,
  writePreferredWorkspaceAppId,
} from '../../../composition/workspace-apps-feature-adapter.js';
import { useReviewFeatureState } from '../../../composition/review-feature-adapter.js';
import { createBrowserPanelTab, useWorkspaceBrowserPanels } from './useWorkspaceBrowserPanels.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { isConversationView } from '../../../app/mainViews.js';
import type { MainView } from '../../../app/types.js';
import {
  chatComposerTargetIdentity,
  type ChatComposerTargetIdentity,
} from '../../chat/hooks/useChatComposerSession.js';
import {
  activatePanelInSlotState,
  activePanelInSlot,
  addPanelToSlotState,
  createChangesPanel,
  createConversationDebugPanel,
  createDefaultSidePanelSlot,
  createEmptyPanelSlot,
  createDesignPanel,
  createFilePanel,
  createFilesPanel,
  createReviewPanel,
  createPullRequestPanel,
  createSideChatPanel as createSideChatPanelTab,
  createSubagentPanel,
  createWorkspaceOverviewPanel,
  fileWorkspacePanelTargetSlot,
  findDesktopPanelLocationByType,
  movePanelBetweenSlotStates,
  removePanelFromSlotState,
  reorderPanelInSlotState,
  renameFilePanelsInSlot,
  deleteFilePanelsInSlot,
  isSingletonDesktopPanelType,
  slotHasPanelType,
  updatePanelInSlotState,
  type DesktopPanelDropPlacement,
  type DesktopPanelSlot,
  type DesktopPanelSlotState,
  type DesktopPanelTab,
  type DesktopPanelTabPatch,
  type DesktopPanelType,
  type DesktopTerminalSession,
  type DesktopWorkspaceApp,
} from '../model.js';
import {
  desktopWorkspaceBrowserPanelInstances,
  useDesktopWorkspacePanelSession,
  type DesktopWorkspaceBrowserPanelInstance,
  type DesktopWorkspacePanelLayout,
} from './useDesktopWorkspacePanelSession.js';
import { readyThreadWorkspacePath, type ThreadWorkspaceStatus } from './useThreadWorkspace.js';
import { useWorkspaceFileActions } from './useWorkspaceFileActions.js';
import { useCommitMessagePanel } from './useCommitMessagePanel.js';
import { useTerminalPanelExit, type TerminalSessionsByPanelId } from './useTerminalPanelExit.js';

// Keep panel contents mounted while the drawer's grid track transitions. Keep
// this duration aligned with the shared --app-sidebar-motion-duration in shell.css.
const SIDE_PANEL_TRANSITION_DURATION_MS = 220;

type SidePanelTransitionPhase = 'opening' | 'closing' | null;

type WorkspacePanelsOptions = {
  activeProject: WorkspaceProject | null | undefined;
  activeView: MainView;
  conversationDebugEnabled: boolean | null;
  setError: (message: string | null) => void;
  targetIdentity: ChatComposerTargetIdentity;
  workspaceStatus: ThreadWorkspaceStatus;
  windowSessionKey?: string | null;
};

const GLOBAL_TERMINAL_PROJECT_KEY = '__global__';

export function useDesktopWorkspacePanels({
  activeProject,
  activeView,
  conversationDebugEnabled,
  setError,
  targetIdentity,
  workspaceStatus,
  windowSessionKey = null,
}: WorkspacePanelsOptions) {
  const { t } = useI18n();
  const rootIds = useMemo(
    () => activeProject && workspaceStatus === 'ready'
      ? new Set(workspaceProjectRoots(activeProject).map((root) => root.id)) : undefined,
    [activeProject, workspaceStatus],
  );
  const session = useDesktopWorkspacePanelSession(targetIdentity, windowSessionKey, rootIds);
  const {
    bottomPanelExpanded,
    bottomPanelSlot,
    claimForThread,
    layoutForIdentity,
    layouts,
    removePanel,
    resetForIdentity,
    setBottomPanelExpanded,
    setBottomPanelSlot,
    setSidePanelExpanded,
    setSidePanelSlot,
    sidePanelExpanded,
    sidePanelSlot,
    updateLayoutForIdentity,
  } = session;
  const {
    loadReviewState,
    reviewError,
    reviewLoading,
    reviewState,
    selectReviewBaseRef,
    setReviewSource,
  } = useReviewFeatureState({ activeProject });
  // These dispatchers are scoped to targetIdentity, so callbacks using them must
  // include them in their dependency list instead of treating them like useState setters.
  const [terminalSessionsByPanelId, setTerminalSessionsByPanelId] = useState<TerminalSessionsByPanelId>({});
  const [panelLauncherMenuOpen, setPanelLauncherMenuOpen] = useState(false);
  const [workspaceApps, setWorkspaceApps] = useState<DesktopWorkspaceApp[]>([]);
  const [selectedWorkspaceAppId, setSelectedWorkspaceAppId] = useState<string | null>(() => readPreferredWorkspaceAppId() || null);
  const pendingTerminalSessionsRef = useRef(new Map<string, { projectId: string; rootId: string }>());
  const terminalPanelSeqRef = useRef(0);
  const sideChatPanelSeqRef = useRef(0);

  useEffect(() => {
    if (!activeProject || !rootIds) return;
    // Cancel pending opens as well as live sessions before panels fall back to the primary directory.
    for (const [key, pending] of pendingTerminalSessionsRef.current) {
      if (pending.projectId === activeProject.id && !rootIds.has(pending.rootId)) pendingTerminalSessionsRef.current.delete(key);
    }
    setTerminalSessionsByPanelId((sessionsByPanel) => {
      let next = sessionsByPanel;
      for (const [panelId, sessions] of Object.entries(sessionsByPanel)) {
        const remaining = { ...sessions };
        for (const [key, session] of Object.entries(sessions)) {
          const [projectId, rootId] = JSON.parse(key) as [string, string | null];
          if (projectId !== activeProject.id || (rootId && rootIds.has(rootId))) continue;
          closeTerminalSession(session.sessionId);
          delete remaining[key];
        }
        if (Object.keys(remaining).length === Object.keys(sessions).length) continue;
        if (next === sessionsByPanel) next = { ...sessionsByPanel };
        if (Object.keys(remaining).length) next[panelId] = remaining;
        else delete next[panelId];
      }
      return next;
    });
  }, [activeProject, rootIds]);

  const selectedWorkspaceApp = workspaceApps.find((app) => app.id === selectedWorkspaceAppId) ?? workspaceApps[0] ?? null;
  const sideActivePanel = activePanelInSlot(sidePanelSlot);
  const bottomActivePanel = activePanelInSlot(bottomPanelSlot);
  const workspaceViewVisible = isConversationView(activeView);
  const sidePanelVisible = workspaceViewVisible && sidePanelExpanded && Boolean(sideActivePanel);
  const panelSession = workspaceViewVisible ? JSON.stringify([activeView, targetIdentity, windowSessionKey]) : null;
  const sidePanelTransition = useSidePanelTransition(sidePanelVisible, panelSession);
  const sidePanelPresent = sidePanelTransition.present;
  const bottomPanelVisible = workspaceViewVisible && bottomPanelExpanded && Boolean(bottomActivePanel);
  const browserPanelInstances = useMemo(
    () => desktopWorkspaceBrowserPanelInstances(layouts, targetIdentity, {
      bottomVisible: bottomPanelVisible,
      sideVisible: workspaceViewVisible && sidePanelPresent,
    }),
    [bottomPanelVisible, layouts, sidePanelPresent, targetIdentity, workspaceViewVisible],
  );
  const bottomTerminalPanelOpen = slotHasPanelType(bottomPanelSlot, 'terminal');
  const terminalRoot = useCallback((rootId?: string) => activeProject
    ? workspaceProjectRoots(activeProject).find((root) => root.id === rootId) ?? workspaceProjectRoots(activeProject)[0] : undefined, [activeProject]);
  const terminalKey = useCallback((rootId?: string) => workspaceTargetKey(workspaceTarget(
    activeProject?.id ?? GLOBAL_TERMINAL_PROJECT_KEY, terminalRoot(rootId)?.id,
  )), [activeProject?.id, terminalRoot]);
  const activeTerminalSessionsByPanelId = useMemo(() => {
    const sessions: Record<string, DesktopTerminalSession> = {};
    for (const [panelId, sessionsByProject] of Object.entries(terminalSessionsByPanelId)) {
      const panel = [...sidePanelSlot.panels, ...bottomPanelSlot.panels].find((item) => item.id === panelId);
      const session = sessionsByProject[terminalKey(panel?.rootId)];
      if (session) sessions[panelId] = session;
    }
    return sessions;
  }, [bottomPanelSlot.panels, sidePanelSlot.panels, terminalKey, terminalSessionsByPanelId]);

  const closeWorkspaceMenus = useCallback(() => {
    setPanelLauncherMenuOpen(false);
  }, []);

  const updateBrowserPanel = useCallback((
    identity: ChatComposerTargetIdentity,
    panelId: string,
    patch: DesktopPanelTabPatch,
  ) => {
    updateLayoutForIdentity(identity, (current) => {
      const sidePanelSlot = updatePanelInSlotState(current.sidePanelSlot, panelId, patch);
      const bottomPanelSlot = updatePanelInSlotState(current.bottomPanelSlot, panelId, patch);
      return sidePanelSlot === current.sidePanelSlot && bottomPanelSlot === current.bottomPanelSlot
        ? current
        : { ...current, bottomPanelSlot, sidePanelSlot };
    });
  }, [updateLayoutForIdentity]);

  const closeTerminalSessionsForPanel = useCallback((panelId: string) => {
    for (const key of pendingTerminalSessionsRef.current.keys()) {
      if (key.startsWith(`${panelId}:`)) pendingTerminalSessionsRef.current.delete(key);
    }
    setTerminalSessionsByPanelId((sessionsByPanel) => {
      const sessionsByProject = sessionsByPanel[panelId];
      if (!sessionsByProject) return sessionsByPanel;
      for (const session of Object.values(sessionsByProject)) {
        closeTerminalSession(session.sessionId);
      }
      const next = { ...sessionsByPanel };
      delete next[panelId];
      return next;
    });
  }, []);

  const closeTerminalSessionsForLayout = useCallback((layout: DesktopWorkspacePanelLayout) => {
    [...layout.sidePanelSlot.panels, ...layout.bottomPanelSlot.panels]
      .filter((panel) => panel.type === 'terminal')
      .forEach((panel) => closeTerminalSessionsForPanel(panel.id));
  }, [closeTerminalSessionsForPanel]);

  const closeExitedTerminalPanel = useCallback((panelId: string, projectKey: string, sessionId: string) => {
    const sessions = terminalSessionsByPanelId[panelId];
    if (sessions?.[projectKey]?.sessionId !== sessionId) return;
    closeTerminalSession(sessionId);
    if (Object.keys(sessions).length === 1) removePanel(panelId);
    else {
      const remainingKey = Object.keys(sessions).find((key) => key !== projectKey)!;
      const rootId = (JSON.parse(remainingKey) as [string, string | null])[1] ?? undefined;
      const exitedRootId = (JSON.parse(projectKey) as [string, string | null])[1] ?? undefined;
      const selectRemaining = (slot: DesktopPanelSlotState) => {
        const panel = slot.panels.find((item) => item.id === panelId);
        return panel && panel.rootId === exitedRootId ? updatePanelInSlotState(slot, panelId, { rootId }) : slot;
      };
      // A background shell belongs to its cached conversation, not the active project's root selector.
      const owner = (Object.keys(layouts) as ChatComposerTargetIdentity[]).find((identity) => {
        const layout = layouts[identity]!;
        return [...layout.sidePanelSlot.panels, ...layout.bottomPanelSlot.panels].some((panel) => panel.id === panelId);
      });
      if (owner) updateLayoutForIdentity(owner, (layout) => ({ ...layout,
        sidePanelSlot: selectRemaining(layout.sidePanelSlot), bottomPanelSlot: selectRemaining(layout.bottomPanelSlot),
      }));
    }
    setTerminalSessionsByPanelId((current) => {
      const remaining = { ...current[panelId] };
      delete remaining[projectKey];
      const next = { ...current, [panelId]: remaining };
      if (!Object.keys(remaining).length) delete next[panelId];
      return next;
    });
  }, [layouts, removePanel, terminalSessionsByPanelId, updateLayoutForIdentity]);
  useTerminalPanelExit(terminalSessionsByPanelId, closeExitedTerminalPanel);

  useEffect(() => {
    if (!activeProject?.path) {
      setWorkspaceApps([]);
      setSelectedWorkspaceAppId(null);
      return undefined;
    }
    let cancelled = false;
    window.setsunaDesktop?.workspaceApps
      .list(activeProject.path)
      .then((items) => {
        if (cancelled) return;
        setWorkspaceApps(items);
        setSelectedWorkspaceAppId((current) => {
          if (current && items.some((item) => item.id === current)) return current;
          const preferred = readPreferredWorkspaceAppId();
          if (preferred && items.some((item) => item.id === preferred)) return preferred;
          return items[0]?.id ?? null;
        });
      })
      .catch(() => {
        if (cancelled) return;
        setWorkspaceApps([]);
        setSelectedWorkspaceAppId(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProject?.path]);

  const createTerminalPanel = useCallback((): DesktopPanelTab => {
    terminalPanelSeqRef.current += 1;
    return {
      id: `terminal-${Date.now()}-${terminalPanelSeqRef.current}`,
      type: 'terminal',
      title: t('workspace.panel.terminal'),
    };
  }, [t]);

  const createChatPanel = useCallback((): DesktopPanelTab => {
    sideChatPanelSeqRef.current += 1;
    const sequence = sideChatPanelSeqRef.current;
    return createSideChatPanelTab(
      `side-chat-${Date.now()}-${sequence}`,
      sequence === 1
        ? t('workspace.panel.sideChat')
        : t('workspace.panels.sideChatNumbered', { sequence }),
    );
  }, [t]);

  const addPanelToDesktopSlot = useCallback((slot: DesktopPanelSlot, panel: DesktopPanelTab) => {
    const updater = (current: DesktopPanelSlotState) => addPanelToSlotState(current, panel);
    if (slot === 'side') {
      setSidePanelExpanded(true);
      setSidePanelSlot(updater);
      return;
    }
    setBottomPanelExpanded(true);
    setBottomPanelSlot(updater);
  }, [setBottomPanelExpanded, setBottomPanelSlot, setSidePanelExpanded, setSidePanelSlot]);

  const { openBrowserPanel, openRequestedBrowserPanel, openThreadBrowserPanel } = useWorkspaceBrowserPanels(addPanelToDesktopSlot, closeWorkspaceMenus, session);

  const openTerminalSessionForPanel = useCallback(
    async (panelId: string, rootId?: string, command?: TerminalCommand) => {
      const root = terminalRoot(rootId);
      const terminalProjectKey = terminalKey(rootId);
      const terminalWorkspacePath = activeProject && root
        ? readyThreadWorkspacePath(workspaceProjectForRoot(activeProject, root.id), workspaceStatus) : null;
      // A projectless draft may use the home directory; an unresolved project must never fall back to it.
      const homeTerminal = !activeProject && workspaceStatus === 'idle' && !command;
      if (!homeTerminal && !terminalWorkspacePath) return;
      // Resolve the implicit primary selection while the owning project is available.
      // Exit events can then identify that selection even while another project is active.
      const layout = layoutForIdentity(targetIdentity);
      const panel = [...layout.sidePanelSlot.panels, ...layout.bottomPanelSlot.panels].find((item) => item.id === panelId);
      if (panel && root && !panel.rootId) updateBrowserPanel(targetIdentity, panelId, { rootId: root.id });
      const sessionKey = terminalSessionKey(panelId, terminalProjectKey);
      if (terminalSessionsByPanelId[panelId]?.[terminalProjectKey]) return;
      if (pendingTerminalSessionsRef.current.has(sessionKey)) return;
      const api = window.setsunaDesktop?.terminal;
      if (!api) {
        setError('Desktop terminal bridge is unavailable.');
        return;
      }
      const pending = { projectId: activeProject?.id ?? GLOBAL_TERMINAL_PROJECT_KEY, rootId: root?.id ?? '' };
      pendingTerminalSessionsRef.current.set(sessionKey, pending);
      try {
        const session = await (command
          ? api.open(terminalWorkspacePath, 100, 24, command)
          : api.open(terminalWorkspacePath, 100, 24));
        if (pendingTerminalSessionsRef.current.get(sessionKey) !== pending) {
          closeTerminalSession(session.sessionId);
          return;
        }
        setTerminalSessionsByPanelId((items) => {
          if (items[panelId]?.[terminalProjectKey]) {
            closeTerminalSession(session.sessionId);
            return items;
          }
          return {
            ...items,
            [panelId]: {
              ...(items[panelId] ?? {}),
              [terminalProjectKey]: session,
            },
          };
        });
      } catch (unknownError) {
        if (command) {
          removePanel(panelId);
          throw unknownError;
        }
        setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
      } finally {
        if (pendingTerminalSessionsRef.current.get(sessionKey) === pending) pendingTerminalSessionsRef.current.delete(sessionKey);
      }
    },
    [activeProject, layoutForIdentity, removePanel, setError, targetIdentity, terminalKey, terminalRoot, terminalSessionsByPanelId, updateBrowserPanel, workspaceStatus],
  );

  const canRunTerminalAction = Boolean(readyThreadWorkspacePath(activeProject, workspaceStatus));
  const runTerminalAction = useCallback(async (command: TerminalCommand) => {
    if (!canRunTerminalAction || !window.setsunaDesktop?.terminal) throw new Error(t('workspace.error.unavailable'));
    const panel = { ...createTerminalPanel(), title: command.name, rootId: terminalRoot()?.id };
    closeWorkspaceMenus();
    addPanelToDesktopSlot('bottom', panel);
    // Start opening synchronously so the panel effect shares the pending request.
    // Only this explicit action carries a command; session recovery opens a plain shell.
    await openTerminalSessionForPanel(panel.id, panel.rootId, command);
  }, [addPanelToDesktopSlot, canRunTerminalAction, closeWorkspaceMenus, createTerminalPanel, openTerminalSessionForPanel, t, terminalRoot]);

  const openDesktopPanel = useCallback(
    (slot: DesktopPanelSlot, type: DesktopPanelType, terminalRootId?: string) => {
      if (type === 'file' || type === 'design' || type === 'commit-message') return;
      if (type === 'conversation-debug' && conversationDebugEnabled !== true) return;
      if (type === 'review' && !activeProject) return;
      if ((type === 'files' || type === 'changes') && !activeProject?.path) return;
      closeWorkspaceMenus();
      if (isSingletonDesktopPanelType(type)) {
        const existing = findDesktopPanelLocationByType(sidePanelSlot, bottomPanelSlot, type);
        if (existing) {
          const updater = (current: DesktopPanelSlotState) => activatePanelInSlotState(current, existing.panelId);
          if (existing.slot === 'side') {
            setSidePanelExpanded(true);
            setSidePanelSlot(updater);
          } else {
            setBottomPanelExpanded(true);
            setBottomPanelSlot(updater);
          }
          return;
        }
      }
      const panel =
        type === 'browser'
          ? createBrowserPanelTab()
          : type === 'chat'
            ? createChatPanel()
            : type === 'conversation-debug'
              ? createConversationDebugPanel()
              : type === 'overview'
                ? createWorkspaceOverviewPanel()
                : type === 'review'
                  ? createReviewPanel()
                  : type === 'changes'
                    ? createChangesPanel()
                    : type === 'files'
                      ? createFilesPanel()
                      : { ...createTerminalPanel(), rootId: terminalRootId };
      addPanelToDesktopSlot(
        type === 'files'
          ? fileWorkspacePanelTargetSlot(slot, sidePanelSlot, bottomPanelSlot)
          : slot,
        panel,
      );
    },
    [
      activeProject,
      addPanelToDesktopSlot,
      bottomPanelSlot,
      closeWorkspaceMenus,
      createChatPanel,
      createTerminalPanel,
      conversationDebugEnabled,
      setBottomPanelExpanded,
      setBottomPanelSlot,
      setSidePanelExpanded,
      setSidePanelSlot,
      sidePanelSlot,
    ],
  );

  useEffect(() => {
    if (conversationDebugEnabled !== false) return;
    const removeDebugPanel = (current: DesktopPanelSlotState) => {
      const debugPanel = current.panels.find((panel) => panel.type === 'conversation-debug');
      return debugPanel ? removePanelFromSlotState(current, debugPanel.id) : current;
    };
    setSidePanelSlot(removeDebugPanel);
    setBottomPanelSlot(removeDebugPanel);
  }, [conversationDebugEnabled, setBottomPanelSlot, setSidePanelSlot]);

  const openFilePanel = useCallback((filePath: string, rootId?: string) => {
    closeWorkspaceMenus();
    const panel = createFilePanel(filePath, rootId);
    if (sidePanelSlot.panels.some((item) => item.id === panel.id)) {
      setSidePanelExpanded(true);
      setSidePanelSlot((current) => activatePanelInSlotState(current, panel.id));
      return;
    }
    if (bottomPanelSlot.panels.some((item) => item.id === panel.id)) {
      setBottomPanelExpanded(true);
      setBottomPanelSlot((current) => activatePanelInSlotState(current, panel.id));
      return;
    }
    addPanelToDesktopSlot(fileWorkspacePanelTargetSlot('side', sidePanelSlot, bottomPanelSlot), panel);
  }, [addPanelToDesktopSlot, bottomPanelSlot.panels, closeWorkspaceMenus, setBottomPanelExpanded, setBottomPanelSlot, setSidePanelExpanded, setSidePanelSlot, sidePanelSlot.panels]);

  const openFilesPanelForRoot = useCallback((rootId: string) => {
    const existing = findDesktopPanelLocationByType(sidePanelSlot, bottomPanelSlot, 'files');
    addPanelToDesktopSlot(existing?.slot ?? fileWorkspacePanelTargetSlot('side', sidePanelSlot, bottomPanelSlot), { ...createFilesPanel(), rootId });
    const update = (slot: DesktopPanelSlotState) => updatePanelInSlotState(slot, 'files', { rootId });
    setSidePanelSlot(update);
    setBottomPanelSlot(update);
  }, [addPanelToDesktopSlot, bottomPanelSlot, setBottomPanelSlot, setSidePanelSlot, sidePanelSlot]);

  const renameFilePanels = useCallback((previousPath: string, nextPath: string, rootId?: string) => {
    setSidePanelSlot((slot) => renameFilePanelsInSlot(slot, previousPath, nextPath, rootId));
    setBottomPanelSlot((slot) => renameFilePanelsInSlot(slot, previousPath, nextPath, rootId));
  }, [setBottomPanelSlot, setSidePanelSlot]);

  const deleteFilePanels = useCallback((entryPath: string, rootId?: string) => {
    setSidePanelSlot((slot) => deleteFilePanelsInSlot(slot, entryPath, rootId));
    setBottomPanelSlot((slot) => deleteFilePanelsInSlot(slot, entryPath, rootId));
  }, [setBottomPanelSlot, setSidePanelSlot]);

  /** 列表和任务详情共用父线程的同一个 tab；导航与关闭都不改变 child 的执行状态。 */
  const openSubagentPanel = useCallback((parentThreadId: string, task?: CollaborationTask) => {
    closeWorkspaceMenus();
    const panel = createSubagentPanel(task?.childThreadId ?? null, parentThreadId,
      task?.identity.displayName ?? t('feature.collaboration.overview.tasks'));
    const activate = (current: DesktopPanelSlotState) => activatePanelInSlotState(
      updatePanelInSlotState(current, panel.id, { subagent: panel.subagent, title: panel.title }), panel.id,
    );
    if (sidePanelSlot.panels.some((item) => item.id === panel.id)) {
      setSidePanelExpanded(true);
      setSidePanelSlot(activate);
      return;
    }
    if (bottomPanelSlot.panels.some((item) => item.id === panel.id)) {
      setBottomPanelExpanded(true);
      setBottomPanelSlot(activate);
      return;
    }
    addPanelToDesktopSlot('side', panel);
  }, [addPanelToDesktopSlot, bottomPanelSlot.panels, closeWorkspaceMenus, setBottomPanelExpanded, setBottomPanelSlot, setSidePanelExpanded, setSidePanelSlot, sidePanelSlot.panels, t]);

  const activateDesktopPanel = useCallback((slot: DesktopPanelSlot, panelId: string) => {
    const updater = (current: DesktopPanelSlotState) => activatePanelInSlotState(current, panelId);
    if (slot === 'side') {
      setSidePanelExpanded(true);
      setSidePanelSlot(updater);
      return;
    }
    setBottomPanelExpanded(true);
    setBottomPanelSlot(updater);
  }, [setBottomPanelExpanded, setBottomPanelSlot, setSidePanelExpanded, setSidePanelSlot]);

  const openDesignPanel = useCallback((owner: DesignConversationOwner) => {
    closeWorkspaceMenus();
    const panel = createDesignPanel(owner);
    setBottomPanelSlot((slot) => removePanelFromSlotState(slot, panel.id));
    addPanelToDesktopSlot('side', panel);
  }, [addPanelToDesktopSlot, closeWorkspaceMenus, setBottomPanelSlot]);

  const openPullRequestPanel = useCallback((threadId: string, reference: PullRequestReference) => {
    closeWorkspaceMenus();
    const panel = createPullRequestPanel(reference);
    // Sidebar clicks may navigate asynchronously. Update the target thread explicitly.
    updateLayoutForIdentity(chatComposerTargetIdentity(threadId, null), (current) => ({
      ...current, sidePanelExpanded: true,
      sidePanelSlot: addPanelToSlotState(current.sidePanelSlot, panel),
      bottomPanelSlot: removePanelFromSlotState(current.bottomPanelSlot, panel.id),
    }));
  }, [closeWorkspaceMenus, updateLayoutForIdentity]);

  const activateDesktopPanelByType = useCallback((type: DesktopPanelType) => {
    const location = findDesktopPanelLocationByType(sidePanelSlot, bottomPanelSlot, type);
    if (!location) return false;
    activateDesktopPanel(location.slot, location.panelId);
    return true;
  }, [activateDesktopPanel, bottomPanelSlot, sidePanelSlot]);

  const updateDesktopPanel = useCallback((panelId: string, patch: DesktopPanelTabPatch) => {
    updateBrowserPanel(targetIdentity, panelId, patch);
  }, [targetIdentity, updateBrowserPanel]);

  const reorderDesktopPanel = useCallback((slot: DesktopPanelSlot, panelId: string, targetPanelId: string, placement: DesktopPanelDropPlacement) => {
    const updater = (current: DesktopPanelSlotState) => reorderPanelInSlotState(current, panelId, targetPanelId, placement);
    if (slot === 'side') {
      setSidePanelSlot(updater);
      return;
    }
    setBottomPanelSlot(updater);
  }, [setBottomPanelSlot, setSidePanelSlot]);

  const moveDesktopPanel = useCallback((
    sourceSlot: DesktopPanelSlot,
    panelId: string,
    targetSlot: DesktopPanelSlot,
    targetPanelId: string | null,
    placement: DesktopPanelDropPlacement,
  ) => {
    if (sourceSlot === targetSlot) {
      if (targetPanelId) reorderDesktopPanel(sourceSlot, panelId, targetPanelId, placement);
      return;
    }
    updateLayoutForIdentity(targetIdentity, (current) => {
      const source = sourceSlot === 'side' ? current.sidePanelSlot : current.bottomPanelSlot;
      const target = targetSlot === 'side' ? current.sidePanelSlot : current.bottomPanelSlot;
      const moved = movePanelBetweenSlotStates(source, target, panelId, targetPanelId, placement);
      if (moved.source === source && moved.target === target) return current;
      const sidePanelSlot = sourceSlot === 'side' ? moved.source : moved.target;
      const bottomPanelSlot = sourceSlot === 'bottom' ? moved.source : moved.target;
      return {
        ...current,
        bottomPanelExpanded: targetSlot === 'bottom' || (current.bottomPanelExpanded && bottomPanelSlot.panels.length > 0),
        bottomPanelSlot,
        sidePanelExpanded: targetSlot === 'side' || (current.sidePanelExpanded && sidePanelSlot.panels.length > 0),
        sidePanelSlot,
      };
    });
  }, [reorderDesktopPanel, targetIdentity, updateLayoutForIdentity]);

  const { open: openCommitMessageEditor, close: closeCommitMessageEditor } = useCommitMessagePanel({
    targetIdentity, addPanel: addPanelToDesktopSlot, updateLayout: updateLayoutForIdentity,
  });

  const resetPanelSession = useCallback((identity: ChatComposerTargetIdentity) => {
    const layout = layoutForIdentity(identity);
    // Resetting within the same project must settle amend without accepting its draft.
    [...layout.sidePanelSlot.panels, ...layout.bottomPanelSlot.panels]
      .filter((panel) => panel.type === 'commit-message')
      .forEach((panel) => closeCommitMessageEditor(panel.id, true));
    closeTerminalSessionsForLayout(layout);
    resetForIdentity(identity);
    if (identity === targetIdentity) closeWorkspaceMenus();
  }, [closeCommitMessageEditor, closeTerminalSessionsForLayout, closeWorkspaceMenus, layoutForIdentity, resetForIdentity, targetIdentity]);

  const resetNewThreadPanelSession = useCallback((projectId: string | null) => {
    resetPanelSession(chatComposerTargetIdentity(null, projectId));
    closeWorkspaceMenus();
  }, [closeWorkspaceMenus, resetPanelSession]);

  const resetThreadPanelSession = useCallback((threadId: string) => {
    resetPanelSession(chatComposerTargetIdentity(threadId, null));
  }, [resetPanelSession]);

  const closeDesktopPanelItems = useCallback(
    (slot: DesktopPanelSlot, panelIds: readonly string[]) => {
      const slotState = slot === 'side' ? sidePanelSlot : bottomPanelSlot;
      const ids = new Set(panelIds);
      const closing = slotState.panels.filter((panel) => ids.has(panel.id));
      if (!closing.length) return;
      for (const panel of closing) {
        if (panel.type === 'commit-message') closeCommitMessageEditor(panel.id);
        if (panel.type === 'terminal') closeTerminalSessionsForPanel(panel.id);
      }
      const updater = (current: DesktopPanelSlotState) => closing.reduce(
        (remaining, panel) => removePanelFromSlotState(remaining, panel.id), current,
      );
      if (slot === 'side') {
        setSidePanelSlot(updater);
        return;
      }
      setBottomPanelSlot(updater);
    },
    [bottomPanelSlot, closeCommitMessageEditor, closeTerminalSessionsForPanel, setBottomPanelSlot, setSidePanelSlot, sidePanelSlot],
  );

  const closeDesktopPanelItem = useCallback((slot: DesktopPanelSlot, panelId: string) => {
    closeDesktopPanelItems(slot, [panelId]);
  }, [closeDesktopPanelItems]);

  const closeActiveSidePanel = useCallback(() => {
    if (!sidePanelVisible || !sideActivePanel) return;
    closeDesktopPanelItem('side', sideActivePanel.id);
  }, [closeDesktopPanelItem, sideActivePanel, sidePanelVisible]);

  const closeDesktopPanelSlot = useCallback(
    (slot: DesktopPanelSlot) => {
      const slotState = slot === 'side' ? sidePanelSlot : bottomPanelSlot;
      slotState.panels.filter((panel) => panel.type === 'commit-message').forEach((panel) => closeCommitMessageEditor(panel.id, true));
      slotState.panels.filter((panel) => panel.type === 'terminal').forEach((panel) => closeTerminalSessionsForPanel(panel.id));
      if (slot === 'side') {
        setSidePanelExpanded(false);
        setSidePanelSlot(createEmptyPanelSlot());
        return;
      }
      setBottomPanelExpanded(false);
      setBottomPanelSlot(createEmptyPanelSlot());
    },
    [bottomPanelSlot, closeCommitMessageEditor, closeTerminalSessionsForPanel, setBottomPanelExpanded, setBottomPanelSlot, setSidePanelExpanded, setSidePanelSlot, sidePanelSlot],
  );

  const toggleSidePanel = useCallback(() => {
    if (sidePanelExpanded && sidePanelSlot.active) {
      setSidePanelExpanded(false);
      closeWorkspaceMenus();
      return;
    }
    if (!sidePanelSlot.active) setSidePanelSlot(createDefaultSidePanelSlot());
    setSidePanelExpanded(true);
  }, [closeWorkspaceMenus, setSidePanelExpanded, setSidePanelSlot, sidePanelExpanded, sidePanelSlot.active]);

  const hideBottomPanel = useCallback(() => {
    setBottomPanelExpanded(false);
    closeWorkspaceMenus();
  }, [closeWorkspaceMenus, setBottomPanelExpanded]);

  const toggleBottomPanel = useCallback(() => {
    // Visibility is independent of tab lifetime; reopening restores the selected tab.
    if (bottomPanelSlot.active) {
      setBottomPanelExpanded((expanded) => !expanded);
      closeWorkspaceMenus();
      return;
    }
    addPanelToDesktopSlot('bottom', createTerminalPanel());
  }, [addPanelToDesktopSlot, bottomPanelSlot.active, closeWorkspaceMenus, createTerminalPanel, setBottomPanelExpanded]);

  useEffect(() => {
    [sideActivePanel, bottomActivePanel]
      .filter((panel): panel is DesktopPanelTab => panel?.type === 'terminal')
      .forEach((panel) => void openTerminalSessionForPanel(panel.id, panel.rootId));
  }, [bottomActivePanel, openTerminalSessionForPanel, sideActivePanel]);

  const selectWorkspaceApp = useCallback((appId: string) => {
    setSelectedWorkspaceAppId(appId);
    writePreferredWorkspaceAppId(appId);
  }, []);

  const { copyWorkspaceFilePath, openFileInWorkspaceApp, openFileWithWorkspaceApp, openWorkspaceDirectory, revealWorkspaceFile }
    = useWorkspaceFileActions(activeProject, workspaceApps, selectedWorkspaceApp, selectWorkspaceApp, setError);

  const togglePanelLauncherMenu = useCallback(() => {
    setPanelLauncherMenuOpen((value) => !value);
  }, []);

  const openWorkspaceInApp = useCallback(
    async (appId: string) => {
      if (!activeProject?.path || !workspaceApps.some((app) => app.id === appId)) return;
      closeWorkspaceMenus();
      await openFileWithWorkspaceApp(appId);
    },
    [activeProject?.path, closeWorkspaceMenus, openFileWithWorkspaceApp, workspaceApps],
  );

  return useMemo(
    () => ({
      activateDesktopPanel,
      activateDesktopPanelByType,
      bottomActivePanel,
      bottomPanelExpanded,
      bottomPanelSlot,
      bottomPanelVisible,
      bottomTerminalPanelOpen,
      browserPanelInstances,
      claimForThread,
      closeActiveSidePanel,
      closeDesktopPanelItem,
      closeDesktopPanelItems,
      closeDesktopPanelSlot,
      closeWorkspaceMenus,
      copyWorkspaceFilePath,
      conversationDebugEnabled: conversationDebugEnabled === true,
      hideBottomPanel,
      loadReviewState,
      moveDesktopPanel,
      openBrowserPanel,
      openRequestedBrowserPanel,
      openThreadBrowserPanel,
      openCommitMessageEditor,
      openDesktopPanel,
      canRunTerminalAction,
      runTerminalAction,
      openFileInWorkspaceApp,
      openFileWithWorkspaceApp,
      openFilePanel,
      openFilesPanelForRoot,
      renameFilePanels,
      deleteFilePanels,
      openSubagentPanel,
      openDesignPanel,
      openPullRequestPanel,
      openWorkspaceDirectory,
      openWorkspaceInApp,
      panelLauncherMenuOpen,
      resetNewThreadPanelSession,
      resetThreadPanelSession,
      reviewError,
      reviewLoading,
      reviewState,
      revealWorkspaceFile,
      reorderDesktopPanel,
      selectedWorkspaceApp,
      selectReviewBaseRef,
      setReviewSource,
      sideActivePanel,
      sidePanelSlot,
      sidePanelPresent,
      sidePanelTransitionPhase: sidePanelTransition.phase,
      sidePanelVisible,
      terminalSessionsByPanelId: activeTerminalSessionsByPanelId,
      toggleBottomPanel,
      togglePanelLauncherMenu,
      toggleSidePanel,
      updateBrowserPanel,
      updateDesktopPanel,
      workspaceApps,
    }),
    [
      activateDesktopPanel,
      activateDesktopPanelByType,
      bottomActivePanel,
      bottomPanelExpanded,
      bottomPanelSlot,
      bottomPanelVisible,
      bottomTerminalPanelOpen,
      browserPanelInstances,
      claimForThread,
      closeActiveSidePanel,
      closeDesktopPanelItem,
      closeDesktopPanelItems,
      closeDesktopPanelSlot,
      closeWorkspaceMenus,
      copyWorkspaceFilePath,
      conversationDebugEnabled,
      hideBottomPanel,
      loadReviewState,
      moveDesktopPanel,
      openBrowserPanel,
      openRequestedBrowserPanel,
      openThreadBrowserPanel,
      openCommitMessageEditor,
      openDesktopPanel,
      canRunTerminalAction,
      runTerminalAction,
      openFileInWorkspaceApp,
      openFileWithWorkspaceApp,
      openFilePanel,
      openFilesPanelForRoot,
      renameFilePanels,
      deleteFilePanels,
      openSubagentPanel,
      openDesignPanel,
      openPullRequestPanel,
      openWorkspaceDirectory,
      openWorkspaceInApp,
      panelLauncherMenuOpen,
      resetNewThreadPanelSession,
      resetThreadPanelSession,
      reviewError,
      reviewLoading,
      reviewState,
      revealWorkspaceFile,
      reorderDesktopPanel,
      selectedWorkspaceApp,
      selectReviewBaseRef,
      setReviewSource,
      sideActivePanel,
      sidePanelSlot,
      sidePanelPresent,
      sidePanelTransition.phase,
      sidePanelVisible,
      activeTerminalSessionsByPanelId,
      toggleBottomPanel,
      togglePanelLauncherMenu,
      toggleSidePanel,
      updateBrowserPanel,
      updateDesktopPanel,
      workspaceApps,
    ],
  );
}

export function useSidePanelTransition(visible: boolean, session: string | null): {
  phase: SidePanelTransitionPhase;
  present: boolean;
} {
  const [state, setState] = useState(() => ({
    session,
    phase: null as SidePanelTransitionPhase,
    present: visible,
    targetVisible: visible,
  }));
  // Adjust before children commit. Updating the same derived state in an effect
  // would render the entire workspace again just after mounting its contents.
  if (state.session !== session) {
    // Navigation restores the destination's panels immediately, even midway through closing the previous one.
    setState({ session, phase: null, present: visible, targetVisible: visible });
  } else if (state.targetVisible !== visible) {
    setState({
      session,
      phase: visible ? 'opening' : 'closing',
      present: visible || state.present,
      targetVisible: visible,
    });
  }

  useEffect(() => {
    if (state.phase === null) return undefined;
    const timeoutId = window.setTimeout(() => {
      setState(current => current === state ? { ...current, phase: null, present: current.targetVisible } : current);
    }, SIDE_PANEL_TRANSITION_DURATION_MS);
    return () => window.clearTimeout(timeoutId);
  }, [state]);

  return {
    phase: state.phase,
    present: state.present,
  };
}

function terminalSessionKey(panelId: string, projectKey: string): string {
  return `${panelId}:${projectKey}`;
}

function closeTerminalSession(sessionId: string) {
  clearTerminalWorkspaceRestoreBuffer(sessionId);
  void window.setsunaDesktop?.terminal.close(sessionId).catch(() => undefined);
}

export type DesktopWorkspacePanelsState = ReturnType<typeof useDesktopWorkspacePanels>;
export type DesktopBrowserPanelInstance = DesktopWorkspaceBrowserPanelInstance;
