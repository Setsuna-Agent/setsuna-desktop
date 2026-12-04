import { Button, IconButton } from '@setsuna-desktop/renderer-ui';
import { GitPullRequestArrow, RefreshCw } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { PullRequestReference } from '../../contracts/index.js';
import type { PullRequestsClient } from '../client.js';
import { usePrText } from '../context.js';
import type { useConnection } from '../useConnection.js';
import { PullRequestConnectionScreen } from '../account/PullRequestConnectionScreen.js';
import { usePullRequestList } from '../usePullRequestList.js';
import { PullRequestDetailLoading } from '../PullRequestDetailLoading.js';
import { PullRequestFilters } from '../PullRequestFilters.js';
import { GitHubIdentity } from '../GitHubIdentity.js';
import { PullRequestScrollArea } from '../PullRequestScrollArea.js';
import { CheckState, PullRequestState, Timestamp } from '../status.js';
import { PullRequestSkeleton } from '../loading/PullRequestSkeleton.js';
import { PullRequestListLoading, PullRequestsLayout } from './PullRequestsLayout.js';
import type { PullRequestSession } from '../session.js';
import { getPullRequestDetailSession } from '../session.js';

const DetailPane = lazy(() => import('../PullRequestDetailPane.js').then(({ PullRequestDetailPane }) => ({ default: PullRequestDetailPane })));

export function PullRequestsWorkbench({ client, auth, session }: {
  client: PullRequestsClient;
  auth: ReturnType<typeof useConnection>;
  session: PullRequestSession;
}) {
  const t = usePrText();
  const account = auth.connection?.state === 'connected' ? auth.connection.login : null;
  const [repository, setRepository] = useState(session.repository);
  const [filters, setFilters] = useState(session.filters);
  const [selected, setSelected] = useState<PullRequestReference | null>(session.selected);
  const list = usePullRequestList(client, account, repository, filters, session.list, auth.checking);
  const scroll = useRef<HTMLDivElement>(null);
  const previousAccount = useRef(account);
  const restoredScroll = useRef(false);
  const select = (reference: PullRequestReference | null) => { setSelected(reference); session.selected = reference; };
  useEffect(() => {
    if (previousAccount.current && previousAccount.current !== account) { setSelected(null); session.selected = null; }
    previousAccount.current = account;
  }, [account, session]);
  useEffect(() => {
    if (list.items.length && !restoredScroll.current && scroll.current) { restoredScroll.current = true; scroll.current.scrollTop = session.listScroll; }
  }, [list.items, session]);
  const summary = selected ? list.items.find((item) => item.repository === selected.repository && item.number === selected.number) : undefined;
  return (
    <PullRequestsLayout sidebarAction={account ? (
      <IconButton size="small" label={t(list.loading ? 'refreshing' : 'refresh')} loading={list.loading} onClick={() => { list.refresh(); void auth.refresh(); }}>
        {list.loading ? null : <RefreshCw size={14} />}
      </IconButton>
    ) : null} sidebar={account ? (
      <>
        <PullRequestFilters value={{ repository, filters }} repositories={list.inventory.repositories} authors={list.items.map((item) => item.author.login)} onChange={(next) => {
          setRepository(next.repository); setFilters(next.filters);
          session.repository = next.repository; session.filters = next.filters; select(null);
        }} />
        <PullRequestScrollArea className="pr-list" contentClassName="pr-list__content" scrollRef={scroll} onScroll={(event) => { session.listScroll = event.currentTarget.scrollTop; }} aria-label={t('pullRequests')}>
          {list.error ? <p className="sd-control-error" role="alert">{list.error}</p> : null}
          {list.inventory.issues.map((issue) => <p className="sd-control-error" role="alert" key={issue.project}>{issue.project}: {issue.message}</p>)}
          {list.errors.map((issue) => <p className="sd-control-error" role="alert" key={issue.repository}>{issue.repository}: {issue.message}</p>)}
          {list.items.map((pr) => <Button key={pr.id} variant="ghost" className={`pr-list-item${selected?.repository === pr.repository && selected.number === pr.number ? ' is-selected' : ''}`} aria-current={selected?.repository === pr.repository && selected.number === pr.number ? 'true' : undefined} onClick={() => select({ repository: pr.repository, number: pr.number })}>
            <span className="pr-list-item__meta"><PullRequestState pr={pr} label={false} /><span>#{pr.number}</span><Timestamp value={pr.updatedAt} /><CheckState state={pr.checksState} label={false} /></span>
            <strong title={pr.title}>{pr.title}</strong>
            <span className="pr-list-item__footer"><GitHubIdentity login={pr.author.login} avatarUrl={pr.author.avatarUrl} /><span className="pr-list-item__repository" title={pr.repository}>{pr.repository}</span></span>
          </Button>)}
          {list.loading && !list.items.length ? <PullRequestSkeleton kind="list" label={t('loading')} /> : null}
          {!list.loading && !list.error && !list.errors.length && !list.inventory.issues.length && !list.items.length ? <p className="pr-empty">{list.inventory.repositories.length ? t('noResults') : t('noRepositories')}</p> : null}
          {list.hasMore ? <Button disabled={list.loading} onClick={() => void list.more()}>{t('loadMore')}</Button> : null}
        </PullRequestScrollArea>
      </>
    ) : auth.checking ? <PullRequestListLoading /> : null}>
      {!account ? <PullRequestConnectionScreen client={client} auth={auth} /> : selected ? (
        <Suspense fallback={<main className="pr-detail-pane"><PullRequestDetailLoading summary={summary} /></main>}>
          <DetailPane key={`${account}/${selected.repository}/${selected.number}`} client={auth.client} reference={selected}
            summary={summary} account={account} session={getPullRequestDetailSession(session, account, selected)} onUpdated={list.refresh} />
        </Suspense>
      ) : <div className="pr-empty pr-welcome"><GitPullRequestArrow size={32} /><h2>{t('selectPr')}</h2><p>{t('selectPrDescription')}</p></div>}
    </PullRequestsLayout>
  );
}
