import { useCallback, useSyncExternalStore } from 'react';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { useToast } from '@setsuna-desktop/renderer-ui';
import { commentRequest, commentStorageKey, pendingComments, readComments, sendComments, type DesignComment } from './design-comments.js';
import { reviewKey, reviewMention, type RefinementRequest, type ReviewContext } from './design-review.js';

type Request = { kind: 'continue'; board: string } | { kind: 'comments'; items: DesignComment[] }
  | { kind: 'edit'; input: string; refinement?: RefinementRequest };

// Switching tools unmounts the toolbar. Keep a single handoff per draft until chat accepts or rejects it.
const pending = new Map<string, Request['kind']>();
const changes = new EventTarget();

export function useDesignReviewRequest(context: ReviewContext, t: RendererTranslate) {
  const key = reviewKey(context);
  const toast = useToast();
  const subscribe = useCallback((refresh: () => void) => {
    changes.addEventListener(key, refresh);
    return () => changes.removeEventListener(key, refresh);
  }, [key]);
  const active = useSyncExternalStore(subscribe, () => pending.get(key));

  async function deliver(request: Request) {
    if (request.kind === 'edit') return context.send(request.input, request.refinement);
    const storage = commentStorageKey(context);
    // Lead with the whole adopted board, even when the user has a child layer selected.
    const input = request.kind === 'continue'
      ? reviewMention(context, request.board) + ' ' + t('feature.design.review.continueRequest')
      : t('feature.design.review.designRequest');
    const items = request.kind === 'comments' ? request.items : pendingComments(context, readComments(storage), request.board);
    if (request.kind === 'continue' && !items.length) return context.send(input);
    return sendComments(storage, items, batch => context.send(commentRequest(context, batch, input)),
      () => toast.error(t('feature.design.review.saveError')));
  }

  async function submit(request: Request) {
    if (pending.has(key)) return false;
    pending.set(key, request.kind);
    changes.dispatchEvent(new Event(key));
    try {
      const accepted = await deliver(request).catch(() => false);
      if (!accepted) toast.error(t(request.kind === 'comments' ? 'feature.design.review.sendError' : 'feature.design.review.requestError'));
      return accepted;
    } finally {
      pending.delete(key);
      changes.dispatchEvent(new Event(key));
    }
  }

  return { busy: !!active, continuing: active === 'continue', submit };
}
