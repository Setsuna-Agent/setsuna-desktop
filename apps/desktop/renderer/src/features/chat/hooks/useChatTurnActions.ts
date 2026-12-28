import {
  isRuntimeInputMessageAttachment,
  type CreateThreadWorkspaceInput,
  type MessagePatch,
  type DesktopRuntimeClient,
  type RuntimeConfigState,
  type RuntimeEditorContext,
  type RuntimeThread,
} from '@setsuna-desktop/contracts';
import { AnswerServiceContext } from '../generative-ui/answerService.js';
import { useContext, useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { reportRendererError } from '../../../shared/lib/rendererDiagnostics.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { useIdentityRequestGuard } from '../../../shared/hooks/useIdentityRequestGuard.js';
import { isRuntimeTransportFailure } from '../../../services/runtime-client/runtimeClientErrors.js';
import {
  createChatTurnClientId,
  reconcileChatTurnSubmission,
} from './chatTurnSubmission.js';
import { useQueuedTurnInputActions, type PrepareChatTurn } from './useQueuedTurnInputActions.js';
import { chatThreadModelSelection } from '../chatModelSelection.js';
import type { SetChatComposerDraft } from './useChatComposerSession.js';
import type { ChatComposerSendOptions } from '../composer/chatComposerSendOptions.js';
import { createChatComposerModelCapabilities } from '../composer/chatComposerModeState.js';
import { readChatModelThinkingSelection } from '../composer/chatThinkingPreferences.js';

type ChatTurnSendOptions = ChatComposerSendOptions & CreateThreadWorkspaceInput & {
  /** External inputs own their retry state and must not consume or restore the composer draft. */
  preserveDraft?: boolean;
};

export function useChatTurnActions({
  activeProjectId,
  activeTurnId,
  beforeSend,
  prepareTurn,
  claimComposerForThread,
  client,
  config = null,
  composerKey,
  createThread,
  currentThread,
  draft,
  expandProject,
  reloadThreads,
  setActiveTurnId,
  setCurrentThread,
  setDraft,
  setError,
  terminalTurnIdsRef,
}: {
  activeProjectId: string | null;
  activeTurnId: string | null;
  beforeSend?: () => Promise<boolean>;
  prepareTurn?: PrepareChatTurn;
  claimComposerForThread: (threadId: string) => void;
  client: DesktopRuntimeClient;
  config?: RuntimeConfigState | null;
  composerKey: string;
  createThread?: () => Promise<RuntimeThread>;
  currentThread: RuntimeThread | null;
  draft: string;
  expandProject?: (projectId: string) => void;
  reloadThreads: () => Promise<unknown>;
  setActiveTurnId: Dispatch<SetStateAction<string | null>>;
  setCurrentThread: Dispatch<SetStateAction<RuntimeThread | null>>;
  setDraft: SetChatComposerDraft;
  setError: Dispatch<SetStateAction<string | null>>;
  terminalTurnIdsRef: MutableRefObject<Set<string>>;
}) {
  const { t } = useI18n();
  const answers = useContext(AnswerServiceContext);
  const actionRequests = useIdentityRequestGuard(composerKey);
  const queuedTurnActions = useQueuedTurnInputActions({
    actionRequests,
    client,
    currentThread,
    prepareTurn,
    reloadThreads,
    setActiveTurnId,
    setCurrentThread,
    setError,
    terminalTurnIdsRef,
  });
  const sendInput = useCallback(
    async (value?: string, options: ChatTurnSendOptions = {}) => {
      const { editorContext } = options;
      const text = value ?? draft;
      const input = editorContext ? text : text.trim();
      const attachments = (options.attachments ?? []).filter(isRuntimeInputMessageAttachment);
      if (!input.trim() && !attachments.length) return false;
      const isCurrentRequest = actionRequests.begin();
      const clientId = options.clientId ?? createChatTurnClientId();
      const separate = options.newThread === true;
      const destination = separate ? null : currentThread;
      // Canvas requests may write project files. Keep the originating checkout unless a location was chosen.
      const source = separate ? currentThread : null;
      const existingWorktreeId = options.existingWorktreeId ?? (options.workspaceMode ? undefined : source?.workspaceId);
      let submissionDispatched = false;
      let submissionThreadId: string | null = null;
      if (isCurrentRequest()) setError(null);
      try {
        if (beforeSend && (!await beforeSend() || !isCurrentRequest())) return false;
        let thread = destination ?? await (createThread ? createThread() : client.createThread({
          projectId: source?.projectId ?? activeProjectId ?? undefined,
          ...(options.workspaceMode ? { workspaceMode: options.workspaceMode } : {}),
          ...(existingWorktreeId ? { existingWorktreeId } : {}),
        }));
        // The send still belongs to this thread if navigation has released its draft.
        options.onThreadResolved?.(thread);
        if (!destination && !separate) {
          claimCreatedChatThreadForSend({
            activeProjectId,
            claimComposerForThread,
            expandProject,
            isCurrentRequest,
            setCurrentThread,
            thread,
          });
          if (createThread) {
            // Do not yield between accepting ownership of a side thread and
            // dispatching its first turn. Its panel may unmount during a refresh.
            void reloadThreads().catch(() => undefined);
          }
        }
        const threadId = thread.id;
        const modelSelection = options.modelSelection
          ?? (source ? chatThreadModelSelection(config, source).reference : null)
          ?? (!thread.modelBinding ? chatThreadModelSelection(config, thread).reference : null)
          ?? undefined;
        if (!destination && thread.modelBinding && modelSelection) {
          // Side conversations inherit the parent's binding at creation. Persist the model shown
          // in the empty side composer before starting its first turn.
          thread = await client.updateThread(threadId, { modelSelection });
          if (!separate && isCurrentRequest()) setCurrentThread(thread);
        }
        if (prepareTurn) {
          if (!isCurrentRequest()) return false;
          await prepareTurn(threadId, editorContext?.reference ?? input, clientId);
          if (!isCurrentRequest()) return false;
        }
        submissionThreadId = threadId;
        // A hidden draft may have been edited again while its first thread was being created.
        if (!options.preserveDraft) setDraft((current) => current.trim() === input ? '' : current);
        const startTurn = () => client.sendTurn(threadId, {
          ...(answers && { acceptedResponseFormats: [answers.format] }),
          attachments,
          clientId,
          input,
          ...(editorContext && { editorContext }),
          modelSelection,
          skillIds: options.skillIds,
          skillReferences: options.skillReferences,
          thinking: options.thinking === true,
          ...(options.thinking === true && options.thinkingEffort ? { thinkingEffort: options.thinkingEffort } : {}),
        });
        // Goal 无论线程当前是否空闲都先进入同一持久化入口；空闲时 runtime 会立刻
        // 原子消费并启动，忙碌时则保留完整附件、Skill 与 thinking 语义等待调度。
        submissionDispatched = true;
        const response = shouldQueueComposerTurn(separate ? null : activeTurnId, options)
          ? await client.queueTurnInput(threadId, {
              ...(answers && { acceptedResponseFormats: [answers.format] }),
              attachments,
              clientId,
              input,
              ...(editorContext && { editorContext }),
              kind: options.goalMode
                ? 'goal'
                : 'message',
              modelSelection,
              skillIds: options.skillIds,
              skillReferences: options.skillReferences,
              thinking: options.thinking,
              thinkingEffort: options.thinkingEffort,
            })
          : await startTurn();
        // Switching composers invalidates this request. Adopt a separate chat only after its first send
        // succeeds, so the original conversation retains its draft, attachments and retry state.
        if (isCurrentRequest()) {
          if (separate) setCurrentThread(thread);
          if (response.turnId && !terminalTurnIdsRef.current.has(response.turnId)) setActiveTurnId(response.turnId);
        }
        // Fetch the first primary summary only once the turn is accepted. A sidebar
        // failure must never block dispatch or turn a successful submission into a retry.
        if ((!destination && !createThread) || separate || !isCurrentRequest()) void reloadThreads().catch(() => undefined);
        return true;
      } catch (unknownError) {
        if (
          submissionDispatched
          && submissionThreadId
          && isRuntimeTransportFailure(unknownError)
        ) {
          const reconciled = await reconcileChatTurnSubmission(
            client,
            submissionThreadId,
            clientId,
          );
          if (reconciled) {
            if (isCurrentRequest()) {
              setCurrentThread(separate ? reconciled.thread : (current) => (
                current?.id === reconciled.thread.id
                && current.lastSeq > reconciled.thread.lastSeq
                  ? current
                  : reconciled.thread
              ));
              const reconciledActiveTurnId = reconciled.thread.activeTurnId;
              if (
                reconciledActiveTurnId
                && !terminalTurnIdsRef.current.has(reconciledActiveTurnId)
              ) {
                setActiveTurnId(reconciledActiveTurnId);
              }
              setError(null);
            }
            void reloadThreads().catch(() => undefined);
            return true;
          }
        }
        void reportRendererError(submissionDispatched ? 'send-dispatch' : 'send-prepare', unknownError);
        // setDraft is session-scoped; preserve retry input even after navigation.
        if (!options.preserveDraft) setDraft((current) => current || input, options.skillReferences);
        if (isCurrentRequest()) {
          setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
        }
        return false;
      }
    },
    [actionRequests, activeProjectId, activeTurnId, answers, beforeSend, prepareTurn, claimComposerForThread, client, config, createThread, currentThread, draft, expandProject, reloadThreads, setActiveTurnId, setCurrentThread, setDraft, setError, terminalTurnIdsRef],
  );

  const cancelActiveTurn = useCallback(async () => {
    if (!currentThread || !activeTurnId) return;
    const turnId = activeTurnId;
    await client.cancelTurn(currentThread.id, turnId);
    terminalTurnIdsRef.current.add(turnId);
    setActiveTurnId((current) => (current === turnId ? null : current));
  }, [activeTurnId, client, currentThread, setActiveTurnId, terminalTurnIdsRef]);

  const deleteMessages = useCallback(
    async (messageIds: string[]) => {
      if (!currentThread || activeTurnId) return;
      const ids = [...new Set(messageIds.map((id) => id.trim()).filter(Boolean))];
      if (!ids.length) return;
      const isCurrentRequest = actionRequests.begin();
      try {
        setError(null);
        const updated = await client.deleteMessages(currentThread.id, { messageIds: ids, scope: 'turns' });
        if (isCurrentRequest()) setCurrentThread(updated);
        await reloadThreads();
      } catch (unknownError) {
        const message = normalizeRuntimeActionError(unknownError, t('chat.action.deleteUnavailable'));
        if (!isCurrentRequest()) return;
        setError(message);
        throw new Error(message);
      }
    },
    [actionRequests, activeTurnId, client, currentThread, reloadThreads, setCurrentThread, setError, t],
  );

  const editUserMessage = useCallback(
    async (messageId: string, input: MessagePatch, editorContext?: RuntimeEditorContext) => {
      if (!currentThread || activeTurnId) return;
      const nextContent = input.content.trim();
      if (!nextContent && !input.attachments?.length) {
        setError(t('chat.action.emptyMessage'));
        return;
      }
      const isCurrentRequest = actionRequests.begin();
      try {
        setError(null);
        const { provider, model } = chatThreadModelSelection(config, currentThread);
        // Regeneration bypasses composer submission, so read its model preference at click time.
        const thinking = readChatModelThinkingSelection(createChatComposerModelCapabilities(provider, model));
        if (prepareTurn) {
          // Editing changes the message body, but its separately attached selection still owns the turn.
          await prepareTurn(currentThread.id, editorContext?.reference ?? nextContent);
          if (!isCurrentRequest()) return;
        }
        const response = await client.regenerateFromMessage(currentThread.id, messageId, {
          ...input,
          ...(answers && { acceptedResponseFormats: [answers.format] }),
          content: nextContent,
          thinking: thinking.enabled,
          ...(thinking.enabled && thinking.effort ? { thinkingEffort: thinking.effort } : {}),
        });
        const updated = await client.getThread(currentThread.id);
        if (isCurrentRequest()) setCurrentThread(updated);
        await reloadThreads();
        if (isCurrentRequest() && !terminalTurnIdsRef.current.has(response.turnId)) {
          setActiveTurnId(response.turnId);
        }
      } catch (unknownError) {
        const message = normalizeRuntimeActionError(unknownError, t('chat.action.editUnavailable'));
        if (isCurrentRequest()) setError(message);
        throw new Error(message);
      }
    },
    [actionRequests, activeTurnId, answers, client, config, currentThread, prepareTurn, reloadThreads, setActiveTurnId, setCurrentThread, setError, t, terminalTurnIdsRef],
  );

  return {
    cancelActiveTurn,
    deleteMessages,
    editUserMessage,
    ...queuedTurnActions,
    sendInput,
  };
}

export type ChatTurnActions = ReturnType<typeof useChatTurnActions>;

export function shouldQueueComposerTurn(
  activeTurnId: string | null,
  options: Pick<ChatTurnSendOptions, 'goalMode'>,
): boolean {
  return options.goalMode === true || Boolean(activeTurnId);
}

export function claimCreatedChatThreadForSend({
  activeProjectId,
  claimComposerForThread,
  expandProject,
  isCurrentRequest,
  setCurrentThread,
  thread,
}: {
  activeProjectId: string | null;
  claimComposerForThread: (threadId: string) => void;
  expandProject?: (projectId: string) => void;
  isCurrentRequest: () => boolean;
  setCurrentThread: Dispatch<SetStateAction<RuntimeThread | null>>;
  thread: RuntimeThread;
}): boolean {
  if (!isCurrentRequest()) return false;
  // Claim before exposing the runtime thread so a first-turn send does not
  // remount the composer and delete attachments that are about to be consumed.
  claimComposerForThread(thread.id);
  if (activeProjectId) expandProject?.(activeProjectId);
  setCurrentThread(thread);
  return true;
}

function normalizeRuntimeActionError(error: unknown, notFoundMessage: string): string {
  const message = error instanceof Error ? error.message : String(error);
  return /\bnot found\b/i.test(message) ? notFoundMessage : message;
}
