import { ChevronRight, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react';
import type { ChatToolResultViewProps } from '@setsuna-desktop/renderer-contracts/chat';
import { Button } from '@setsuna-desktop/renderer-ui';
import type { PullRequestCards } from '../../contracts/index.js';
import { useOpenThreadPullRequest } from './ThreadPullRequests.js';
import './pull-request-card.css';

const icons = { OPEN: GitPullRequest, DRAFT: GitPullRequestDraft, MERGED: GitMerge, CLOSED: GitPullRequestClosed };
const checkLabels = { passed: 'checksPassed', failed: 'checksFailed', pending: 'checksPending', unknown: 'open' };

export function PullRequestCard({ payload, threadId, translate, plugin }: ChatToolResultViewProps<PullRequestCards>) {
  const open = useOpenThreadPullRequest();
  if (plugin) return null;
  return <div className="pr-result">{payload.rows.map(({ number, title, state, checks }) => {
    const Icon = icons[state];
    const status = state === 'OPEN' ? checkLabels[checks] : state.toLowerCase();
    const content = <>
      <span className="pr-card-icon"><Icon size={19} strokeWidth={1.8} aria-hidden="true" /></span>
      <span className="pr-card-body">
        <span className="pr-card-title" title={title}>{title}</span>
        <span className="pr-card-meta"><span>#{number}</span><span>{translate(`feature.pullRequests.${status}`)}</span></span>
      </span>
    </>;
    if (!threadId || !open) return <div key={number} className="pr-result-card">{content}</div>;
    return <Button key={number} className="pr-result-card" onClick={event => {
      const selection = event.currentTarget.ownerDocument.getSelection();
      if (event.detail && selection?.rangeCount && !selection.isCollapsed &&
        selection.getRangeAt(0).intersectsNode(event.currentTarget)) return;
      open(threadId, { repository: payload.repository, number });
    }}>
      {content}<ChevronRight size={16} aria-hidden="true" />
    </Button>;
  })}</div>;
}
