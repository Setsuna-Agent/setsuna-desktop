import type { MenuItem, MenuProps } from '@setsuna-desktop/renderer-ui';
import type { WorkspaceEntry } from '@setsuna-desktop/contracts';
import { resolveWorkspaceApp } from '@setsuna-desktop/feature-workspace-apps/contracts';
import { Code2, Copy, FilePlus2, FileText, Files, FolderOpen, FolderPlus, MessageSquare, PanelRightOpen, Pencil, Trash2 } from 'lucide-react';
import { useRef, type MouseEvent } from 'react';
import type { SourceLineRange } from '../../shared/code/fileLineSelection.js';
import { translate, useI18n, type Translate } from '../../shared/i18n/I18nProvider.js';
import type { TextContextMenuTarget } from '../../shared/lib/textContextMenu.js';
import { TextEditingPointMenu } from '../../shared/ui/TextEditingPointMenu.js';
import { WorkspaceAppGlyph, workspaceOpenWithMenu } from '../../composition/workspace-apps-feature-adapter.js';
import type { DesktopWorkspaceApp } from './model.js';
import { workspaceEntryParent } from './workspaceEntryPaths.js';
import type { WorkspaceFileCopyActions } from './hooks/useWorkspaceFileCopy.js';

export type WorkspaceFileContextTarget = {
  filePath: string;
  /** Identifies the exact originating control, including repeated references to one file. */
  triggerId?: string;
  copy?: WorkspaceFileCopyActions;
  line?: number;
  selectedLines?: SourceLineRange;
  type?: WorkspaceEntry['type'];
  textTarget?: TextContextMenuTarget | null;
  x: number;
  y: number;
};

export type WorkspaceSourceContextMenuHandler = (event: MouseEvent<HTMLElement>, selectedLines?: SourceLineRange) => void;

const defaultTranslate: Translate = (key, params) => translate('zh-CN', key, params);

type WorkspaceFileMenuOptions = {
  openOnly?: boolean;
  selectedWorkspaceApp: DesktopWorkspaceApp | null;
  workspaceApps: DesktopWorkspaceApp[];
  onAddToConversation?: (filePath: string, type: WorkspaceEntry['type'], selectedLines?: SourceLineRange) => void;
  onCopyPath: (filePath: string) => void;
  onCreateEntry?: (parentPath: string, type: WorkspaceEntry['type']) => void;
  onRenameEntry?: (entryPath: string, type: WorkspaceEntry['type']) => void;
  onDeleteEntry?: (entryPath: string) => void;
  entryActionsDisabled?: boolean;
  onOpenWithApp: (appId: string, filePath: string, line?: number) => void;
  onOpenProjectFile?: (filePath: string, line?: number) => void;
  onReveal: (filePath: string) => void;
};

export function WorkspaceFileContextMenu({ target, onClose, ...options }: WorkspaceFileMenuOptions & {
  target: WorkspaceFileContextTarget | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const latestTarget = useRef(target);
  // Keep the closing request until another right-click invalidates its focus callback.
  if (target) latestTarget.current = target;
  if (!target) return null;
  return <TextEditingPointMenu key={`${target.filePath}:${target.x}:${target.y}`} x={target.x} y={target.y}
    textTarget={target.textTarget} isCurrent={() => latestTarget.current === target}
    menu={workspaceFileMenu(target, options, t)} onClose={onClose} />;
}

export function workspaceFileMenu(
  target: Pick<WorkspaceFileContextTarget, 'filePath' | 'line' | 'selectedLines' | 'type' | 'copy'>,
  {
    openOnly, selectedWorkspaceApp: preferredApp, workspaceApps, onAddToConversation, onCopyPath,
    onCreateEntry, onRenameEntry, onDeleteEntry, entryActionsDisabled, onOpenWithApp, onOpenProjectFile, onReveal,
  }: WorkspaceFileMenuOptions,
  t: Translate,
): MenuProps {
  const directory = target.type === 'directory';
  const selectedWorkspaceApp = resolveWorkspaceApp(workspaceApps, preferredApp, directory ? null : target.filePath);
  const workspaceRoot = directory && !target.filePath;
  const copy = directory ? undefined : target.copy;
  const selectedLines = target.selectedLines;
  const openItems: MenuItem[] = directory ? [] : [
    ...(onOpenProjectFile ? [{
      key: 'open-tab',
      label: t('workspace.fileMenu.openInNewTab'),
      icon: <PanelRightOpen size={14} />,
      onClick: () => onOpenProjectFile(target.filePath, target.line),
    }] : []),
    ...(selectedWorkspaceApp || !onOpenProjectFile ? [{
      key: 'open',
      label: selectedWorkspaceApp ? openInAppLabel(selectedWorkspaceApp, target.line, t) : t('workspace.fileMenu.noApp'),
      icon: selectedWorkspaceApp ? <WorkspaceAppGlyph app={selectedWorkspaceApp} /> : <Code2 size={14} />,
      disabled: !selectedWorkspaceApp,
      onClick: () => {
        if (selectedWorkspaceApp) onOpenWithApp(selectedWorkspaceApp.id, target.filePath, target.line);
      },
    }] : []),
    workspaceOpenWithMenu({
      label: t('workspace.fileMenu.openWith'), apps: workspaceApps, filePath: target.filePath,
      onOpen: (appId) => onOpenWithApp(appId, target.filePath, target.line),
    }),
  ];
  const items: MenuProps['items'] = openOnly ? openItems : [
    ...(onCreateEntry ? [
      { key: 'new-file', label: t('workspace.fileMenu.newFile'), icon: <FilePlus2 size={14} />, disabled: entryActionsDisabled,
        onClick: () => onCreateEntry(directory ? target.filePath : workspaceEntryParent(target.filePath), 'file') },
      { key: 'new-folder', label: t('workspace.fileMenu.newFolder'), icon: <FolderPlus size={14} />, disabled: entryActionsDisabled,
        onClick: () => onCreateEntry(directory ? target.filePath : workspaceEntryParent(target.filePath), 'directory') },
      ...(!workspaceRoot ? [{ type: 'divider' as const }] : []),
    ] : []),
    ...(onRenameEntry && target.filePath ? [
      { key: 'rename', label: t('workspace.fileMenu.rename'), icon: <Pencil size={14} />, disabled: entryActionsDisabled,
        onClick: () => onRenameEntry(target.filePath, target.type ?? 'file') },
      { type: 'divider' as const },
    ] : []),
    ...(!directory ? [
      ...openItems,
      { type: 'divider' as const },
    ] : []),
    copy?.image ? { key: 'copy-image', label: t('workspace.fileMenu.copyImage'), icon: <Copy size={14} />, onClick: copy.image } : null,
    copy?.content ? { key: 'copy-content', label: t('workspace.fileMenu.copyContent'), icon: <FileText size={14} />, onClick: copy.content } : null,
    copy ? { key: 'copy-file', label: t('workspace.fileMenu.copyFile'), icon: <Files size={14} />, onClick: copy.file } : null,
    ...(!workspaceRoot ? [
      { key: 'copy', label: t(directory ? 'workspace.fileMenu.copyDirectoryPath' : 'workspace.fileMenu.copyPath'), icon: <Copy size={14} />, onClick: () => onCopyPath(target.filePath) },
      { key: 'reveal', label: workspaceFileRevealLabel(window.setsunaDesktop?.desktop.platform, t), icon: <FolderOpen size={14} />, onClick: () => onReveal(target.filePath) },
      onAddToConversation ? { key: 'add', label: t('workspace.fileMenu.addToChat'), icon: <MessageSquare size={14} />,
        extra: selectedLines && <span className="sd-menu__extra">{selectedLines.endLine
          ? t('workspace.fileMenu.selectedLineRange', { line: selectedLines.line, endLine: selectedLines.endLine })
          : t('workspace.fileMenu.selectedLine', { line: selectedLines.line })}</span>,
        onClick: () => onAddToConversation(target.filePath, target.type ?? 'file', selectedLines) } : null,
    ] : []),
    ...(onDeleteEntry && !workspaceRoot ? [
      { type: 'divider' as const },
      { key: 'delete', label: t('workspace.fileMenu.delete'), icon: <Trash2 size={14} />, danger: true,
        disabled: entryActionsDisabled, onClick: () => onDeleteEntry(target.filePath) },
    ] : []),
  ];
  return { items, selectedKeys: selectedWorkspaceApp ? [selectedWorkspaceApp.id] : [] };
}

export function workspaceFileRevealLabel(platform?: string, t: Translate = defaultTranslate): string {
  if (platform === 'darwin') return t('workspace.fileMenu.reveal.finder');
  if (platform === 'win32') return t('workspace.fileMenu.reveal.explorer');
  return t('workspace.fileMenu.reveal.folder');
}

function openInAppLabel(app: DesktopWorkspaceApp, line: number | undefined, t: Translate): string {
  const supportsLine = ['cursor', 'intellij-idea', 'pycharm', 'trae', 'vscode', 'webstorm'].includes(app.id);
  return line && supportsLine
    ? t('workspace.fileMenu.openLineInApp', { app: app.label, line })
    : t('workspace.fileMenu.openInApp', { app: app.label });
}
