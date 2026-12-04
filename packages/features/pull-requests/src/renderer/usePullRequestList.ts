import { useCallback, useEffect, useRef, useState } from 'react';
import type { PullRequestFilters, PullRequestRepositories, PullRequestSummary } from '../contracts/index.js';
import type { PullRequestsClient } from './client.js';
import { errorText } from './context.js';
import { useSessionData, type PullRequestListData, type RepositoryPages } from './reading/session-data.js';

const emptyInventory: PullRequestRepositories = { repositories: [], issues: [] };
const emptyPages: RepositoryPages = {};
type RepositoryDiscovery = { ok: true; value: PullRequestRepositories } | { ok: false; cause: unknown };

export function usePullRequestList(client: PullRequestsClient, account: string | null, repository: string, filters: PullRequestFilters, data: PullRequestListData, checkingConnection = false) {
  const key = JSON.stringify([account?.toLowerCase(), repository, filters]);
  const [inventory, setInventory] = useSessionData(data.inventory, account?.toLowerCase() ?? '', emptyInventory);
  const [pages, setPages] = useSessionData(data.pages, key, emptyPages);
  const [loading, setLoading] = useState(Boolean(account));
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const currentPages = useRef(pages);
  currentPages.current = pages;
  const previousQuery = useRef({ account, key });
  const discoverRepositories = Boolean(account) || checkingConnection;
  const repositoryRequest = useRef<Promise<RepositoryDiscovery> | null>(null);

  useEffect(() => {
    if (!discoverRepositories) return;
    // Saved Git remotes are local data. Discover them alongside authentication and reuse them during filter changes.
    const request = new AbortController();
    repositoryRequest.current = client.repositories({}, request.signal).then(
      (value) => ({ ok: true, value }),
      (cause: unknown) => ({ ok: false, cause }),
    );
    return () => { repositoryRequest.current = null; request.abort(); };
  }, [client, discoverRepositories, revision]);

  useEffect(() => {
    const request = new AbortController();
    controller.current?.abort();
    controller.current = request;
    const reset = previousQuery.current.key !== key;
    const debounce = reset && previousQuery.current.account === account;
    previousQuery.current = { account, key };
    const discovery = repositoryRequest.current;
    if (!account || !discovery) { setLoading(false); return () => request.abort(); }
    setLoading(true);
    const load = async () => {
      try {
        const result = await discovery;
        if (request.signal.aborted) return;
        if (!result.ok) throw result.cause;
        const repos = result.value;
        setInventory(repos);
        setError('');
        const selected = repos.repositories.filter((item) => !repository || item.id === repository);
        if (!selected.length) setPages({});
        await Promise.all(selected.map(async (item) => {
          try {
            let cursor: string | null = null;
            let depth = 0;
            const items = new Map<string, PullRequestSummary>();
            const targetDepth = reset ? 1 : currentPages.current[item.id]?.depth ?? 1;
            do {
              const result = await client.list({ repository: item.id, cursor, filters }, request.signal);
              for (const pr of result.items) items.set(pr.id, pr);
              cursor = result.cursor;
              depth += 1;
            } while (cursor && depth < targetDepth);
            if (!request.signal.aborted) setPages((current) => ({ ...current, [item.id]: { items: [...items.values()], cursor, depth, error: '' } }));
          } catch (cause) {
            if (!request.signal.aborted) setPages((current) => ({ ...current, [item.id]: { items: current[item.id]?.items ?? [], cursor: current[item.id]?.cursor ?? null, depth: current[item.id]?.depth ?? 1, error: errorText(cause) } }));
          }
        }));
        if (!request.signal.aborted) {
          const ids = new Set(selected.map((item) => item.id));
          setPages((current) => Object.fromEntries(Object.entries(current).filter(([id]) => ids.has(id))));
        }
      } catch (cause) { if (!request.signal.aborted) setError(errorText(cause)); }
      finally { if (!request.signal.aborted) setLoading(false); }
    };
    const timer = debounce ? setTimeout(() => void load(), 300) : undefined;
    if (!debounce) void load();
    return () => { clearTimeout(timer); request.abort(); };
  // A stable serialized filter prevents object identities from restarting network work.
  }, [client, key, revision, setInventory, setPages]);

  const more = async () => {
    const signal = controller.current?.signal;
    if (!signal || signal.aborted || loading) return;
    setLoading(true);
    try {
      await Promise.all(Object.entries(currentPages.current).filter(([, page]) => page.cursor).map(async ([id, page]) => {
        try {
          const result = await client.list({ repository: id, cursor: page.cursor, filters }, signal);
          if (!signal.aborted) setPages((current) => ({ ...current, [id]: { ...result, depth: page.depth + 1, error: '', items: [...new Map([...(current[id]?.items ?? []), ...result.items].map((item) => [item.id, item])).values()] } }));
        } catch (cause) { if (!signal.aborted) setPages((current) => ({ ...current, [id]: { ...page, error: errorText(cause) } })); }
      }));
    } finally { if (!signal.aborted) setLoading(false); }
  };
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 60_000);
    window.addEventListener('focus', refresh);
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [refresh]);
  const queryChanged = previousQuery.current.key !== key;
  const visiblePages = !queryChanged && account ? pages : {};
  const items = Object.values(visiblePages).flatMap((page) => page.items).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { inventory, items, loading: loading || Boolean(account && queryChanged), error, refresh, more, hasMore: Object.values(visiblePages).some((page) => page.cursor), errors: Object.entries(visiblePages).filter(([, page]) => page.error).map(([repository, page]) => ({ repository, message: page.error })) };
}
