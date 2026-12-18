import type { RuntimeMessage, RuntimePluginSummary, RuntimeSkillSummary } from '@setsuna-desktop/contracts';
import type { CollaborationTask } from '@setsuna-desktop/feature-collaboration/contracts';
import { DesignChatPanelContext } from '@setsuna-desktop/feature-design/renderer';
import { Button, CloseIcon, IconButton } from '@setsuna-desktop/renderer-ui';
import { UsersRound } from 'lucide-react';
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SubagentPanelContent } from '../../features/chat/SubagentPanel.js';
import { useChatThreadId } from '../../features/chat/conversation/ChatThreadProvider.js';
import { useMarkdownNavigation } from '../../features/chat/markdown/MarkdownNavigationProvider.js';
import { ChatUserInputTarget } from '../../features/chat/tool-runs/RuntimeUserInputActions.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { ActionTooltip } from '../../shared/ui/primitives.js';
import {
  CollaborationFeatureAvatar, CollaborationFeatureNavigationBoundary, readCollaborationSpawnResult,
  useCollaborationFeatureNavigation, useCollaborationFeatureState,
} from '../CollaborationFeatureBoundary.js';
import type { DesignChatRuntime } from './DesignChatHost.js';

type AgentPanel = { parentId: string; childId?: string; name?: string };

/** Keep agent output reachable when the completed work timeline is collapsed. */
export function DesignTurnAgents({ segments }: { segments: readonly RuntimeMessage[] }) {
  const parentId = useChatThreadId();
  const childIds = useMemo(() => {
    const ids = new Set<string>();
    for (const segment of segments) {
      for (const run of segment.toolRuns ?? []) {
        if (run.plugin || run.status !== 'success' || (run.name !== 'spawn_agent' && run.name !== 'resume_agent')) continue;
        const result = readCollaborationSpawnResult(run.data);
        if (result?.parentThreadId === parentId) ids.add(result.childThreadId);
      }
    }
    return ids;
  }, [segments, parentId]);
  return parentId && childIds.size ? <AgentShortcut parentId={parentId} childIds={childIds} /> : null;
}

function AgentShortcut({ parentId, childIds }: { parentId: string; childIds: ReadonlySet<string> }) {
  const { t } = useI18n();
  const navigation = useCollaborationFeatureNavigation();
  const { state } = useCollaborationFeatureState(parentId);
  const tasks = state.tasks.filter((task) => childIds.has(task.childThreadId));
  if (!navigation || !tasks.length) return null;
  const single = tasks.length === 1 ? tasks[0] : undefined;
  const title = single ? `${t('feature.collaboration.panel.label')} · ${single.identity.displayName}` : t('feature.collaboration.overview.tasks');
  return (
    <ActionTooltip placement="top" title={title}>
      <Button type="button" variant="ghost" aria-label={title}
        onClick={() => single ? navigation.openTask(parentId, single) : navigation.openList(parentId)}>
        {single ? <CollaborationFeatureAvatar identity={single.identity} size={15} /> : <UsersRound size={14} aria-hidden="true" />}
      </Button>
    </ActionTooltip>
  );
}

/** Keep the parent transcript, composer and editor session mounted behind the child conversation. */
export function DesignChatAgents({ threadId, browsing, runtime, skills, plugins, onError, children }: {
  threadId: string | null;
  browsing: boolean;
  runtime: DesignChatRuntime;
  skills: RuntimeSkillSummary[];
  plugins: RuntimePluginSummary[];
  onError(message: string): void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const links = useMarkdownNavigation();
  const [panel, setPanel] = useState<AgentPanel>();
  const surface = useRef<HTMLElement>(null);
  const openList = useCallback((parentId: string) => setPanel({ parentId }), []);
  const openTask = useCallback((parentId: string, task: CollaborationTask) => {
    setPanel({ parentId, childId: task.childThreadId, name: task.identity.displayName });
  }, []);
  const close = () => setPanel(undefined);
  const visible = panel?.parentId === threadId;
  const sidebar = useContext(DesignChatPanelContext);
  const parentVisible = sidebar.visible && !browsing && !visible;
  useLayoutEffect(() => {
    if (!visible) return;
    const trigger = document.activeElement;
    surface.current?.focus({ preventScroll: true });
    return () => { if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true }); };
  }, [visible]);

  return (
    <CollaborationFeatureNavigationBoundary onOpenList={openList} onOpenTask={openTask}>
      <div className="design-chat-sidebar__body desktop-side-chat-panel">
        <ChatUserInputTarget.Provider value={parentVisible ? null : sidebar.questionHost ?? null}>
          {children}
        </ChatUserInputTarget.Provider>
        {visible && panel && (
          <aside ref={surface} className="desktop-subagent-panel" tabIndex={-1}
            aria-label={t(panel.childId ? 'feature.collaboration.panel.label' : 'feature.collaboration.overview.tasks')}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || event.defaultPrevented) return;
              event.stopPropagation();
              close();
            }}>
            {!panel.childId && (
              <header className="collaboration-task-directory__header sd-panel-toolbar">
                <h2 className="collaboration-task-directory__title">{t('feature.collaboration.overview.tasks')}</h2>
                <IconButton className="app-shell-icon-control sd-panel-toolbar__actions" label={t('feature.collaboration.panel.close')} onClick={close}>
                  <CloseIcon size={14} />
                </IconButton>
              </header>
            )}
            <SubagentPanelContent client={runtime.client} config={runtime.config} childThreadId={panel.childId ?? null}
              parentThreadId={panel.parentId} initialDisplayName={panel.name ?? ''} skills={skills} plugins={plugins}
              onError={onError} onClose={close} onOpenMarkdownWebLink={links.onOpenWebLink}
              onOpenInAppBrowser={links.onOpenInAppBrowser} onOpenWorkspaceFile={links.onOpenWorkspaceFile} workspaceRoot={links.workspaceRoot} />
          </aside>
        )}
      </div>
    </CollaborationFeatureNavigationBoundary>
  );
}
