import { expect, it, vi } from 'vitest';
import { getWebsiteFaviconLoader, type WebsiteFaviconLoader } from '../../../src/renderer/start-page/websiteFaviconLoader.js';

function load(loader: WebsiteFaviconLoader, url: string) {
  return new Promise<string | null>(resolve => loader.load(url, resolve));
}

it('does no eager work and reuses one site-root request across history, bookmarks and pins', async () => {
  const resolve = vi.fn(async () => 'data:image/png;base64,aWNvbg==');
  const loader = getWebsiteFaviconLoader(resolve);
  expect(resolve).not.toHaveBeenCalled();
  const first = load(loader, 'https://example.com/logout?next=/');
  const duplicate = load(loader, 'https://example.com/docs#intro');
  expect(await first).toBe('data:image/png;base64,aWNvbg==');
  expect(await duplicate).toBe(await first);
  expect(loader.peek('https://example.com/settings')).toBe(await first);
  expect(resolve).toHaveBeenCalledExactlyOnceWith('https://example.com/');
  for (const url of ['invalid', 'file:///tmp/page.html', 'https://user:password@example.com/']) {
    expect(await load(loader, url)).toBeNull();
  }
  expect(resolve).toHaveBeenCalledOnce();
});

it('bounds slow requests and drops queued sites when their last card closes', async () => {
  const requests: Array<{ resolve(value: string | null): void; reject(error: Error): void }> = [];
  const resolve = vi.fn(() => new Promise<string | null>((resolve, reject) => { requests.push({ resolve, reject }); }));
  const loader = getWebsiteFaviconLoader(resolve);
  const closedCard = vi.fn();
  const closeCards = Array.from({ length: 6 }, (_, index) => loader.load(`https://site${index}.example/`, closedCard));
  await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(3));
  const stillVisible = load(loader, 'https://site4.example/another-page');
  closeCards.forEach(close => close());
  requests[0].reject(new Error('offline'));
  await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(4));
  requests.slice(1).forEach((request) => request.resolve('late icon'));
  expect(await stillVisible).toBe('late icon');
  expect(loader.peek('https://site2.example/')).toBe('late icon');
  expect(await load(loader, 'https://site0.example/again')).toBeNull();
  expect(closedCard).not.toHaveBeenCalled();
  expect(resolve).toHaveBeenCalledTimes(4);
});

it('retries a temporarily unavailable site on a later visit', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const resolve = vi.fn(async (): Promise<string | null> => 'available').mockResolvedValueOnce(null);
    const loader = getWebsiteFaviconLoader(resolve);
    const url = 'https://offline.example/';
    expect(await load(loader, url)).toBeNull();
    expect(await load(loader, url)).toBeNull();
    expect(resolve).toHaveBeenCalledOnce();
    vi.setSystemTime(Date.now() + 60_000);
    expect(await load(loader, url)).toBe('available');
  } finally { vi.useRealTimers(); }
});
