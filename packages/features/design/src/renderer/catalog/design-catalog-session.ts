import { useCallback } from 'react';
import { usePageSessionState } from '@setsuna-desktop/renderer-ui';
import type { DesignClient } from '../client.js';

/** A reopened catalog can paint its last results while the client revalidates them. */
export function useDesignCatalogSessionState<T>(key: string, client: DesignClient, initial: T) {
  const [saved, setSaved] = usePageSessionState<{ client: DesignClient; value: T } | null>(key, null);
  const value = saved?.client === client ? saved.value : initial;
  const update = useCallback((change: (current: T) => T) => {
    setSaved((previous) => {
      const current = previous?.client === client ? previous.value : initial;
      const next = change(current);
      return next === current ? previous : { client, value: next };
    });
  }, [client, initial, setSaved]);
  return [value, update] as const;
}
