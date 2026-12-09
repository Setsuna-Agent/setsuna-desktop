import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { writeBrowserStorageValue } from '../../shared/preferences/browserStorage.js';
import { useToast } from '../providers/ToastProvider.js';
import { readSidebarSortMode, SIDEBAR_SORT_MODE_STORAGE_KEY, type SidebarSortMode } from './sidebarOrder.js';

export function useSidebarSortMode(closeMenus: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const [sortMode, setSortMode] = useState(readSidebarSortMode);
  const bodyRef = useRef<HTMLDivElement>(null);
  const previousMode = useRef(sortMode);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === SIDEBAR_SORT_MODE_STORAGE_KEY || event.key === null) setSortMode(readSidebarSortMode());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  useLayoutEffect(() => {
    if (previousMode.current === sortMode) return;
    previousMode.current = sortMode;
    // 其他窗口切换排序时，原分组里的菜单也要随其锚点一起关闭。
    closeMenus();
    const body = bodyRef.current;
    if (!body) return;
    body.scrollTop = 0;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const transition = body.animate?.(
      [{ opacity: 0.3, translate: '0 4px' }, { opacity: 1, translate: '0 0' }],
      { duration: 160, easing: 'ease-out' },
    );
    return () => transition?.cancel();
  }, [closeMenus, sortMode]);

  function changeSortMode(mode: SidebarSortMode) {
    if (!writeBrowserStorageValue(SIDEBAR_SORT_MODE_STORAGE_KEY, mode)) {
      toast.error(t('sidebar.orderSaveFailed'));
      return;
    }
    setSortMode(mode);
  }

  return { sortMode, changeSortMode, bodyRef };
}
