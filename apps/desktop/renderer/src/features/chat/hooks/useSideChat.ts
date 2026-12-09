import type {
  AnswerRuntimeApprovalInput,
  CoreRuntimeEvent,
  DesktopRuntimeClient,
  RuntimeConfiguredModelReference,
  RuntimeConfigState,
  RuntimeThread,
} from '@setsuna-desktop/contracts';
import type { ReviewTarget } from '@setsuna-desktop/feature-review/contracts';
import { isCoreRuntimeEvent } from '@setsuna-desktop/contracts';
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  activeTurnIdFromThreadSnapshot,
  applyCurrentThreadEventBatch,
  isThreadContextCompacting,
} from '../../../services/runtime-client/runtimeThreadState.js';
import { useIdentityRequestGuard } from '../../../shared/hooks/useIdentityRequestGuard.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { useRendererFeatureEvents } from '../../../composition/renderer-feature-events-context.js';
import { useSideConversationFeatureService } from '../../../composition/SideConversationFeatureBoundary.js';
import { useReviewFeatureService } from '../../../composition/ReviewFeatureBoundary.js';
import { startThreadReview } from '../../workspace/hooks/startThreadReview.js';
import { chatComposerTargetIdentity, useChatComposerSession } from './useChatComposerSession.js';
import { useChatTurnActions } from './useChatTurnActions.js';

type SideChatOptions = {
  activeProjectId: string | null;
  client: DesktopRuntimeClient;
  config: RuntimeConfigState | null;
  parentThread: RuntimeThread | null;
  reloadThreads: () => Promise<unknown>;
  setError: Dispatch<SetStateAction<string | null>>;
};

/**
 * 维护右侧对话自己的线程快照和 SSE 订阅，避免它与主对话共享草稿或活动 turn。
 */
export function useSideChat({
  activeProjectId,
  client,
  config,
  parentThread,
  reloadThreads,
  setError,
}: SideChatOptions) {
  const { locale, t } = useI18n();
  const featureEvents = useRendererFeatureEvents();
  const sideConversationService = useSideConversationFeatureService();
  const review = useReviewFeatureService();
  const [currentThread, setCurrentThreadState] = useState<RuntimeThread | null>(null);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const [contextCompactingThreadId, setContextCompactingThreadId] = useState<string | null>(null);
  const terminalTurnIdsRef = useRef<Set<string>>(new Set());
  const currentThreadLastSeqRef = useRef(0);
  const currentThreadRef = useRef<RuntimeThread | null>(currentThread);
  const parentThreadId = parentThread?.id ?? null;
  const threadId = currentThread?.id ?? null;
  const {
    claimForThread: claimComposerForThread,
    composerKey,
    attachmentStore,
    draft,
    draftSkillReferences,
    draftSendIntent,
    retrievingQueuedInput,
    draftWorkspaceReferences,
    reset: resetComposer,
    setDraft,
  } = useChatComposerSession(chatComposerTargetIdentity(
    threadId,
    threadId ? null : parentThreadId ? `side:${parentThreadId}` : 'side:unavailable',
  ), client);
  const contextRequests = useIdentityRequestGuard(threadId ?? `new-side-thread:${parentThreadId ?? 'unavailable'}`);
  const creationRequests = useIdentityRequestGuard(`side-conversation-owner:${parentThreadId ?? 'unavailable'}`);
  const reviewRequests = useIdentityRequestGuard(composerKey);
  const threadIdRef = useRef(threadId);
  threadIdRef.current = threadId;
  const contextCompacting = isThreadContextCompacting(contextCompactingThreadId, threadId);
  const effectiveActiveTurnId = activeTurnId ?? activeTurnIdFromThreadSnapshot(currentThread, terminalTurnIdsRef.current);
  if (currentThreadRef.current?.id !== threadId) {
    currentThreadLastSeqRef.current = currentThread?.lastSeq ?? 0;
  } else {
    currentThreadLastSeqRef.current = Math.max(
      currentThreadLastSeqRef.current,
      currentThread?.lastSeq ?? 0,
    );
  }
  currentThreadRef.current = currentThread;

  const setCurrentThread = useCallback<Dispatch<SetStateAction<RuntimeThread | null>>>(
    (action) => {
      const next = typeof action === 'function' ? action(currentThreadRef.current) : action;
      currentThreadRef.current = next;
      currentThreadLastSeqRef.current = next?.lastSeq ?? 0;
      setCurrentThreadState(next);
    },
    [],
  );

  useEffect(() => {
    const staleThreadId = currentThreadRef.current?.id;
    if (staleThreadId) void sideConversationService.discard(staleThreadId).catch(() => undefined);
    // Side context is bound to one primary thread; changing the primary starts
    // a fresh snapshot and disposes the previous transient fork.
    setCurrentThread(null);
    resetComposer();
    setActiveTurnId(null);
    terminalTurnIdsRef.current.clear();
  }, [parentThreadId, resetComposer, sideConversationService]);

  useEffect(() => () => {
    // setCurrentThread updates this ref synchronously, so cleanup also sees a
    // thread accepted immediately before React has committed the next render.
    const staleThreadId = currentThreadRef.current?.id;
    if (staleThreadId) void sideConversationService.discard(staleThreadId).catch(() => undefined);
  }, [sideConversationService]);

  useEffect(() => {
    if (!threadId) return undefined;
    return client.subscribeEvents(threadId, currentThreadLastSeqRef.current, (batch) => {
      const current = currentThreadRef.current;
      const projection = applyCurrentThreadEventBatch(current, batch);
      if (!projection.resynced && (
        projection.thread === current || !projection.acceptedEvents.length
      )) return;
      setCurrentThread(projection.thread);

      if (projection.resynced) {
        if (projection.thread) {
          featureEvents.resync(projection.thread.id, projection.thread.lastSeq);
        }
        terminalTurnIdsRef.current.clear();
        setActiveTurnId(activeTurnIdFromThreadSnapshot(
          projection.thread,
          terminalTurnIdsRef.current,
        ));
        void reloadThreads();
      }

      for (const event of projection.acceptedEvents) featureEvents.accept(event);
      const coreEvents = projection.acceptedEvents.filter(isCoreRuntimeEvent);
      const activeTurnEvents = coreEvents.filter((event) => (
        event.type === 'turn.started' || isTerminalSideChatEvent(event)
      ));
      for (const event of activeTurnEvents) {
        if (!event.turnId) continue;
        if (event.type === 'turn.started') terminalTurnIdsRef.current.delete(event.turnId);
        else terminalTurnIdsRef.current.add(event.turnId);
      }
      if (activeTurnEvents.length) {
        setActiveTurnId((active) => activeTurnEvents.reduce<string | null>((next, event) => {
          if (!event.turnId) return next;
          if (event.type === 'turn.started') return event.turnId;
          return next === event.turnId ? null : next;
        }, active));
        void reloadThreads();
      }
      for (const event of coreEvents) {
        if (event.type === 'runtime.error') setError(event.payload.message);
      }
    });
  }, [client, featureEvents, reloadThreads, setError, threadId]);

  useEffect(() => {
    if (!effectiveActiveTurnId || !threadId) return undefined;
    let cancelled = false;
    let timeoutId: number | undefined;
    const poll = async () => {
      try {
        const snapshot = await client.getThread(threadId);
        if (cancelled) return;
        setCurrentThread((current) => (!current || current.id !== threadId || snapshot.lastSeq >= current.lastSeq ? snapshot : current));
        const snapshotTurnId = activeTurnIdFromThreadSnapshot(snapshot, terminalTurnIdsRef.current);
        if (!snapshotTurnId) {
          terminalTurnIdsRef.current.add(effectiveActiveTurnId);
          setActiveTurnId((current) => (current === effectiveActiveTurnId ? null : current));
          void reloadThreads();
          return;
        }
        if (snapshotTurnId !== effectiveActiveTurnId) setActiveTurnId(snapshotTurnId);
      } catch (error) {
        if (!cancelled) setError(error instanceof Error ? error.message : String(error));
      }
      if (!cancelled) timeoutId = window.setTimeout(poll, 1000);
    };
    timeoutId = window.setTimeout(poll, 350);
    return () => {
      cancelled = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [client, effectiveActiveTurnId, reloadThreads, setError, threadId]);

  const createSideConversation = useCallback(async () => {
    if (!parentThreadId) throw new Error(t('feature.sideConversation.error.openMainFirst'));
    return sideConversationService.create(parentThreadId, creationRequests.begin());
  }, [creationRequests, parentThreadId, sideConversationService, t]);

  const actions = useChatTurnActions({
    activeProjectId,
    activeTurnId: effectiveActiveTurnId,
    claimComposerForThread,
    client,
    config,
    composerKey,
    createThread: createSideConversation,
    currentThread,
    draft,
    reloadThreads,
    setActiveTurnId,
    setCurrentThread,
    setDraft,
    setError,
    terminalTurnIdsRef,
  });

  const clearContext = useCallback(async () => {
    if (!currentThread) return null;
    const isCurrentRequest = contextRequests.begin();
    const updated = await client.clearThreadContext(currentThread.id);
    if (isCurrentRequest()) setCurrentThread(updated);
    await reloadThreads();
    return updated;
  }, [client, contextRequests, currentThread, reloadThreads]);

  const compactContext = useCallback(async () => {
    if (!currentThread || contextCompacting) return null;
    const requestedThreadId = currentThread.id;
    const isCurrentRequest = contextRequests.begin();
    setContextCompactingThreadId(requestedThreadId);
    try {
      const updated = await client.compactThreadContext(requestedThreadId);
      if (isCurrentRequest()) {
        setCurrentThread((current) => (
          current?.id === requestedThreadId && updated.lastSeq >= current.lastSeq ? updated : current
        ));
      }
      await reloadThreads();
      return updated;
    } finally {
      setContextCompactingThreadId((current) => current === requestedThreadId ? null : current);
    }
  }, [client, contextCompacting, contextRequests, currentThread, reloadThreads]);

  const answerApproval = useCallback(async (approvalId: string, input: AnswerRuntimeApprovalInput) => {
    await client.answerApproval(approvalId, input.userInputResponse ? { ...input, threadId } : input);
    if (!threadId) return;
    const requestedThreadId = threadId;
    const updated = await client.getThread(requestedThreadId);
    if (threadIdRef.current === requestedThreadId) {
      setCurrentThread((current) => (!current || updated.lastSeq >= current.lastSeq ? updated : current));
    }
  }, [client, threadId]);

  const startReview = useCallback(async (
    target: ReviewTarget,
    modelSelection?: RuntimeConfiguredModelReference,
  ) => {
    const isCurrentRequest = reviewRequests.begin();
    if (isCurrentRequest()) setError(null);
    try {
      const started = await startThreadReview({
        activeProjectId,
        client,
        currentThread,
        language: locale,
        modelSelection,
        onThreadCreated: async (thread) => {
          if (isCurrentRequest()) {
            claimComposerForThread(thread.id);
            setCurrentThread(thread);
          }
          await reloadThreads();
        },
        review,
        t,
        target,
      });
      if (isCurrentRequest()) setActiveTurnId(started.turnId);
      return started;
    } catch (unknownError) {
      if (isCurrentRequest()) {
        setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
      }
      throw unknownError;
    }
  }, [activeProjectId, claimComposerForThread, client, currentThread, locale, reloadThreads, review, reviewRequests, setError, t]);

  return useMemo(() => ({
    actions,
    activeTurnId: effectiveActiveTurnId,
    answerApproval,
    clearContext,
    composerKey,
    attachmentStore,
    compactContext,
    contextCompacting,
    currentThread,
    draft,
    setDraft,
    startReview,
    draftSkillReferences,
    draftSendIntent,
    retrievingQueuedInput,
    draftWorkspaceReferences,
  }), [
    actions,
    answerApproval,
    clearContext,
    composerKey,
    attachmentStore,
    compactContext,
    contextCompacting,
    currentThread,
    draft,
    effectiveActiveTurnId,
    draftSkillReferences,
    draftSendIntent,
    retrievingQueuedInput,
    draftWorkspaceReferences,
    setDraft,
    startReview,
  ]);
}

function isTerminalSideChatEvent(event: CoreRuntimeEvent): boolean {
  return event.type === 'turn.completed'
    || event.type === 'turn.cancelled'
    || event.type === 'runtime.error';
}
