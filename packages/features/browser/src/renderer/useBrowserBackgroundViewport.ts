import { useLayoutEffect, useRef, useState } from 'react';

// Reserve room for all toolbar groups, including the records shortcut, and a readable address field.
const fullToolbarWidth = 520;
const minimumInlineNavigationWidth = 240;
const pinnedShortcutWidth = 28 + 3; // Button width and gap in the extensions group.

/** 后台页签保留最后一次可见尺寸，避免面板槽关闭或切换后截图视口归零。 */
export function useBrowserBackgroundViewport(hidden: boolean) {
  const panelRef = useRef<HTMLElement>(null);
  const [toolbarLayout, setToolbarLayout] = useState({
    compact: false,
    navigationInMenu: false,
    pinnedShortcutLimit: Infinity,
  });

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || hidden) return;

    const rememberSize = () => {
      const layoutWidth = panel.clientWidth;
      if (layoutWidth > 0) {
        const compact = layoutWidth < fullToolbarWidth;
        const navigationInMenu = layoutWidth < minimumInlineNavigationWidth;
        const pinnedShortcutLimit = Math.max(0, Math.floor((layoutWidth - fullToolbarWidth) / pinnedShortcutWidth));
        setToolbarLayout((previous) => (
          previous.compact === compact && previous.navigationInMenu === navigationInMenu && previous.pinnedShortcutLimit === pinnedShortcutLimit
            ? previous
            : { compact, navigationInMenu, pinnedShortcutLimit }
        ));
      }
      const { width, height } = panel.getBoundingClientRect();
      if (width > 0 && height > 0) {
        panel.style.setProperty('--desktop-browser-background-width', `${width}px`);
        panel.style.setProperty('--desktop-browser-background-height', `${height}px`);
      }
    };
    rememberSize();
    const observer = new ResizeObserver(rememberSize);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [hidden]);

  return { panelRef, toolbarLayout };
}
