import { resolveWorkspaceFileReference, type WorkspaceProject } from '@setsuna-desktop/contracts';
import { useCallback } from 'react';
import { resolveWorkspaceApp } from '@setsuna-desktop/feature-workspace-apps/contracts';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import type { DesktopWorkspaceApp } from '../model.js';

export function useWorkspaceFileActions(
  activeProject: WorkspaceProject | null | undefined,
  workspaceApps: DesktopWorkspaceApp[],
  selectedWorkspaceApp: DesktopWorkspaceApp | null,
  onSelectWorkspaceApp: (appId: string) => void,
  setError: (message: string | null) => void,
) {
  const { t } = useI18n();
  const openFileWithWorkspaceApp = useCallback(
    async (appId: string, filePath?: string | null, line?: number, rootId?: string) => {
      if (!activeProject?.path) return;
      if (!workspaceApps.some((app) => app.id === appId)) {
        setError(t('workspace.panels.appUnavailable'));
        return;
      }
      try {
        const api = window.setsunaDesktop?.workspaceApps;
        if (!api) throw new Error(t('workspace.panels.externalOpenUnsupported'));
        const target = resolveFileTarget(activeProject, filePath ?? '.', rootId);
        // Remember the choice before launching so native completion order cannot override it.
        onSelectWorkspaceApp(appId);
        await api.open(target.root.path, appId, filePath == null ? null : target.path, line ?? null);
      } catch (unknownError) {
        setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
      }
    },
    [activeProject, onSelectWorkspaceApp, setError, t, workspaceApps],
  );

  const openFileInWorkspaceApp = useCallback(
    async (filePath?: string | null, line?: number) => {
      const app = resolveWorkspaceApp(workspaceApps, selectedWorkspaceApp, filePath);
      if (!app) return;
      await openFileWithWorkspaceApp(app.id, filePath, line);
    },
    [openFileWithWorkspaceApp, selectedWorkspaceApp, workspaceApps],
  );

  const copyWorkspaceFilePath = useCallback(async (filePath: string, rootId?: string) => {
    if (!activeProject?.path) return;
    const api = window.setsunaDesktop?.desktop;
    if (!api) {
      setError(t('workspace.panels.copyPathUnsupported'));
      return;
    }
    try {
      const target = resolveFileTarget(activeProject, filePath, rootId);
      const result = await api.copyWorkspaceFilePath(target.root.path, target.path);
      if (!result.ok) setError(result.error);
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    }
  }, [activeProject, setError, t]);

  const openWorkspaceDirectory = useCallback(async (directoryPath: string) => {
    if (!activeProject?.path) return;
    const openDirectory = window.setsunaDesktop?.desktop?.openWorkspaceDirectory;
    if (!openDirectory) {
      setError(t('chat.mention.openDirectoryUnsupported'));
      return;
    }
    try {
      const target = resolveFileTarget(activeProject, directoryPath);
      const result = await openDirectory(target.root.path, target.path);
      if (!result.ok) setError(result.error);
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    }
  }, [activeProject, setError, t]);

  const revealWorkspaceFile = useCallback(async (filePath: string, rootId?: string) => {
    if (!activeProject?.path) return;
    const api = window.setsunaDesktop?.desktop;
    if (!api) {
      setError(t('workspace.panels.revealUnsupported'));
      return;
    }
    try {
      const target = resolveFileTarget(activeProject, filePath, rootId);
      const result = await api.revealWorkspaceFile(target.root.path, target.path);
      if (!result.ok) setError(result.error);
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    }
  }, [activeProject, setError, t]);

  return { copyWorkspaceFilePath, openFileInWorkspaceApp, openFileWithWorkspaceApp, openWorkspaceDirectory, revealWorkspaceFile };
}

function resolveFileTarget(project: WorkspaceProject, filePath: string, rootId?: string) {
  // Native bridges accept a trusted root and a relative path, even when UI routing uses absolute references.
  const target = resolveWorkspaceFileReference(project, filePath, rootId);
  if (!target) throw new Error('File path must stay inside the workspace.');
  return target;
}
