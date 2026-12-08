import { useState } from 'react';
import { orderSidebarItems, parseSidebarOrders, SIDEBAR_ORDER_STORAGE_KEY } from '../sidebar/sidebarOrder.js';

type SidebarContentGroup = 'chat' | 'pull-requests' | 'automation' | 'capabilities' | 'settings';
export type SidebarLocation = SidebarContentGroup | 'design-canvas' | null;
type SidebarTransition = 'forward' | 'backward' | 'enter' | 'resize';

const MOVABLE_SIDEBAR_ORDER: readonly { id: Exclude<SidebarContentGroup, 'chat'> }[] = [
  { id: 'pull-requests' },
  { id: 'capabilities' },
  { id: 'automation' },
  { id: 'settings' },
];

function readSidebarOrder(): readonly SidebarContentGroup[] {
  try {
    const saved = typeof localStorage === 'undefined'
      ? []
      : parseSidebarOrders(localStorage.getItem(SIDEBAR_ORDER_STORAGE_KEY))['navigation-shortcuts'] ?? [];
    return ['chat', ...orderSidebarItems(MOVABLE_SIDEBAR_ORDER, saved).map(({ id }) => id)];
  } catch {
    return ['chat', ...MOVABLE_SIDEBAR_ORDER.map(({ id }) => id)];
  }
}

function sidebarTransition(from: SidebarLocation, to: SidebarLocation): SidebarTransition | undefined {
  if (!to || from === 'design-canvas' || to === 'design-canvas') return undefined;
  if (!from) return 'enter';
  const order = readSidebarOrder();
  return order.indexOf(to) >= order.indexOf(from) ? 'forward' : 'backward';
}

/** Only a collapse or expansion within the same sidebar should animate its width. */
export function useSidebarContentTransition(location: SidebarLocation, collapsed: boolean) {
  const [state, setState] = useState<{
    location: SidebarLocation;
    collapsed: boolean;
    transition?: SidebarTransition;
  }>({ location, collapsed });
  if (state.location !== location || state.collapsed !== collapsed) {
    const transition = state.location === location ? 'resize' : sidebarTransition(state.location, location);
    setState({ location, collapsed, transition });
  }
  return state.transition;
}
