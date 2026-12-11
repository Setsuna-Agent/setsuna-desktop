import type { BrowserDesktopBridge } from '../../contracts/index.js';

type ResolveFavicon = BrowserDesktopBridge['getWebsiteFavicon'];
type Listener = (icon: string | null) => void;
type Job = { origin: string; listeners: Set<Listener> };
export type WebsiteFaviconLoader = ReturnType<typeof createWebsiteFaviconLoader>;

const loaders = new WeakMap<ResolveFavicon, WebsiteFaviconLoader>();
const failedIconRetryMs = 60_000;

// The bridge belongs to the window. Switching panels should keep both cached icons and active requests.
export function getWebsiteFaviconLoader(resolve: ResolveFavicon): WebsiteFaviconLoader {
  let loader = loaders.get(resolve);
  if (!loader) {
    loader = createWebsiteFaviconLoader(resolve);
    loaders.set(resolve, loader);
  }
  return loader;
}

function siteOrigin(url: string): string | null {
  try {
    const site = new URL(url);
    return (site.protocol === 'http:' || site.protocol === 'https:') && !site.username && !site.password ? site.origin : null;
  } catch { return null; }
}

function createWebsiteFaviconLoader(resolveFavicon: ResolveFavicon) {
  const cache = new Map<string, { icon: string | null; expiresAt: number }>();
  const pending = new Map<string, Job>();
  const queue = new Set<Job>();
  let active = 0;

  function cached(origin: string | null) {
    if (!origin) return null;
    const entry = cache.get(origin);
    // A cached null keeps the fallback icon. Only undefined needs a new lookup.
    return entry && entry.expiresAt > Date.now() ? entry.icon : undefined;
  }

  function remember(origin: string, icon: string | null) {
    cache.delete(origin);
    cache.set(origin, { icon, expiresAt: icon ? Infinity : Date.now() + failedIconRetryMs });
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
  }

  function drain() {
    while (active < 3 && queue.size) {
      const job = queue.values().next().value!;
      queue.delete(job);
      active += 1;
      void fetchIcon(job);
    }
  }

  async function fetchIcon(job: Job) {
    let icon: string | null = null;
    try {
      // History may contain logout or other action URLs. Only request the site root.
      icon = await resolveFavicon(`${job.origin}/`);
    } catch { /* Keep the generic icon until the site can be retried. */ }
    remember(job.origin, icon);
    pending.delete(job.origin);
    active -= 1;
    drain();
    for (const listener of job.listeners) listener(icon);
    job.listeners.clear();
  }

  return {
    peek(url: string) { return cached(siteOrigin(url)); },
    reportDecodeFailure(url: string, icon: string) {
      const origin = siteOrigin(url);
      // A late image error must not invalidate a newer result for this site.
      if (origin && cache.get(origin)?.icon === icon) remember(origin, null);
    },
    load(url: string, listener: Listener): () => void {
      const origin = siteOrigin(url);
      const icon = cached(origin);
      if (!origin || icon !== undefined) {
        listener(icon ?? null);
        return () => {};
      }
      let job = pending.get(origin);
      if (!job) {
        job = { origin, listeners: new Set() };
        pending.set(origin, job);
        queue.add(job);
      }
      job.listeners.add(listener);
      drain();
      return () => {
        job.listeners.delete(listener);
        // Drop unseen queued sites. An already running request can still populate the window cache.
        if (!job.listeners.size && queue.delete(job)) pending.delete(origin);
      };
    },
  };
}
