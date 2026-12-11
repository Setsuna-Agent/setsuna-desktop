import { ToastNotice, TextField, Button, Popover, Tooltip, useConfirm } from '@setsuna-desktop/renderer-ui';

import { workspacePathName, type WorkspaceProject, type WorkspaceWorktree } from '@setsuna-desktop/contracts';
import { Check, GitBranch, Plus, Search, Split } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  DesktopReviewBridge,
  DesktopReviewState,
} from '../contracts/index.js';
import { WorkspaceGitBranchCreateDialog } from './git/WorkspaceGitBranchCreateDialog.js';
import { useReviewRendererHost } from './host.js';
import type { ReviewTranslate } from './messages.js';

type BranchBusyAction = 'checkout' | 'create' | null;

export function ConversationGitControls({
  activeProject,
  variant = 'overview',
  reviewError,
  reviewLoading,
  reviewState,
  worktreeRoot: boundWorktreeRoot,
  selectedWorktree,
  onReviewRefresh,
}: {
  activeProject?: WorkspaceProject;
  variant?: 'overview' | 'compact';
  reviewError: string | null;
  reviewLoading: boolean;
  reviewState: DesktopReviewState | null;
  worktreeRoot?: string;
  selectedWorktree?: WorkspaceWorktree;
  onReviewRefresh?: () => void | Promise<void>;
}) {
  const { bridge, translate: t } = useReviewRendererHost();
  const confirm = useConfirm();
  const branchAction = useRef<AbortController | null>(null);
  const branchTriggerRef = useRef<HTMLButtonElement>(null);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [branchQuery, setBranchQuery] = useState('');
  const [creatingBranch, setCreatingBranch] = useState(false);
  const [branchDraft, setBranchDraft] = useState('');
  const [busyAction, setBusyAction] = useState<BranchBusyAction>(null);
  const [error, setError] = useState<string | null>(null);
  const workspaceRoot = activeProject?.path ?? '';
  const projectStateKey = activeProject ? `${activeProject.id}:${workspaceRoot}` : '';
  const hasGit = Boolean(reviewState?.isGitRepository);
  const branchLocked = reviewState?.isWorktree === true;
  const worktreeRoot = selectedWorktree?.gitRoot ?? boundWorktreeRoot ??
    (branchLocked && reviewState?.workspaceRoot === workspaceRoot ? reviewState.gitRoot : null);
  const detachedHead = reviewState?.detachedHead;
  const checkoutLabel = reviewState?.currentBranch ?? (detachedHead ? t('feature.review.git.detachedHead', { commit: detachedHead }) : 'HEAD');
  const currentBranchLabel = reviewLoading
    ? t('feature.review.git.loading')
    : reviewState
      ? checkoutLabel
      : reviewError
        ? t('feature.review.git.loadFailed')
        : t('feature.review.git.loading');
  const filteredBranches = useMemo(() => {
    const branches = reviewState?.branches ?? [];
    const normalizedQuery = branchQuery.trim().toLowerCase();
    return normalizedQuery
      ? branches.filter((branch) => branch.name.toLowerCase().includes(normalizedQuery))
      : branches;
  }, [branchQuery, reviewState?.branches]);

  useEffect(() => {
    setBranchMenuOpen(false);
    setBranchQuery('');
    setCreatingBranch(false);
    setBranchDraft('');
    setBusyAction(null);
    setError(null);
    return () => {
      branchAction.current?.abort();
      branchAction.current = null;
    };
  }, [branchLocked, projectStateKey, worktreeRoot]);

  if (!workspaceRoot) return null;

  if (variant === 'overview' && worktreeRoot) {
    const worktreeName = workspacePathName(worktreeRoot);
    const worktreeHead = selectedWorktree
      ? (selectedWorktree.branch ? undefined : selectedWorktree.head.slice(0, 7))
      : reviewState?.gitRoot === worktreeRoot ? detachedHead : undefined;
    const label = worktreeHead
      ? `${t('feature.review.git.detachedHead', { commit: worktreeHead })} · ${worktreeName}`
      : worktreeName;
    return (
      <div className="chat-conversation-overview-panel__row chat-conversation-overview-panel__row--static chat-conversation-git__overview-row">
        <span className="chat-conversation-overview-panel__icon"><Split size={14} aria-hidden="true" /></span>
        <span className="chat-conversation-overview-panel__label">{t('feature.review.git.worktree')}</span>
        <span className="chat-conversation-overview-panel__meta" title={`${label}\n${worktreeRoot}`}>
          <span className="chat-conversation-git__value">{label}</span>
        </span>
      </div>
    );
  }
  if (reviewState && !reviewState.isGitRepository) return null;

  const closeBranchCreate = () => {
    setCreatingBranch(false);
    setBranchDraft('');
    setError(null);
  };

  const closeBranchMenu = () => {
    setBranchMenuOpen(false);
    setBranchQuery('');
    setError(null);
  };

  const runBranchAction = async (
    action: NonNullable<BranchBusyAction>,
    task: (api: DesktopReviewBridge, signal: AbortSignal) => Promise<DesktopReviewState | undefined>,
  ) => {
    if (!workspaceRoot || branchAction.current || branchLocked) return;
    const api = bridge;
    if (!api) {
      setError(t('feature.review.git.unsupported'));
      return;
    }
    const pending = new AbortController();
    branchAction.current = pending;
    setBusyAction(action);
    setError(null);
    try {
      const state = await task(api, pending.signal);
      // The user may select another project while native Git is still running.
      if (!state || pending.signal.aborted) return;
      closeBranchMenu();
      closeBranchCreate();
      await onReviewRefresh?.();
    } catch (unknownError) {
      if (!pending.signal.aborted) setError(gitControlErrorMessage(unknownError, t));
    } finally {
      if (!pending.signal.aborted) {
        branchAction.current = null;
        setBusyAction(null);
      }
    }
  };

  const checkoutBranch = (branchName: string) => {
    void runBranchAction('checkout', async (api, signal) => {
      const result = await api.checkoutBranch(workspaceRoot, branchName);
      if (result.status === 'checked-out') return result.state;
      if (signal.aborted) return;

      branchTriggerRef.current?.focus({ preventScroll: true });
      closeBranchMenu();
      const accepted = await confirm({
        title: t('feature.review.git.localChanges'),
        description: t('feature.review.git.stashBeforeCheckout', { branch: branchName }),
        confirmLabel: t('feature.review.git.stashAndCheckout'),
        cancelLabel: t('common.cancel'),
      }, signal);
      if (!accepted || signal.aborted) return;

      const switched = await api.checkoutBranch(workspaceRoot, branchName, { stashFrom: result.source });
      if (switched.status === 'checked-out') return switched.state;
    });
  };

  const createBranch = () => {
    const branchName = branchDraft.trim();
    if (!branchName) {
      setError(t('feature.review.git.branchRequired'));
      return;
    }
    void runBranchAction('create', (api) => api.createBranch(workspaceRoot, branchName, { stageUnstaged: true }));
  };

  return (
    <div className={`chat-conversation-git${variant === 'compact' ? ' chat-conversation-git--compact' : ''}`}>
      <Popover
        open={branchMenuOpen && !branchLocked}
        onOpenChange={(open) => {
          if (open) {
            if (branchLocked || branchAction.current) return;
            setBranchMenuOpen(true);
            setError(null);
          } else closeBranchMenu();
        }}
        onCloseAutoFocus={(event) => { if (creatingBranch) event.preventDefault(); }}
        placement={variant === 'compact' ? 'topLeft' : 'leftTop'}
        className="sd-menu-surface sd-picker chat-conversation-git__branch-picker"
        content={(
          <BranchMenu
            busyAction={busyAction}
            filteredBranches={filteredBranches}
            query={branchQuery}
            onCheckout={checkoutBranch}
            onCreateStart={() => {
              // The dialog must return focus to the surviving trigger, not the removed menu item.
              branchTriggerRef.current?.focus({ preventScroll: true });
              closeBranchMenu();
              setCreatingBranch(true);
            }}
            onQueryChange={setBranchQuery}
            t={t}
          />
        )}
      >
        <Button variant="ghost"
          ref={branchTriggerRef}
          type="button"
          className={variant === 'compact'
            ? 'sd-picker-trigger'
            : 'chat-conversation-overview-panel__row chat-conversation-git__overview-row'}
          disabled={branchLocked || !hasGit || reviewLoading}
          aria-disabled={Boolean(busyAction) || undefined}
          aria-label={`${t('feature.review.git.branch')}: ${currentBranchLabel}`}
          title={reviewState ? checkoutLabel : reviewError ?? undefined}
        >
          {variant === 'compact' ? <>
            <GitBranch size={14} aria-hidden="true" />
            <span className="chat-conversation-git__value">{currentBranchLabel}</span>
          </> : <>
            <span className="chat-conversation-overview-panel__icon"><GitBranch size={14} /></span>
            <span className="chat-conversation-overview-panel__label">{t('feature.review.git.branch')}</span>
            <span className="chat-conversation-overview-panel__meta">
              <span className="chat-conversation-git__value">{currentBranchLabel}</span>
            </span>
          </>}
        </Button>
      </Popover>
      {creatingBranch && !branchLocked ? (
        <WorkspaceGitBranchCreateDialog
          branchDraft={branchDraft}
          busy={Boolean(busyAction)}
          error={error}
          onBranchDraftChange={setBranchDraft}
          onClose={closeBranchCreate}
          onCreate={createBranch}
          t={t}
        />
      ) : null}
      {error && !creatingBranch ? <ToastNotice message={error} /> : null}
    </div>
  );
}

function BranchMenu({
  busyAction,
  filteredBranches,
  query,
  onCheckout,
  onCreateStart,
  onQueryChange,
  t,
}: {
  busyAction: BranchBusyAction;
  filteredBranches: DesktopReviewState['branches'];
  query: string;
  onCheckout: (branchName: string) => void;
  onCreateStart: () => void;
  onQueryChange: (value: string) => void;
  t: ReviewTranslate;
}) {
  return (
    <>
      <label className="sd-picker__search">
        <Search size={14} aria-hidden="true" />
        <TextField
          value={query}
          aria-label={t('feature.review.git.searchBranches')}
          placeholder={t('feature.review.git.searchBranches')}
          onChange={(event) => onQueryChange(event.currentTarget.value)}
        />
      </label>
      <div className="sd-picker__list">
        {filteredBranches.length ? filteredBranches.map((branch) => {
          const occupiedReason = branch.otherWorktreePath
            ? t('feature.review.git.branchOccupied', { path: branch.otherWorktreePath }) : undefined;
          const button = (
            <Button variant="ghost"
              type="button"
              className="sd-picker__item"
              aria-current={branch.current ? 'true' : undefined}
              aria-disabled={occupiedReason ? true : undefined}
              aria-description={occupiedReason}
              disabled={Boolean(busyAction) || branch.current}
              key={branch.name}
              onClick={occupiedReason ? undefined : () => onCheckout(branch.name)}
            >
              <GitBranch size={14} aria-hidden="true" />
              <span>{branch.name}</span>
              {branch.current ? <Check size={14} aria-hidden="true" /> : null}
              {occupiedReason ? <Split size={14} aria-hidden="true" /> : null}
            </Button>
          );
          // Keep an occupied branch focusable so its tooltip is available from the keyboard.
          return occupiedReason ? <Tooltip key={branch.name} title={occupiedReason} placement="right">{button}</Tooltip> : button;
        }) : (
          <div className="sd-picker__empty">{t('feature.review.git.noMatchingBranches')}</div>
        )}
      </div>
      <div className="sd-picker__actions">
        <Button variant="ghost" className="sd-picker__item" disabled={Boolean(busyAction)} onClick={onCreateStart}>
          <Plus size={14} aria-hidden="true" />
          <span>{t('feature.review.git.createAndCheckout')}</span>
        </Button>
      </div>
    </>
  );
}

function gitControlErrorMessage(error: unknown, t: ReviewTranslate): string {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const withoutIpcPrefix = rawMessage.replace(/^Error invoking remote method '[^']+':\s*Error:\s*/u, '');
  const withoutRuntimePath = withoutIpcPrefix.replace(/\s*\((?:GET|POST|PUT|PATCH|DELETE)\s+\/v\d+\/[^)]+\)\s*$/u, '');
  return withoutRuntimePath.trim() || t('feature.review.git.operationFailed');
}
