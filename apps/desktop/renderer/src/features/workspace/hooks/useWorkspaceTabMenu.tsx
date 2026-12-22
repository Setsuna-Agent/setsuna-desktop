import { workspaceProjectRoots } from '@setsuna-desktop/contracts';
import { pullRequestFromPanelId, pullRequestUrl } from '@setsuna-desktop/feature-pull-requests/contracts';
import type { MenuItem } from '@setsuna-desktop/renderer-ui';
import { Copy, FolderOpen, Globe2, MessageSquarePlus, SquareTerminal } from 'lucide-react';
import { useToast } from '../../../app/providers/ToastProvider.js';
import { workspaceOpenWithMenu } from '../../../composition/workspace-apps-feature-adapter.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { copyTextToClipboard } from '../../../shared/lib/clipboard.js';
import { webLinkMenuItems } from '../../../shared/ui/webLinkMenuItems.js';
import type { PanelTabMenu } from '../PanelTabContextMenu.js';
import { workspaceFileMenu } from '../WorkspaceFileContextMenu.js';
import type { DesktopWorkspacePanelsState } from './useDesktopWorkspacePanels.js';
import type { ProjectWorkspaceState } from './useProjectWorkspace.js';
import { useWorkspaceFileCopy } from './useWorkspaceFileCopy.js';

export function useWorkspaceTabMenu(workspace: ProjectWorkspaceState, panels: DesktopWorkspacePanelsState): PanelTabMenu {
  const { t } = useI18n();
  const toast = useToast();
  const fileCopyActions = useWorkspaceFileCopy(workspace.fileDraft, workspace.filePreview);
  const project = workspace.project;

  return (panel) => {
    const newBrowser: MenuItem = {
      key: 'new-browser', label: t('workspace.panel.newTab'), icon: <Globe2 size={14} />,
      onClick: () => panels.openBrowserPanel(),
    };
    if (panel.type === 'browser') {
      const url = panel.browser?.url;
      return { items: url && /^https?:\/\//iu.test(url) && URL.canParse(url)
        ? webLinkMenuItems(url, t, panels.openBrowserPanel, t('workspace.fileMenu.openInNewTab'))
        : [newBrowser] };
    }
    if (panel.type === 'pull-request') {
      const pr = pullRequestFromPanelId(panel.id);
      return { items: pr ? webLinkMenuItems(pullRequestUrl(pr), t, panels.openBrowserPanel) : [] };
    }
    if (panel.type === 'chat') {
      return { items: [{ key: 'new-chat', label: t('workspace.panel.newSideChat'), icon: <MessageSquarePlus size={14} />,
        onClick: () => panels.openDesktopPanel('side', 'chat') }] };
    }

    const design = panel.type === 'design' ? panel.design?.ref : undefined;
    const roots = workspaceProjectRoots(project);
    const rootId = design?.rootId ?? panel.rootId;
    const root = rootId ? roots.find((entry) => entry.id === rootId) : roots[0];
    const filePath = panel.type === 'file' ? panel.filePath
      : project && design?.projectId === project.id ? design.path : undefined;
    if (filePath && project && root) {
      return workspaceFileMenu({
        filePath, copy: fileCopyActions({ projectId: project.id, rootId: root.id, path: filePath }),
      }, {
        selectedWorkspaceApp: panels.selectedWorkspaceApp, workspaceApps: panels.workspaceApps,
        onCopyPath: (path) => panels.copyWorkspaceFilePath(path, root.id),
        onOpenWithApp: (id, path) => panels.openFileWithWorkspaceApp(id, path, undefined, root.id),
        onReveal: (path) => panels.revealWorkspaceFile(path, root.id),
      }, t);
    }

    const newTerminal: MenuItem = {
      key: 'new-terminal', label: t('workspace.panel.newTerminal'), icon: <SquareTerminal size={14} />,
      onClick: () => panels.openDesktopPanel('side', 'terminal', root?.id),
    };
    if (panel.type === 'overview') return { items: [newBrowser, newTerminal] };
    if (!['files', 'terminal', 'review', 'changes', 'commit-message'].includes(panel.type)) return {};
    if (!root) return { items: panel.type === 'terminal' ? [newTerminal] : [] };

    return { items: [
      panel.type !== 'files' && { key: 'open-files', label: t('shortcuts.command.openFiles'), icon: <FolderOpen size={14} />,
        onClick: () => panels.openFilesPanelForRoot(root.id) },
      newTerminal,
      workspaceOpenWithMenu({
        label: t('workspace.fileMenu.openWith'), apps: panels.workspaceApps,
        onOpen: (appId) => panels.openFileWithWorkspaceApp(appId, null, undefined, root.id),
      }),
      { key: 'copy-folder', label: t('workspace.fileMenu.copyDirectoryPath'), icon: <Copy size={14} />,
        onClick: () => void copyTextToClipboard(root.path).catch(() => toast.error(t('workspace.panels.copyPathUnsupported'))) },
    ] };
  };
}
