import {
  ConversationGitControls,
  WorkspaceGitCommitProvider,
  WorkspaceGitCommitScope,
  useWorkspaceGitCommitDialog,
} from '@setsuna-desktop/feature-review/renderer/git';
import {
  ReviewRendererHostProvider,
  type ReviewRendererHost,
} from '@setsuna-desktop/feature-review/renderer/host';
import {
  latestCompletedReview,
  localReviewChangeStats,
} from '@setsuna-desktop/feature-review/renderer/model';
import { useDesktopReviewState } from '@setsuna-desktop/feature-review/renderer/state';
export type { CommitMessageEditorLauncher } from '@setsuna-desktop/feature-review/renderer/git';
import { useMemo, useState, type ComponentProps, type PropsWithChildren } from 'react';
import { useToast } from '../app/providers/ToastProvider.js';
import { MarkdownNavigationProvider } from '../features/chat/markdown/MarkdownNavigationProvider.js';
import { MarkdownRenderer } from '../features/chat/markdown/MarkdownRenderer.js';
import { WorkspaceFileContextMenu } from '../features/workspace/WorkspaceFileContextMenu.js';
import { WorkspaceFileIcon } from '../features/workspace/WorkspaceFileIcon.js';
import { ReviewCommentPatch } from './review/ReviewCommentPatch.js';
import { codeDiffLinesToPatch } from '../shared/code/diffPatch.js';
import { useI18n } from '../shared/i18n/I18nProvider.js';
import { copyTextToClipboard } from '../shared/lib/clipboard.js';
import { captureTextContextMenuTarget } from '../shared/lib/textContextMenu.js';
import { SettingsToggle } from '../shared/ui/SettingsViewUi.js';
import { Checkbox } from '../shared/ui/primitives.js';
import { SettingsModelPicker } from './ModelProviderFeatureBoundary.js';
import { ReviewCommitMessageInput } from './ReviewCommitMessageInput.js';
import { ReviewFileDocument } from './review/ReviewFileDocument.js';
import { DocumentPreview } from '../features/workspace/documents/DocumentPreview.js';
import { ReviewConflictTaskProgress } from './ReviewConflictTaskProgress.js';
import { ScrollOverlay } from '../shared/ui/ScrollOverlay.js';
import { ContextMenu } from '../shared/ui/ContextMenu.js';
import { SettingsDialog } from '../shared/ui/SettingsDialog.js';
import { createDesktopRuntimeClient } from '../services/runtime-client/client.js';
import { useReviewWorkspaceEntries } from './useReviewWorkspaceEntries.js';
import { createReviewFileChangePreviewLoader } from '../features/workspace/reviewFileChangePreview.js';

const reviewUi: ReviewRendererHost['ui'] = Object.freeze({
  Dialog: SettingsDialog,
  ModelPicker: SettingsModelPicker,
  Toggle: SettingsToggle,
  Checkbox,
  ContextMenu,
  CodePatchView: ReviewCommentPatch,
  CommitMessageInput: ReviewCommitMessageInput,
  ConflictTaskProgress: ReviewConflictTaskProgress,
  ScrollOverlay,
  FileContextMenu: ReviewFileContextMenu,
  FileIcon: ReviewFileIcon,
  FindingMarkdown: ReviewFindingMarkdown,
  FileDocument: ReviewFileDocument,
  DocumentPreview,
});

/** Connects the portable Review renderer to app-owned UI and preload services. */
export function ReviewFeatureHostBoundary({ children }: PropsWithChildren) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [loadFileChangePreview] = useState(() => createReviewFileChangePreviewLoader(createDesktopRuntimeClient));
  const host = useMemo<ReviewRendererHost>(() => ({
    bridge: window.setsunaDesktop?.desktopReview ?? null,
    buildPatch: codeDiffLinesToPatch,
    loadFileChangePreview,
    copyText: copyTextToClipboard,
    captureTextContextMenuTarget: (event) => window.setsunaDesktop?.windowControls.executeTextEdit
      ? captureTextContextMenuTarget(event) : null,
    openExternal: (url) => window.setsunaDesktop?.links.openExternal(url) ?? Promise.resolve(false),
    locale,
    notifySuccess: (message) => {
      toast.success(message);
    },
    notifyError: (message) => { toast.error(message); },
    platform: window.setsunaDesktop?.desktop.platform,
    translate: t,
    ui: reviewUi,
  }), [t, toast, locale, loadFileChangePreview]);

  return <ReviewRendererHostProvider host={host}>{children}</ReviewRendererHostProvider>;
}

function ReviewFileContextMenu({
  onAddToConversation,
  target,
  ...props
}: ComponentProps<ReviewRendererHost['ui']['FileContextMenu']>) {
  return (
    <WorkspaceFileContextMenu
      {...props}
      target={target ? { ...target, type: 'file' } : null}
      onAddToConversation={(filePath) => onAddToConversation(filePath)}
    />
  );
}

function ReviewFileIcon(props: ComponentProps<ReviewRendererHost['ui']['FileIcon']>) {
  return <WorkspaceFileIcon {...props} type="file" />;
}

function ReviewFindingMarkdown({
  content,
  projectId,
  rootId,
  onOpenWorkspaceFile,
  workspaceRoot,
}: ComponentProps<ReviewRendererHost['ui']['FindingMarkdown']>) {
  const [client] = useState(createDesktopRuntimeClient);
  const searchEntries = useReviewWorkspaceEntries(client, { projectId, rootId });
  return (
    <MarkdownNavigationProvider
      workspaceRoot={workspaceRoot}
      onOpenWorkspaceFile={onOpenWorkspaceFile}
      onSearchWorkspaceEntries={searchEntries}
    >
      <MarkdownRenderer content={content} streaming={false} />
    </MarkdownNavigationProvider>
  );
}

export {
  ConversationGitControls as ReviewFeatureConversationGitControls,
  WorkspaceGitCommitProvider as ReviewFeatureGitCommitProvider,
  WorkspaceGitCommitScope as ReviewFeatureGitCommitScope,
  useWorkspaceGitCommitDialog as useReviewFeatureGitCommit,
  latestCompletedReview as latestCompletedFeatureReview,
  localReviewChangeStats as localFeatureReviewChangeStats,
  useDesktopReviewState as useReviewFeatureState,
};
