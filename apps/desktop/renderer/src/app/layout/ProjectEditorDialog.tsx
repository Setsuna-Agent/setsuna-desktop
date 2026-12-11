import { Button, ConfirmDialogTrigger, Dialog, IconButton, TextField, ToastNotice, Tooltip } from '@setsuna-desktop/renderer-ui';
import {
  WORKSPACE_PROJECT_NAME_MAX_CHARS,
  canFollowWorkspaceConversationDefaults,
  workspaceProjectRoots,
  workspaceRootName,
  type DesktopRuntimeClient,
  type WorkspaceProjectRoot,
  type UpdateWorkspaceProjectInput,
  type WorkspaceProject,
  type WorkspaceProjectIcon,
  type WorkspaceConversationDefaults,
} from '@setsuna-desktop/contracts';
import { Folder, FolderPlus, Star, TriangleAlert, X } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { useProjectRootAvailability } from '../../features/workspace/hooks/useProjectRootAvailability.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { ProjectConversationDefaultsFields } from './project-defaults/ProjectConversationDefaultsFields.js';
import { ProjectIconPicker } from './ProjectIconPicker.js';

type ProjectEditorDialogProps = {
  project: WorkspaceProject | null;
  projects?: readonly WorkspaceProject[];
  listUnavailableRootIds: DesktopRuntimeClient['listUnavailableProjectRootIds'];
  onClose: () => void;
  onRemove: (project: WorkspaceProject) => Promise<boolean>;
  onSave: (input: UpdateWorkspaceProjectInput) => Promise<boolean>;
};

export function ProjectEditorDialog({
  project,
  projects = [],
  listUnavailableRootIds,
  onClose,
  onRemove,
  onSave,
}: ProjectEditorDialogProps) {
  const { t } = useI18n();
  const formId = useId();
  const nameId = `${formId}-name`;
  const directoriesId = `${formId}-directories`;
  const [name, setName] = useState(project?.name ?? '');
  const [icon, setIcon] = useState<WorkspaceProjectIcon | null>(project?.icon ?? null);
  const savedRoots = workspaceProjectRoots(project);
  const [roots, setRoots] = useState<WorkspaceProjectRoot[]>(savedRoots);
  const [conversationDefaults, setConversationDefaults] = useState<WorkspaceConversationDefaults>(project?.conversationDefaults ?? {});
  const validDefaults = conversationDefaults.sourceProjectId === undefined
    || canFollowWorkspaceConversationDefaults(project?.id, conversationDefaults.sourceProjectId, projects);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootStatus = useProjectRootAvailability(savedRoots.length ? project?.id : undefined, listUnavailableRootIds);
  const feedback = error ?? (rootStatus.failed ? t('sidebar.projectDirectoryCheckFailed') : null);

  const chooseDirectory = async () => {
    const selectDirectory = window.setsunaDesktop?.desktop?.selectDirectory;
    if (!selectDirectory) {
      setError(t('sidebar.directoryPickerUnavailable'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const selectedPath = await selectDirectory({ title: t('sidebar.projectDirectoryPickerTitle') });
      if (!selectedPath) return;
      setRoots((current) => current.some((root) => root.path === selectedPath) ? current
        : [...current, { id: `root_${crypto.randomUUID().replaceAll('-', '')}`, path: selectedPath }]);
      setName((current) => current.trim() ? current : directoryName(selectedPath));
    } catch (unknownError) {
      setError(errorMessage(unknownError));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !name.trim() || !validDefaults) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await onSave({ name: name.trim(), roots, icon, conversationDefaults });
      if (saved) onClose();
      else setBusy(false);
    } catch (unknownError) {
      setError(errorMessage(unknownError));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!project || busy) return;
    setBusy(true);
    setError(null);
    try {
      const removed = await onRemove(project);
      if (removed) onClose();
      else setBusy(false);
    } catch (unknownError) {
      setError(errorMessage(unknownError));
      setBusy(false);
    }
  };

  const footer = (
    <>
      {project ? (
        <ConfirmDialogTrigger title={t('sidebar.removeProjectTitle', { project: project.name })}
          confirmLabel={t('sidebar.removeProject')} cancelLabel={t('common.cancel')}
          danger disabled={busy} onConfirm={remove}>
          <Button className="desktop-project-editor__remove" disabled={busy} variant="danger">{t('sidebar.removeProject')}</Button>
        </ConfirmDialogTrigger>
      ) : null}
      <Button disabled={busy} type="button" variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
      <Button disabled={busy || !name.trim() || !validDefaults} form={formId} type="submit" variant="primary">{t('common.save')}</Button>
    </>
  );

  return (
    <Dialog title={t(project ? 'sidebar.editProject' : 'sidebar.createProject')}
      className="desktop-project-editor"
      width={560} footer={footer} dismissible={!busy} onClose={onClose}>
      <form id={formId} className="sd-form-stack" aria-busy={busy} onSubmit={(event) => void submit(event)}>
        <div className="desktop-project-editor__identity">
          <ProjectIconPicker value={icon} disabled={busy} onChange={setIcon} />
          <div className="sd-form-field">
            <label className="sd-form-label" htmlFor={nameId}>{t('sidebar.projectName')}</label>
            <TextField id={nameId} autoFocus required disabled={busy} maxLength={WORKSPACE_PROJECT_NAME_MAX_CHARS}
              value={name} placeholder={t('sidebar.projectNamePlaceholder')} onChange={(event) => setName(event.currentTarget.value)} />
          </div>
        </div>

        <div className="sd-form-field" role="group" aria-labelledby={directoriesId}>
          <div className="desktop-project-editor__section-header">
            <span id={directoriesId} className="sd-form-label">{t('sidebar.projectDirectory')}</span>
            <Button size="small" disabled={busy} onClick={() => void chooseDirectory()} icon={<FolderPlus size={14} aria-hidden="true" />}>
              {t('sidebar.addProjectDirectory')}
            </Button>
          </div>
          {roots.length > 0 ? <ul className="desktop-project-editor__directories">
            {roots.map((root, index) => (
              <li className="desktop-project-editor__directory-row" key={root.id}>
                {rootStatus.unavailableRootIds.has(root.id)
                  ? <UnavailableDirectoryIcon label={t('sidebar.projectDirectoryUnavailable', { path: root.path })} />
                  : <Folder size={15} aria-hidden="true" />}
                <span className="desktop-project-editor__directory-name" title={root.path}>{workspaceRootName(root)}</span>
                {index === 0 ? <span className="desktop-project-editor__primary">{t('sidebar.primaryDirectory')}</span> : (
                  <IconButton label={t('sidebar.makePrimaryDirectory')} disabled={busy}
                    onClick={() => setRoots((current) => [root, ...current.filter((item) => item.id !== root.id)])}>
                    <Star size={14} />
                  </IconButton>
                )}
                <IconButton label={t('sidebar.unbindProjectDirectory')} disabled={busy}
                  onClick={() => setRoots((current) => current.filter((item) => item.id !== root.id))}>
                  <X size={14} />
                </IconButton>
              </li>
            ))}
          </ul> : null}
        </div>

        <ProjectConversationDefaultsFields value={conversationDefaults} projects={projects} projectId={project?.id}
          disabled={busy} onChange={setConversationDefaults} />
        {feedback ? <ToastNotice message={feedback} /> : null}
      </form>
    </Dialog>
  );
}

function UnavailableDirectoryIcon({ label }: { label: string }) {
  return <Tooltip title={label}>
    <span className="desktop-project-editor__directory-warning" role="img" aria-label={label} tabIndex={0}>
      <TriangleAlert size={15} aria-hidden="true" />
    </span>
  </Tooltip>;
}

function directoryName(directoryPath: string): string {
  return directoryPath.replace(/[\\/]+$/u, '').split(/[\\/]/u).at(-1) ?? directoryPath;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
