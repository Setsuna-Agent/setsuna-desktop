import {
  getDocumentPreviewFormat, WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES, workspaceFileKey, workspaceTarget,
  type WorkspaceFileRead, type WorkspaceFileTarget,
} from '@setsuna-desktop/contracts';
import { useToast } from '../../../app/providers/ToastProvider.js';
import { createDesktopRuntimeClient } from '../../../services/runtime-client/client.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { copyTextToClipboard } from '../../../shared/lib/clipboard.js';
import { isWorkspaceImagePath } from '../media/workspaceImageClipboard.js';
import type { WorkspaceFileDraftState } from './useWorkspaceFileDraft.js';
import { useWorkspaceImageCopy } from './useWorkspaceImageCopy.js';

export type WorkspaceFileCopyActions = {
  file(): void;
  content?: () => void;
  image?: () => void;
};

export function useWorkspaceFileCopy(draft: WorkspaceFileDraftState, preview: WorkspaceFileRead | null) {
  const { t } = useI18n();
  const toast = useToast();
  const copyImage = useWorkspaceImageCopy();

  // Capture the right-clicked document, including an inactive tab's unsaved (possibly empty) draft.
  return (target: WorkspaceFileTarget): WorkspaceFileCopyActions => {
    const { path, projectId, rootId } = target;
    const workspace = workspaceTarget(projectId, rootId);
    const file = preview && workspaceFileKey(preview) === workspaceFileKey(target) ? preview : null;
    const draftText = draft.getDraftContent(target);
    const format = getDocumentPreviewFormat(path);
    const image = file?.preview?.kind === 'image' ? file.preview : null;
    const imagePath = isWorkspaceImagePath(path);
    const canCopyText = file?.preview ? file.preview.kind === 'text'
      : !imagePath && (!format || format === 'csv') && !/\.mp4$/iu.test(path);

    const copyContent = async () => {
      try {
        let text = draftText ?? (file && !file.truncated ? file.content : undefined);
        if (text === undefined) {
          if (file && file.size > WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES) {
            toast.error(t('workspace.fileMenu.contentUnavailable'));
            return;
          }
          // Read on demand without selecting the tab or replacing the editor's current preview.
          const read = await createDesktopRuntimeClient().readProjectFileForEdit(workspace, path);
          if (read.truncated || (read.preview && read.preview.kind !== 'text')) {
            toast.error(t('workspace.fileMenu.contentUnavailable'));
            return;
          }
          text = read.content;
        }
        await copyTextToClipboard(text);
      } catch {
        toast.error(t('workspace.fileMenu.copyContentFailed'));
      }
    };

    return {
      file: async () => {
        try {
          const result = await window.setsunaDesktop?.desktop.copyWorkspaceFile({ projectId, rootId, path });
          if (!result?.ok) toast.error(t('workspace.fileMenu.copyFileFailed'));
        } catch {
          toast.error(t('workspace.fileMenu.copyFileFailed'));
        }
      },
      content: draftText !== undefined || canCopyText ? copyContent : undefined,
      image: image ? () => copyImage({ filePath: path, dataUrl: `data:${image.mimeType};base64,${image.base64}` })
        : !file && imagePath ? () => copyImage({ filePath: path, workspace }) : undefined,
    };
  };
}
