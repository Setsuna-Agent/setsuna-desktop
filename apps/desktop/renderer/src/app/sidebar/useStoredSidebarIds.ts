import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../providers/ToastProvider.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import type { MessageKey } from '../../shared/i18n/messages.js';
import { readBrowserStorageValue, writeBrowserStorageValue } from '../../shared/preferences/browserStorage.js';

const emptyIds = (): readonly string[] => [];

export function useStoredSidebarIds(storageKey: string, saveError: MessageKey, defaultIds: () => Iterable<string> = emptyIds) {
  const toast = useToast();
  return useSidebarIdPreference(storageKey, saveError, toast.error, defaultIds);
}

export function useSidebarIdPreference(
  storageKey: string,
  saveError: MessageKey,
  onError: (message: string) => void,
  defaultIds: () => Iterable<string> = emptyIds,
) {
  const [ids, setIds] = useState(() => readStoredSidebarIds(storageKey, defaultIds));
  const { t } = useI18n();
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setIds(readStoredSidebarIds(storageKey, defaultIds));
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [defaultIds, storageKey]);

  const updateMembership = useCallback((id: string, present?: boolean) => {
    // Read the latest stored IDs in case another window's storage event is still pending.
    const current = readStoredSidebarIds(storageKey, defaultIds);
    const wasPresent = current.has(id);
    const shouldBePresent = present ?? !wasPresent;
    if (wasPresent === shouldBePresent) return true;
    const next = shouldBePresent ? new Set([id, ...current]) : new Set([...current].filter((item) => item !== id));
    if (!writeBrowserStorageValue(storageKey, JSON.stringify([...next]))) {
      onError(t(saveError));
      return false;
    }
    setIds(next);
    return true;
  }, [defaultIds, onError, saveError, storageKey, t]);

  const toggle = useCallback((id: string) => updateMembership(id), [updateMembership]);
  const remove = useCallback((id: string) => updateMembership(id, false), [updateMembership]);
  return { ids, toggle, remove };
}

export function readStoredSidebarIds(storageKey: string, defaultIds: () => Iterable<string> = emptyIds): Set<string> {
  try {
    const stored = readBrowserStorageValue(storageKey);
    const value: unknown = stored === null ? undefined : JSON.parse(stored);
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && id.length > 0) : defaultIds());
  } catch { return new Set(defaultIds()); }
}
