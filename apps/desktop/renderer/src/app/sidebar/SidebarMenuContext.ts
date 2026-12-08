import { createContext } from 'react';

/** Portalled menus still bubble React events through their sidebar row. */
export const SidebarMenuOpenContext = createContext(false);

/** Align row menus with the leading icons, including menus opened from indented chats. */
export function sidebarMenuAnchorRect(anchor: Element): DOMRect {
  const bounds = anchor.getBoundingClientRect();
  const leadingIcon = anchor.closest('.desktop-agent-sidebar')?.querySelector('.desktop-agent-sidebar__top-actions .desktop-agent-command__icon');
  if (!leadingIcon) return bounds;
  const left = leadingIcon.getBoundingClientRect().left;
  return new DOMRect(left, bounds.top, Math.max(0, bounds.right - left), bounds.height);
}
