import { useRef } from 'react';
import { orderSidebarItems, parseSidebarOrders, SIDEBAR_ORDER_STORAGE_KEY } from '../sidebar/sidebarOrder.js';

export type SidebarContentGroup = 'chat' | 'pull-requests' | 'automation' | 'capabilities' | 'settings';
export type SidebarContentTransition = 'forward' | 'backward' | 'enter';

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

/** Track sidebar section switches synchronously so the incoming sidebar mounts with its transition direction. */
export function useSidebarContentTransition(group: SidebarContentGroup | null): SidebarContentTransition | undefined {
  const previous = useRef<{ group: SidebarContentGroup | null; transition: SidebarContentTransition | undefined }>({
    group,
    transition: undefined,
  });
  if (previous.current.group !== group) {
    const from = previous.current.group;
    let transition: SidebarContentTransition | undefined;
    if (group) {
      if (!from) {
        transition = 'enter';
      } else {
        const order = readSidebarOrder();
        transition = order.indexOf(group) >= order.indexOf(from) ? 'forward' : 'backward';
      }
    }
    previous.current = { group, transition };
  }
  return previous.current.transition;
}
