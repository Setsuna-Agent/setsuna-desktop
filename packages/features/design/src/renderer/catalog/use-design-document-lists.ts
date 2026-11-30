import { useEffect, useRef } from 'react';
import { workspaceFilePathKey, type WorkspaceProjectRoot } from '@setsuna-desktop/contracts';
import { FeatureOperationFailure } from '@setsuna-desktop/feature-core/operation';
import { designDocumentFileExtension, type DesignDocumentListEntry, type DesignWorkspace } from '../../contracts/index.js';
import type { DesignClient } from '../client.js';
import type { WatchDesignDirectories } from '../design-images.js';
import { useDesignCatalogSessionState } from './design-catalog-session.js';

export type DesignListingScope = Readonly<{ scope: DesignWorkspace; root: WorkspaceProjectRoot; source: readonly string[] }>;
export type WatchDesignRootDirectories = (root: string, ...args: Parameters<WatchDesignDirectories>) => ReturnType<WatchDesignDirectories>;

export function designListingKey({ root }: DesignListingScope): string {
  return workspaceFilePathKey(root.path, '.');
}

const concurrentListings = 4;
const emptyListing: readonly DesignDocumentListEntry[] = [];
const emptyListings: ReadonlyMap<string, readonly DesignDocumentListEntry[] | null> = new Map();

export function useDesignDocumentLists(client: DesignClient, scopes: readonly DesignListingScope[],
  watchDirectories: WatchDesignRootDirectories | undefined, onError: (error: unknown) => void) {
  const [lists, setLists] = useDesignCatalogSessionState('design:listings', client, emptyListings);
  const scheduleRefresh = useRef<() => void>();
  useEffect(() => {
    if (!scopes.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    const pending = new Map<string, DesignListingScope>();
    const running = new Set<string>();
    const failed = new Set<string>();
    const watchers = new Map<string, () => void>();

    function drain() {
      if (signal.aborted) return;
      for (const [key, scope] of pending) {
        if (running.size >= concurrentListings) break;
        if (running.has(key)) continue;
        pending.delete(key);
        running.add(key);
        const { root } = scope;
        void client.listEntries(scope.scope, signal).then((entries) => {
          if (signal.aborted) return;
          failed.delete(key);
          setLists((current) => {
            const previous = current.get(key);
            return previous?.length === entries.length && previous.every(({ path, modifiedAt, revision, libraryPreset }, index) =>
              path === entries[index].path && modifiedAt === entries[index].modifiedAt
                && revision === entries[index].revision && libraryPreset === entries[index].libraryPreset)
              ? current : new Map(current).set(key, entries);
          });
          if (watchDirectories && !watchers.has(key)) {
            watchers.set(key, watchDirectories(root.path, ['.'], () => schedule([scope]), {
              recursive: true, contentExtensions: [designDocumentFileExtension],
            }));
          }
        }).catch((error: unknown) => {
          if (signal.aborted) return;
          if (error instanceof FeatureOperationFailure && error.code === 'DESIGN_PROJECT_DIRECTORY_UNAVAILABLE') {
            failed.delete(key);
            watchers.get(key)?.();
            watchers.delete(key);
            setLists((current) => current.get(key) === emptyListing ? current : new Map(current).set(key, emptyListing));
            return;
          }
          if (failed.has(key)) return;
          failed.add(key);
          // Mark the first read as settled while preserving any previously loaded entries.
          setLists((current) => current.has(key) ? current : new Map(current).set(key, null));
          onError(error);
        }).finally(() => {
          running.delete(key);
          drain();
        });
      }
    }

    function schedule(next: readonly DesignListingScope[]) {
      for (const scope of next) {
        const key = designListingKey(scope);
        if (!pending.has(key)) pending.set(key, scope);
      }
      drain();
    }

    const refresh = () => schedule(scopes);
    scheduleRefresh.current = refresh;
    refresh();
    if (watchDirectories) window.addEventListener('focus', refresh);
    return () => {
      scheduleRefresh.current = undefined;
      controller.abort();
      window.removeEventListener('focus', refresh);
      for (const stop of watchers.values()) stop();
    };
  }, [client, scopes, watchDirectories, onError, setLists]);
  return { lists, refresh: () => scheduleRefresh.current?.() };
}
