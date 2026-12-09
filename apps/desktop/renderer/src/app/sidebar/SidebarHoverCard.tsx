import { Popover } from '@setsuna-desktop/renderer-ui';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type MutableRefObject, type ReactElement, type ReactNode } from 'react';
import { SidebarMenuOpenContext } from './SidebarMenuContext.js';

const ActivePreview = createContext<MutableRefObject<(() => void) | null> | null>(null);

export function SidebarHoverCardGroup({ children }: { children: ReactNode }) {
  const closeActive = useRef<(() => void) | null>(null);
  return <ActivePreview.Provider value={closeActive}>{children}</ActivePreview.Provider>;
}

export function SidebarHoverCard({ children, className, content, disabled }: {
  children: ReactElement;
  className: string;
  content: (dismiss: () => void) => ReactNode;
  disabled: boolean;
}) {
  const menuOpen = useContext(SidebarMenuOpenContext);
  const closeActive = useContext(ActivePreview);
  const suppressed = disabled || menuOpen;
  const [open, setOpen] = useState(false);
  const dismissed = useRef(false);
  const dismiss = useCallback(() => {
    // A pending hover/focus delay must not reopen the card after navigation or an action.
    dismissed.current = true;
    setOpen(false);
  }, []);
  const enter = () => {
    if (suppressed) return;
    // Keep the grace period for crossing into this card, but release the old row on handoff.
    if (closeActive && closeActive.current !== dismiss) {
      closeActive.current?.();
      closeActive.current = dismiss;
    }
    dismissed.current = false;
  };
  useEffect(() => {
    if (suppressed) dismiss();
    return () => { if (closeActive?.current === dismiss) closeActive.current = null; };
  }, [closeActive, dismiss, suppressed]);

  return (
    <Popover
      trigger="hover"
      placement="rightTop"
      mouseEnterDelay={0.35}
      mouseLeaveDelay={0.15}
      open={open && !suppressed}
      onOpenChange={(next) => setOpen(next && !suppressed && !dismissed.current)}
      onPointerEnter={enter}
      onFocusCapture={enter}
      onPointerDownCapture={dismiss}
      onClickCapture={dismiss}
      onContextMenuCapture={dismiss}
      onKeyDownCapture={dismiss}
      className={`desktop-agent-hover-card ${className}`}
      content={content(dismiss)}
    >
      {children}
    </Popover>
  );
}
