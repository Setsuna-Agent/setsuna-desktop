import { lazy, Suspense } from 'react';
import type { PullRequestConnectionState } from './account/connection-state.js';
import type { PullRequestsClient } from './client.js';
import { PullRequestsHostContext, usePrText } from './context.js';
import type { PullRequestsRendererHost } from './host.js';
import { PullRequestSkeleton } from './loading/PullRequestSkeleton.js';
import { PullRequestListLoading, PullRequestsLayout } from './workbench/PullRequestsLayout.js';
import type { PullRequestSession } from './session.js';
import { useConnection } from './useConnection.js';

const Workbench = lazy(() => import('./workbench/PullRequestsWorkbench.js').then(({ PullRequestsWorkbench }) => ({ default: PullRequestsWorkbench })));

type Props = { client: PullRequestsClient; connectionState: PullRequestConnectionState; host: PullRequestsRendererHost; session: PullRequestSession };

export function PullRequestsPage({ host, ...props }: Props) {
  return <PullRequestsHostContext.Provider value={host}><ConnectedPage {...props} /></PullRequestsHostContext.Provider>;
}

function ConnectedPage({ client, connectionState, session }: Omit<Props, 'host'>) {
  const t = usePrText();
  // Subscribe on navigation so the account check can overlap loading the workbench code.
  const auth = useConnection(client, connectionState);
  return <Suspense fallback={<PullRequestsLayout sidebar={<PullRequestListLoading />}>
    <main className="pr-empty pr-welcome"><PullRequestSkeleton kind="connection" label={t('loading')} /></main>
  </PullRequestsLayout>}>
    <Workbench client={client} auth={auth} session={session} />
  </Suspense>;
}
