import type { Point } from '../design-geometry.js';
import { designPrototypeBoardFor } from '../prototype/design-prototype.js';
import { reviewKey, reviewMention, type ReviewContext } from './design-review.js';

export type CommentTarget = Point & { layerId: string };
export type DesignComment = CommentTarget & {
  id: string;
  number: number;
  text: string;
  state: 'draft' | 'sent' | 'resolved';
};

export function commentStorageKey(context: ReviewContext) {
  // Keep existing canvas comments at their original storage key.
  return 'setsuna:design-comments:' + JSON.stringify([reviewKey(context), null, null]);
}

export function pendingComments({ document, scene }: ReviewContext, items: DesignComment[], board?: string) {
  return items.filter(({ state, layerId }) => state === 'draft' && Object.hasOwn(document.nodes, layerId)
    && scene[layerId]?.visible && (!board || designPrototypeBoardFor(layerId, scene) === board));
}

export function readComments(key: string): DesignComment[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(data) ? data.filter((item) => item && typeof item.id === 'string' && typeof item.layerId === 'string'
      && typeof item.text === 'string' && Number.isInteger(item.number) && Number.isFinite(item.x) && Number.isFinite(item.y)
      && ['draft', 'sent', 'resolved'].includes(item.state)) : [];
  } catch { return []; }
}

// Storage events reach other windows. Views in this renderer need the same notification.
const changes = new EventTarget();
export function observeComments(key: string, refresh: () => void) {
  const onStorage = (event: StorageEvent) => { if (!event.key || event.key === key) refresh(); };
  changes.addEventListener(key, refresh);
  window.addEventListener('storage', onStorage);
  return () => {
    changes.removeEventListener(key, refresh);
    window.removeEventListener('storage', onStorage);
  };
}

async function withLock<T>(key: string, run: () => T | Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request(key, run) : run();
}

export function updateComments(key: string, change: (current: DesignComment[]) => DesignComment[]) {
  return withLock(key, () => {
    const next = change(readComments(key));
    if (next.length) localStorage.setItem(key, JSON.stringify(next));
    else localStorage.removeItem(key);
    changes.dispatchEvent(new Event(key));
  });
}

// Serialize sends separately so other windows can keep editing while the chat responds.
export function sendComments(key: string, pending: DesignComment[], send: (batch: DesignComment[]) => Promise<boolean>,
  onSaveError?: () => void) {
  return withLock(key + ':send', async () => {
    const requested = new Map(pending.map(item => [item.id, item.text]));
    const batch = readComments(key).filter(item => item.state === 'draft' && requested.get(item.id) === item.text);
    if (!batch.length || !await send(batch)) return false;
    const accepted = new Map(batch.map(item => [item.id, item.text]));
    // Chat has accepted this turn. A local write failure must not prompt a second submission.
    await updateComments(key, current => current.map(item =>
      item.state === 'draft' && accepted.get(item.id) === item.text ? { ...item, state: 'sent' } : item)).catch(onSaveError);
    return true;
  });
}

export function commentRequest(context: ReviewContext, comments: DesignComment[], instruction: string) {
  const lines = [instruction];
  for (const { layerId, x, y, text, number } of comments) {
    const size = context.scene[layerId];
    const point = '(' + Math.round(x * size.width) + ', ' + Math.round(y * size.height) + ')';
    const reference = reviewMention(context, layerId) + ' ';
    lines.push('#' + number + ' ' + reference + point + ' ' + text);
  }
  return lines.join('\n');
}
