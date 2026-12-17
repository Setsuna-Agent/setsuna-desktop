import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { Point } from '../design-geometry.js';
import { reviewMention, type ReviewContext } from './design-review.js';

export type CommentTarget = Point & { layerId: string };
export type DesignComment = CommentTarget & {
  id: string;
  number: number;
  text: string;
  state: 'draft' | 'sent' | 'resolved';
};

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

async function withLock(key: string, run: () => void | Promise<void>) {
  if (navigator.locks) await navigator.locks.request(key, run);
  else await run();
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
export function sendComments(key: string, pending: DesignComment[], send: (batch: DesignComment[]) => Promise<boolean>) {
  return withLock(key + ':send', async () => {
    const requested = new Map(pending.map(item => [item.id, item.text]));
    const batch = readComments(key).filter(item => item.state === 'draft' && requested.get(item.id) === item.text);
    if (!batch.length || !await send(batch)) return;
    const accepted = new Map(batch.map(item => [item.id, item.text]));
    await updateComments(key, current => current.map(item =>
      item.state === 'draft' && accepted.get(item.id) === item.text ? { ...item, state: 'sent' } : item));
  });
}

export function commentRequest(context: ReviewContext, comments: DesignComment[], t: RendererTranslate) {
  const lines = [t('feature.design.review.designRequest')];
  for (const { layerId, x, y, text, number } of comments) {
    const size = context.scene[layerId];
    const point = '(' + Math.round(x * size.width) + ', ' + Math.round(y * size.height) + ')';
    const reference = reviewMention(context, layerId) + ' ';
    lines.push('#' + number + ' ' + reference + point + ' ' + text);
  }
  return lines.join('\n');
}
