import {
  isRuntimeInputMessageAttachment,
  type RuntimeMessage,
  type RuntimeThread,
} from '@setsuna-desktop/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatComposerSendOptions } from '../composer/chatComposerSendOptions.js';
import { createChatTurnClientId } from './chatTurnSubmission.js';
import { shouldQueueComposerTurn } from './useChatTurnActions.js';

type Submission = {
  request: { clientId: string; composerKey: string };
  thread?: ReturnType<typeof submissionThread>;
  message?: RuntimeMessage;
  submitting: boolean;
};

function submissionThread(thread: RuntimeThread) {
  return { id: thread.id, lastSeq: thread.lastSeq, messageOffset: thread.messagePage?.total ?? thread.messages.length };
}

/** Pending bubbles are presentation only; runtime messages remain the persisted source of truth. */
export function useChatSendPresentation({ activeTurnId, composerKey, currentThread, draft, messages, onSend }: {
  activeTurnId: string | null;
  composerKey: string;
  currentThread: RuntimeThread | null;
  draft: string;
  messages: RuntimeMessage[];
  onSend: (value?: string, options?: ChatComposerSendOptions) => Promise<boolean>;
}) {
  // The composer can unmount during selection. Never carry its model preferences into a different chat.
  const latest = useRef<{ composerKey: string; options: ChatComposerSendOptions }>();
  const rememberExternalOptions = useCallback((options: ChatComposerSendOptions) => {
    latest.current = { composerKey, options };
  }, [composerKey]);
  const getExternalOptions = useCallback(() =>
    latest.current?.composerKey === composerKey ? latest.current.options : undefined, [composerKey]);

  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const threadId = currentThread?.id;
  // The draft owns the first bubble until the send resolves its runtime thread.
  const visibleSubmissions = useMemo(() => submissions.filter((submission) => (
    submission.thread?.id === threadId && (threadId !== undefined || submission.request.composerKey === composerKey)
  )), [composerKey, threadId, submissions]);
  const confirmedClientIds = useMemo(() => new Set([
    ...messages.map((message) => message.clientId),
    ...(currentThread?.queuedTurnInputs ?? []).map((input) => input.clientId),
  ].filter((id): id is string => Boolean(id))), [currentThread?.queuedTurnInputs, messages]);
  const historyRevision = currentThread?.contextBudgetInvalidatedAtSeq ?? 0;
  const windowStart = currentThread?.messagePage?.nextBefore ?? 0;
  const retired = useMemo(() => new Set(visibleSubmissions.flatMap(({ message, request, thread, submitting }) => {
    if (!message) return [];
    // A background echo can be outside the current page or removed by a history edit.
    // The HTTP acceptance alone says nothing about whether the message has been persisted.
    const historyReplaced = !submitting && thread && (historyRevision > thread.lastSeq || windowStart > thread.messageOffset);
    return confirmedClientIds.has(request.clientId) || historyReplaced ? [request] : [];
  })), [confirmedClientIds, historyRevision, visibleSubmissions, windowStart]);
  const pendingMessages = useMemo(() => visibleSubmissions.flatMap(({ message, request }) => (
    message && !retired.has(request) ? [message] : []
  )), [retired, visibleSubmissions]);
  const submitting = visibleSubmissions.some((submission) => submission.submitting);

  useEffect(() => {
    if (!retired.size) return;
    setSubmissions((current) => current.flatMap((submission) => {
      if (!retired.has(submission.request)) return [submission];
      // Keep the send lock after an early echo, but never resurrect its bubble if history changes.
      return submission.submitting ? [{ ...submission, message: undefined }] : [];
    }));
  }, [retired]);

  const sendInput = useCallback(async (value?: string, options: ChatComposerSendOptions = {}) => {
    const input = (value ?? draft).trim();
    const attachments = (options.attachments ?? []).filter(isRuntimeInputMessageAttachment);
    if (!input && !attachments.length) return false;
    const clientId = options.clientId ?? createChatTurnClientId();
    const message: RuntimeMessage | undefined = shouldQueueComposerTurn(activeTurnId, options) ? undefined : {
      id: `pending_${clientId}`, clientId, role: 'user', status: 'complete',
      createdAt: new Date().toISOString(), content: input, attachments, skillReferences: options.skillReferences,
    };
    const request = { composerKey, clientId };
    // Insert before any workspace checks or thread creation can yield to the runtime bridge.
    const thread = currentThread ? submissionThread(currentThread) : undefined;
    setSubmissions((current) => [...current, { request, thread, message, submitting: true }]);
    let sent = false;
    try {
      sent = await onSend(value, {
        ...options,
        clientId,
        onThreadResolved: (destination) => {
          if (destination.id !== thread?.id || destination.lastSeq !== thread?.lastSeq) {
            const resolved = submissionThread(destination);
            setSubmissions((current) => current.map((submission) => submission.request === request ? { ...submission, thread: resolved } : submission));
          }
          options.onThreadResolved?.(destination);
        },
      });
      return sent;
    } finally {
      setSubmissions((current) => current.flatMap((submission) => {
        if (submission.request !== request) return [submission];
        return sent && submission.message ? [{ ...submission, submitting: false }] : [];
      }));
    }
  }, [activeTurnId, composerKey, currentThread, draft, onSend]);

  return { pendingMessages, sendInput, submitting, rememberExternalOptions, getExternalOptions };
}
