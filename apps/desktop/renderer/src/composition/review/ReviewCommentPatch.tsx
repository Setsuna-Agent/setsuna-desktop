import type { DiffLineAnnotation, FileDiffProps } from '@pierre/diffs/react';
import { resolveWorkspaceFileReference } from '@setsuna-desktop/contracts';
import type { ReviewCodePatchViewProps } from '@setsuna-desktop/feature-review/renderer/host';
import { shellSidebarAvatarSlot } from '@setsuna-desktop/renderer-contracts/shell';
import { CircleUserRound, Plus } from 'lucide-react';
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { InlineChatInput } from '../../features/chat/composer/inline/InlineChatInput.js';
import { workspaceLineMention } from '../../features/chat/mentions/workspaceMentionParser.js';
import { RendererOwnedSingleSlot } from '../../kernel/renderer-plugins/RendererKernelProvider.js';
import { CodePatchView } from '../../shared/code/PierreCode.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { ReviewCommentChatContext, type ReviewCommentChat } from './ReviewCommentChatContext.js';
import './review-line-comment.css';

type ReviewCommentPaths = NonNullable<ReviewCodePatchViewProps['commentPaths']>;
type ReviewLine = Pick<DiffLineAnnotation<ReactNode>, 'side' | 'lineNumber'>;

export function ReviewCommentPatch({ commentPaths, ...patch }: ReviewCodePatchViewProps) {
  const chat = useContext(ReviewCommentChatContext);
  if (!chat || !commentPaths) return <CodePatchView {...patch} />;
  return <CommentablePatch key={`${chat.identity}\0${commentPaths.workspaceRoot}\0${commentPaths.before}\0${commentPaths.after}`}
    chat={chat} paths={commentPaths} {...patch} />;
}

function CommentablePatch({ chat, paths, retainSnapshot, ...patch }:
  ReviewCodePatchViewProps & { chat: ReviewCommentChat; paths: ReviewCommentPaths }) {
  const { t } = useI18n();
  // Pierre keys annotation slots by their index. New findings must not remount an open editor and release its uploads.
  const [draft, setDraft] = useState<{ line: ReviewLine; annotations: typeof patch.lineAnnotations } | null>(null);
  const lineAnnotations = draft ? draft.annotations : patch.lineAnnotations;
  useEffect(() => {
    if (draft) return retainSnapshot?.();
  }, [draft, retainSnapshot]);
  const gutter: NonNullable<FileDiffProps<ReactNode>['renderGutterUtility']> = (getHoveredLine) => {
    const open = () => {
      const target = getHoveredLine();
      if (target) setDraft({ line: target, annotations: lineAnnotations });
    };
    return <button type="button" className="review-line-comment-add" aria-label={t('code.comment.add')} onClick={open}>
      <Plus size={14} strokeWidth={2.5} aria-hidden="true" />
    </button>;
  };
  let annotations = lineAnnotations;
  if (draft) {
    const { line } = draft;
    const side = line.side === 'deletions' ? 'L' : 'R';
    const location = `${side}${line.lineNumber}`;
    const filePath = side === 'L' ? paths.before : paths.after;
    const mention = workspaceLineMention(filePath, { side, line: line.lineNumber });
    const project = chat.editor.activeProject;
    const root = project && resolveWorkspaceFileReference(project, paths.workspaceRoot)?.root;
    const comment = <div className="review-line-comment">
      <InlineChatInput {...chat.editor} threadId={chat.threadId} cancelOnEscape
        label={t('code.comment.atLine', { location })} placeholder={t('code.comment.placeholder')} submitLabel={t('code.comment.submit')}
        heading={<div className="review-line-comment__heading">
          <span>
            <RendererOwnedSingleSlot slot={shellSidebarAvatarSlot} props={{
              workspace: project && root ? { projectId: project.id, rootId: root.id } : undefined,
              renderDefault: () => <CircleUserRound size={16} aria-hidden="true" />,
            }} />
            {t('code.comment.you')}
          </span>
          <span>{t('code.comment.atLine', { location })}</span>
        </div>}
        onCancel={() => setDraft(null)}
        onSubmit={async ({ content, skillReferences, ...options }) => {
          const prefix = content ? `${mention} ` : mention;
          const sent = await chat.sendInput(prefix + content, {
            ...options,
            // Skill ranges are relative to the comment body in the editor.
            skillReferences: skillReferences?.map((reference) => ({
              ...reference,
              start: prefix.length + reference.start,
              end: prefix.length + reference.end,
            })),
            preserveDraft: true,
          });
          if (sent) setDraft(null);
          return sent;
        }} />
    </div>;
    // Pierre uses one slot per side and line. Keep any existing review finding in that slot.
    const existing = lineAnnotations?.find((item) => item.side === line.side && item.lineNumber === line.lineNumber);
    annotations = existing ? lineAnnotations?.map((item) => item === existing
      ? { ...item, metadata: <>{item.metadata}{comment}</> } : item)
      : [...(lineAnnotations ?? []), { ...line, metadata: comment }];
  }
  return <CodePatchView {...patch} lineAnnotations={annotations} renderGutterUtility={draft ? undefined : gutter} />;
}
