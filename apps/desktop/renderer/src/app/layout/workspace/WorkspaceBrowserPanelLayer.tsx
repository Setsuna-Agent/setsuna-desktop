import { useCallback, useMemo, type ComponentProps } from 'react';
import type { RuntimeThreadSummary } from '@setsuna-desktop/contracts';
import type { BrowserPanelMetadataPatch } from '@setsuna-desktop/feature-browser/contracts';
import { workspacePanelSlot } from '@setsuna-desktop/renderer-contracts/workspace';
import { BrowserWorkspaceFeatureBoundary, type BrowserNotify, type BrowserWorkspacePanelHost } from '../../../composition/BrowserWorkspaceFeatureBoundary.js';
import { useWorkspaceBrowserComposers } from '../../../features/workspace/WorkspaceBrowserComposers.js';
import { WorkspaceResizeHandle } from '../../../features/workspace/WorkspaceResizeHandle.js';
import type { DesktopBrowserPanelInstance, DesktopWorkspacePanelsState } from '../../../features/workspace/hooks/useDesktopWorkspacePanels.js';
import { desktopWorkspacePanelTargetContext } from '../../../features/workspace/hooks/useDesktopWorkspacePanelSession.js';
import { RendererOwnedKeyedSlot } from '../../../kernel/renderer-plugins/RendererKernelProvider.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { useKeyboardShortcuts } from '../../../shared/shortcuts/KeyboardShortcutsProvider.js';
import { SelectField } from '../../../shared/ui/primitives.js';
import { useToast } from '../../providers/ToastProvider.js';
import { FloatingWorkspacePanelSlot } from '../FloatingWorkspacePanelSlot.js';

/** Keep a single native guest per tab across all shell routes and draft-to-thread claims. */
export function WorkspaceBrowserPanelLayer({ instances, threads, currentThread, conversationVisible, resize, updatePanel }: {
  conversationVisible: boolean;
  instances: readonly DesktopBrowserPanelInstance[];
  threads: readonly Pick<RuntimeThreadSummary, 'id' | 'projectId'>[];
  currentThread: Pick<RuntimeThreadSummary, 'id' | 'projectId'> | null;
  resize: ComponentProps<typeof WorkspaceResizeHandle>;
  updatePanel: DesktopWorkspacePanelsState['updateBrowserPanel'];
}) {
  const { t } = useI18n();
  const toast = useToast();
  const { bindingsFor } = useKeyboardShortcuts();
  const composers = useWorkspaceBrowserComposers();
  const notify = useCallback<BrowserNotify>((tone, message) => toast.show(message, { tone }), [toast]);
  const id = currentThread?.id;
  const projectId = currentThread?.projectId;
  const projects = useMemo(() => {
    const map = new Map(threads.map(thread => [thread.id, thread.projectId]));
    if (id) map.set(id, projectId);
    return map;
  }, [threads, id, projectId]);
  const byId = useMemo(() => new Map(instances.map(({ active, panel, placement, targetIdentity }) => {
    const target = desktopWorkspacePanelTargetContext(targetIdentity, projects);
    return [panel.id, {
      active: active && conversationVisible, panel, placement, target, owner: panel.browserOwnerThreadId ?? target.threadId,
      update: (panelId: string, patch: BrowserPanelMetadataPatch) => updatePanel(targetIdentity, panelId, patch),
    }];
  })), [conversationVisible, instances, projects, updatePanel]);
  const host = useMemo<BrowserWorkspacePanelHost>(() => ({
    bridge: window.setsunaDesktop?.browser ?? null, notify, selectField: SelectField,
    openExternal: url => { void window.setsunaDesktop?.links.openExternal(url); },
    reloadShortcutBindings: { hard: bindingsFor('browser.hardReload')[0] ?? null, normal: bindingsFor('browser.reload')[0] ?? null },
    resolveBinding: id => {
      const binding = byId.get(id);
      if (!binding) return null;
      return { panel: binding.panel, resizeHandle: <WorkspaceResizeHandle {...resize} />,
        onPanelMetadataChange: binding.update,
        ...(binding.active ? composers.get(binding.owner) : undefined) };
    },
  }), [bindingsFor, byId, composers, notify, resize]);
  return <BrowserWorkspaceFeatureBoundary host={host}>{Array.from(byId.values(), ({ active, panel, placement, target, owner }) => {
    const visible = active && composers.has(target.threadId);
    return <FloatingWorkspacePanelSlot key={panel.id} hidden={!visible} keepRenderingWhenHidden placement={placement}>
      <RendererOwnedKeyedSlot entryKey="browser" instanceKey={panel.id} slot={workspacePanelSlot} props={{
        panelId: panel.id, panelType: 'browser', placement, projectId: target.projectId, surfaceInstanceId: panel.id,
        threadId: owner, translate: t, visible, renderDefault: () => null,
      }} />
    </FloatingWorkspacePanelSlot>;
  })}</BrowserWorkspaceFeatureBoundary>;
}
