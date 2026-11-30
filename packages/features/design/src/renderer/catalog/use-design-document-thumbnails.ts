import { useCallback, useEffect, useMemo, useSyncExternalStore, type RefObject } from 'react';
import type { DesignDocumentRef } from '../../contracts/index.js';
import { useDesignThumbnailRenderer, type DesignThumbnailCache } from '../canvas/DesignThumbnail.js';
import type { DesignClient } from '../client.js';
import { createDesignPreviewFontLoader, designFontCatalogChannel } from '../text/design-font-loader.js';

const catalogPreviews = new WeakMap<DesignClient, DesignThumbnailCache>();
const fontListeners = new Set<() => void>();
let fontVersion = {};
let fontChannel: BroadcastChannel | undefined;

function subscribeToFontChanges(listener: () => void) {
  // Keep one receiver for the window after its first preview, including time away from the catalog.
  if (!fontChannel && typeof BroadcastChannel === 'function') {
    const channel = new BroadcastChannel(designFontCatalogChannel);
    fontChannel = channel;
    channel.addEventListener('message', () => {
      fontVersion = {};
      for (const notify of fontListeners) notify();
    });
    window.addEventListener('pagehide', () => {
      channel.close();
      fontChannel = undefined;
    }, { once: true });
  }
  fontListeners.add(listener);
  return () => { fontListeners.delete(listener); };
}

const readFontVersion = () => fontVersion;

export function useDesignDocumentThumbnails(list: RefObject<HTMLElement>, client: DesignClient,
  sources: ReadonlyMap<string, DesignDocumentRef>, open: boolean, { fileRevision, reuseCachedPreviews = false }: Readonly<{
    fileRevision?(ref: DesignDocumentRef): string | undefined;
    reuseCachedPreviews?: boolean;
  }> = {},
) {
  const fontCatalogRevision = useSyncExternalStore(subscribeToFontChanges, readFontVersion);
  const fonts = useMemo(() => createDesignPreviewFontLoader(client.fonts), [client, fontCatalogRevision]);
  useEffect(() => () => fonts.dispose(), [fonts]);
  const cache = useMemo<DesignThumbnailCache | undefined>(() => {
    if (!reuseCachedPreviews) return;
    let saved = catalogPreviews.get(client);
    if (!saved) catalogPreviews.set(client, saved = new Map());
    return saved;
  }, [client, reuseCachedPreviews]);

  const render = useCallback(async (id: string, signal: AbortSignal) => {
    const ref = sources.get(id);
    if (!ref) return;
    const { renderDesignCatalogPreview } = await import('./design-catalog-preview.js');
    signal.throwIfAborted();
    return renderDesignCatalogPreview(client, ref, signal, fonts);
  }, [client, fonts, sources]);
  return useDesignThumbnailRenderer(list, render, open, { source: cache ? fontCatalogRevision : fonts, libraryRevision: fileRevision, cache });
}
