import { useSyncExternalStore } from 'react';
import { readBrowserStorageValue, writeBrowserStorageValue } from '../../../shared/preferences/browserStorage.js';

const storageKey = 'setsuna.chat.thinkingDisclosure';
const changeEvent = 'setsuna:thinking-disclosure-changed';
// Keep the current session responsive if local storage is unavailable.
let unsavedExpanded: boolean | undefined;

function readExpanded() {
  return unsavedExpanded ?? (readBrowserStorageValue(storageKey) === 'expanded');
}

function subscribe(listener: () => void) {
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== storageKey && event.key !== null) return;
    unsavedExpanded = undefined;
    listener();
  };
  window.addEventListener(changeEvent, listener);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(changeEvent, listener);
    window.removeEventListener('storage', handleStorage);
  };
}

function setExpanded(expanded: boolean) {
  const saved = writeBrowserStorageValue(storageKey, expanded ? 'expanded' : 'collapsed');
  unsavedExpanded = saved ? undefined : expanded;
  window.dispatchEvent(new Event(changeEvent));
}

export function useThinkingDisclosurePreference() {
  const expanded = useSyncExternalStore(subscribe, readExpanded, () => false);
  return [expanded, setExpanded] as const;
}
