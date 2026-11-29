import type { RuntimeMessageAttachment } from '@setsuna-desktop/contracts';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChatImageAttachmentOutcome, ChatImageAttachmentRequest } from '../../../app/types.js';

type AttachmentRequestResolver = (outcome: ChatImageAttachmentOutcome) => void;

/** 将 ChatComposer 外部的图像来源桥接到其私有附件托盘。 */
export function useChatImageAttachmentRequest(composerKey: string) {
  const owner = useMemo(() => ({ composerKey }), [composerKey]);
  const activeOwner = useRef<typeof owner | null>(null);
  const [scopedRequest, setScopedRequest] = useState<{ owner: typeof owner; request: ChatImageAttachmentRequest } | null>(null);
  const requestIdRef = useRef(0);
  const pending = useRef<{ id: number; resolve: AttachmentRequestResolver } | null>(null);

  useLayoutEffect(() => {
    activeOwner.current = owner;
    return () => {
      activeOwner.current = null;
      pending.current?.resolve('unavailable');
      pending.current = null;
    };
  }, [owner]);

  const requestImageAttachment = useCallback((attachment: RuntimeMessageAttachment) => {
    // A native capture may complete after this composer has switched, unmounted or reopened.
    if (activeOwner.current !== owner) return Promise.resolve<ChatImageAttachmentOutcome>('unavailable');
    pending.current?.resolve('unavailable');
    const requestId = ++requestIdRef.current;
    return new Promise<ChatImageAttachmentOutcome>((resolve) => {
      pending.current = { id: requestId, resolve };
      setScopedRequest({ owner, request: { attachment, requestId } });
    });
  }, [owner]);

  const resolveImageAttachmentRequest = useCallback((requestId: number, outcome: ChatImageAttachmentOutcome) => {
    if (pending.current?.id !== requestId) return;
    pending.current.resolve(outcome);
    pending.current = null;
    setScopedRequest(null);
  }, []);

  const imageAttachmentRequest = scopedRequest?.owner === owner
    ? scopedRequest.request
    : null;

  return {
    imageAttachmentRequest,
    requestImageAttachment,
    resolveImageAttachmentRequest,
  };
}
