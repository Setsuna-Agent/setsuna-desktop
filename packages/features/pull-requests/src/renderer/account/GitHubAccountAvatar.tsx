import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { workspaceTargetKey } from '@setsuna-desktop/contracts';
import type { ShellAccountAvatarSlotProps, ShellRegionSlotProps } from '@setsuna-desktop/renderer-contracts/shell';
import type { PullRequestsClient } from '../client.js';
import type { PullRequestConnectionState } from './connection-state.js';

export function GitHubAccountAvatar({ workspace, readRepositoryAvatar, state, renderDefault }: ShellAccountAvatarSlotProps & {
  readRepositoryAvatar: PullRequestsClient['repositoryUserAvatar'];
  state: PullRequestConnectionState;
}) {
  const account = <ConnectedAccountAvatar state={state} renderDefault={renderDefault} />;
  if (!workspace) return account;
  return <RepositoryAvatar key={workspaceTargetKey(workspace)} {...workspace} readAvatar={readRepositoryAvatar}
    placeholder={renderDefault()} fallback={account} />;
}

function RepositoryAvatar({ projectId, rootId, readAvatar, placeholder, fallback }: {
  projectId: string; rootId: string; readAvatar: PullRequestsClient['repositoryUserAvatar'];
  placeholder: ReactNode; fallback: ReactNode;
}) {
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    const request = new AbortController();
    void readAvatar({ projectId, rootId }, request.signal).then(
      (avatar) => { if (!request.signal.aborted) setUrl(avatar); },
      () => { if (!request.signal.aborted) setUrl(null); },
    );
    return () => request.abort();
  }, [projectId, rootId, readAvatar]);
  if (url === undefined) return placeholder;
  if (!url) return fallback;
  return <img src={url} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setUrl(null)} />;
}

function ConnectedAccountAvatar({ state, renderDefault }: ShellRegionSlotProps & {
  state: PullRequestConnectionState;
}) {
  const { connection, error } = useSyncExternalStore(state.subscribe, state.getSnapshot);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const avatarUrl = !error && connection?.state === 'connected' ? connection.avatarUrl : null;
  if (!avatarUrl || avatarUrl === failedUrl) return renderDefault();

  return <img src={avatarUrl} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setFailedUrl(avatarUrl)} />;
}
