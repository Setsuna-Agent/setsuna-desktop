import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { DesignCanvasSelection, DesignPickIntent } from './DesignChatBridge.js';
import type { DesignDocument, DesignDocumentRef } from '../../contracts/index.js';
import type { DesignScene } from '../design-layout.js';
import { designSelectionReference, type DesignFeedback } from '../review/design-review.js';

type BeginPick = Parameters<DesignCanvasSelection['subscribePicks']>[0];

export function useDesignChatPicks(document: DesignDocument, scene: DesignScene, options: {
  ref: DesignDocumentRef;
  running: boolean;
  connect?(canvas: DesignCanvasSelection): () => void;
  show(ids: readonly string[]): void;
  unavailable(): void;
}) {
  const latest = useRef({ document, options });
  useLayoutEffect(() => { latest.current = { document, options }; });
  const reveal = useCallback<DesignCanvasSelection['reveal']>(({ documentId, ids }) => {
    const current = latest.current;
    if (documentId !== current.document.documentId || ids.some((id) => !Object.hasOwn(current.document.nodes, id))) {
      current.options.unavailable();
      return;
    }
    current.options.show(ids);
  }, []);
  const listener = useRef<BeginPick>();
  const showChatRef = useRef<() => void>(null);
  const subscribePicks = useCallback((next: BeginPick) => {
    listener.current = next;
    return () => { if (listener.current === next) listener.current = undefined; };
  }, []);
  const feedback = useRef<DesignFeedback>();
  const subscribeFeedback = useCallback<NonNullable<DesignCanvasSelection['subscribeFeedback']>>((send, renderRefinement) => {
    const connection = { send, renderRefinement };
    feedback.current = connection;
    return () => { if (feedback.current === connection) feedback.current = undefined; };
  }, []);
  const renderRefinement = useCallback<NonNullable<DesignFeedback['renderRefinement']>>(
    props => feedback.current?.renderRefinement?.(props), []);
  // Sending can create a thread before the first turn starts. Keep the original target through both phases.
  const [refinement, setRefinement] = useState<{ targets: readonly string[]; sending: boolean }>();
  const sendFeedback = useCallback<DesignFeedback['send']>(async (input, request) => {
    const send = feedback.current?.send;
    if (!send) return false;
    if (!request) return send(input);
    const pending = { targets: request.targets, sending: true };
    setRefinement(pending);
    let accepted = false;
    try {
      accepted = await send(input, request);
      return accepted;
    } finally {
      setRefinement(current => current !== pending ? current : accepted ? { ...pending, sending: false } : undefined);
    }
  }, []);
  useLayoutEffect(() => {
    if (refinement && !refinement.sending && !options.running) setRefinement(undefined);
  }, [refinement, options.running]);
  const connect = options.connect;
  useLayoutEffect(() => connect?.({ subscribePicks, subscribeFeedback, reveal }), [connect, subscribePicks, subscribeFeedback, reveal]);

  function beginSelection(intent: DesignPickIntent) {
    const begin = listener.current;
    const finish = begin?.(intent);
    if (!finish) return;
    // A gesture can outlive the draft it started in.
    return (ids: readonly string[]) => {
      if (begin !== listener.current) return;
      finish(ids.length ? designSelectionReference({ document, scene, ref: options.ref }, ids) : null);
    };
  }
  function addToChat(ids: readonly string[]) {
    // The layers tab keeps the draft mounted but only a visible composer subscribes to canvas picks.
    if (!listener.current && showChatRef.current) flushSync(showChatRef.current);
    const insert = beginSelection('append');
    insert?.(ids);
    return Boolean(insert);
  }
  const beginPick = (additive: boolean) => beginSelection(additive ? 'toggle' : 'select');
  return { beginPick, addToChat, showChatRef, subscribePicks, reveal, subscribeFeedback, sendFeedback, renderRefinement, refining: refinement?.targets };
}
