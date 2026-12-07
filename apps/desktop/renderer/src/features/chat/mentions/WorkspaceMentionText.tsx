import { Fragment, memo } from 'react';
import { useMarkdownNavigation } from '../markdown/MarkdownNavigationProvider.js';
import { WorkspaceMentionLabel } from './WorkspaceMentionLabel.js';
import { parseWorkspaceMentionText } from './workspaceMentionParser.js';

export const WorkspaceMentionText = memo(function WorkspaceMentionText({ content }: { content: string }) {
  const { onOpenWorkspaceDirectory, onOpenWorkspaceFile } = useMarkdownNavigation();
  return (
    <>
      {parseWorkspaceMentionText(content).map((part) => (
        part.type === 'text' ? (
          <Fragment key={`text:${part.start}`}>{part.value}</Fragment>
        ) : (
          <WorkspaceMentionLabel
            key={`mention:${part.start}`}
            onOpen={part.entryType === 'directory' ? onOpenWorkspaceDirectory : onOpenWorkspaceFile}
            path={part.path}
            position={part.position}
            type={part.entryType}
          />
        )
      ))}
    </>
  );
});
