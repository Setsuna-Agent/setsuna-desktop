import type { WorkspaceEntry } from '@setsuna-desktop/contracts';
import { memo } from 'react';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { WorkspaceEntryIcon } from '../../workspace/WorkspaceEntryIcon.js';
import { ChatInlineReference } from '../references/ChatInlineReference.js';
import { workspaceLineLabel, type WorkspaceLinePosition } from './workspaceMentionParser.js';

type WorkspaceMentionLabelProps = {
  name?: string;
  onOpen?: (path: string, line?: number) => void;
  path: string;
  position?: WorkspaceLinePosition;
  type: WorkspaceEntry['type'];
};

export const WorkspaceMentionLabel = memo(function WorkspaceMentionLabel({
  name,
  onOpen,
  path,
  position,
  type,
}: WorkspaceMentionLabelProps) {
  const { t } = useI18n();
  const displayText = workspaceMentionDisplayText(name, path, type);
  const location = position ? workspaceLineLabel(position) : '';
  const title = location ? `${path}#${location}` : path;
  // Review line numbers belong to a diff side whose revision is not stored in the mention.
  const openInWorkspace = position?.side ? undefined : onOpen;
  return (
    <ChatInlineReference
      actionLabel={openInWorkspace
        ? t(type === 'directory' ? 'chat.mention.openDirectory' : 'chat.mention.openDefault', { path: title })
        : undefined}
      className="chat-workspace-mention"
      icon={<WorkspaceEntryIcon path={path} type={type} />}
      label={location ? `${displayText}:${location}` : displayText}
      onActivate={openInWorkspace ? () => position ? openInWorkspace(path, position.line) : openInWorkspace(path) : undefined}
      title={title}
    />
  );
});

function workspaceMentionDisplayText(name: string | undefined, path: string, type: WorkspaceEntry['type']): string {
  const fallback = path.split(/[\\/]/u).filter(Boolean).pop() || path;
  const displayName = name?.trim() || fallback;
  return type === 'directory' ? displayName.replace(/\/$/u, '') : displayName;
}
