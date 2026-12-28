import type { RuntimeSkillReference, WorkspaceWorktree } from '@setsuna-desktop/contracts';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { createChatAttachmentStore, type ChatAttachmentClient, type ChatAttachmentStore } from '../composer/chatAttachmentStore.js';
import { chatComposerTargetIdentity, chatComposerNewThreadTarget, parseChatComposerIdentity, type ChatComposerTargetIdentity } from '../session/chatComposerIdentity.js';
import { readChatDraft, type ChatStarterLocationChoice, type SavedChatDraft } from '../session/chatDraftRecovery.js';
import type { WorkspaceDraftReference } from '../session/chatDraftReferences.js';
import type { ChatComposerSendIntent } from '../composer/chatComposerModeState.js';
import type { ChatStarterLocationDraft } from '../conversation/ChatStarterWorkspace.js';
import { sessionRecordIdentities, useSessionWriter } from '../../../shared/preferences/sessionStorage.js';

export { chatComposerTargetIdentity, chatComposerNewThreadTarget, type ChatComposerTargetIdentity } from '../session/chatComposerIdentity.js';
export type { ChatComposerSendIntent } from '../composer/chatComposerModeState.js';

export type ChatComposerSessionState = SavedChatDraft & {
  sessionId: number;
  targetIdentity: ChatComposerTargetIdentity;
};

export type SetChatComposerDraft = (
  value: SetStateAction<string>,
  skillReferences?: RuntimeSkillReference[],
  workspaceReferences?: WorkspaceDraftReference[],
  options?: { sendIntent?: ChatComposerSendIntent; retrievingQueuedInput?: boolean },
) => void;

export type ChatComposerSessionClaim = {
  fromIdentity: ChatComposerTargetIdentity;
  sessionId: number;
  toIdentity: ChatComposerTargetIdentity;
};

export function transitionChatComposerSession(
  current: ChatComposerSessionState,
  targetIdentity: ChatComposerTargetIdentity,
  claim: ChatComposerSessionClaim | null,
  nextSessionId: number,
  savedSession?: ChatComposerSessionState,
): { claimed: boolean; state: ChatComposerSessionState } {
  if (current.targetIdentity === targetIdentity) return { claimed: false, state: current };
  const claimed = Boolean(
    claim
    && claim.sessionId === current.sessionId
    && claim.fromIdentity === current.targetIdentity
    && claim.toIdentity === targetIdentity,
  );
  return {
    claimed,
    state: !claimed && savedSession ? savedSession : {
      draft: claimed ? current.draft : '',
      skillReferences: claimed ? current.skillReferences : [],
      workspaceReferences: claimed ? current.workspaceReferences : [],
      sessionId: claimed ? current.sessionId : nextSessionId,
      targetIdentity,
    },
  };
}

type RetainedComposerSession = ChatComposerSessionState & {
  attachments: ChatAttachmentStore;
  sendIntent: ChatComposerSendIntent;
  retrievingQueuedInput: boolean;
};
type ComposerSessions = {
  windowKey: string | null;
  activeIdentity: ChatComposerTargetIdentity;
  entries: Map<ChatComposerTargetIdentity, RetainedComposerSession>;
};

function activateSession(sessions: ComposerSessions, destination: RetainedComposerSession, claim: ChatComposerSessionClaim | null): ComposerSessions {
  const { targetIdentity } = destination;
  if (sessions.activeIdentity === targetIdentity) return sessions;
  const current = sessions.entries.get(sessions.activeIdentity)!;
  const saved = sessions.entries.get(targetIdentity) ?? destination;
  const transition = transitionChatComposerSession(current, targetIdentity, claim, saved.sessionId, saved);
  const entries = new Map(sessions.entries);
  // First send/workspace selection transfers ownership, leaving no duplicate draft.
  if (transition.claimed) entries.delete(current.targetIdentity);
  entries.set(targetIdentity, transition.claimed ? {
    ...transition.state,
    prefilled: current.prefilled,
    sendIntent: current.sendIntent,
    retrievingQueuedInput: current.retrievingQueuedInput,
    attachments: current.attachments,
  } : saved);
  return { ...sessions, activeIdentity: targetIdentity, entries };
}

/** Drafts and attachment ownership outlive editor mounts and ordinary navigation. */
export function useChatComposerSession(targetIdentity: ChatComposerTargetIdentity, client: ChatAttachmentClient, windowKey: string | null = null) {
  const { t } = useI18n();
  const servicesRef = useRef({ client, t });
  servicesRef.current = { client, t };
  const nextSessionIdRef = useRef(2);
  const claimRef = useRef<ChatComposerSessionClaim | null>(null);
  const targetIdentityRef = useRef(targetIdentity);
  targetIdentityRef.current = targetIdentity;
  const writer = useSessionWriter(windowKey, 'draft');
  const restoreSession = useCallback((sessionId: number): RetainedComposerSession => ({
    ...readChatDraft(windowKey, targetIdentity), sessionId, targetIdentity,
    attachments: createChatAttachmentStore(client, t), sendIntent: 'message', retrievingQueuedInput: false,
  }), [client, t, targetIdentity, windowKey]);
  const [storedSessions, setStoredSessions] = useState<ComposerSessions>(() => ({
    windowKey,
    activeIdentity: targetIdentity,
    entries: new Map([[targetIdentity, restoreSession(1)]]),
  }));

  const activate = useMemo(() => {
    if (storedSessions.windowKey !== windowKey) {
      const restored = restoreSession(nextSessionIdRef.current++);
      return () => ({ windowKey, activeIdentity: targetIdentity, entries: new Map([[targetIdentity, restored]]) });
    }
    if (storedSessions.activeIdentity === targetIdentity) return null;
    const saved = storedSessions.entries.get(targetIdentity) ?? restoreSession(nextSessionIdRef.current++);
    // Restore an occupied destination and retain the source separately, including pending uploads.
    const occupied = saved.draft || saved.skillReferences.length || saved.attachments.getSnapshot().items.length;
    const claim = occupied ? null : claimRef.current;
    return (current: ComposerSessions) => activateSession(current, saved, claim);
  }, [restoreSession, storedSessions, targetIdentity, windowKey]);
  // Show the destination immediately. React can discard render-phase updates when replaying
  // queued edits, so commit the same transfer before paint, preserving intervening edits.
  const sessions = activate ? activate(storedSessions) : storedSessions;
  useLayoutEffect(() => {
    if (activate) setStoredSessions(current => current === storedSessions ? sessions : activate(current));
  }, [activate, sessions, storedSessions]);
  const session = sessions.entries.get(targetIdentity)!;
  const sessionId = session.sessionId;

  const committedSessionsRef = useRef(sessions);
  useEffect(() => {
    const previous = committedSessionsRef.current;
    committedSessionsRef.current = sessions;
    if (previous.windowKey !== windowKey) return;
    for (const [identity, entry] of sessions.entries) {
      const old = previous.entries.get(identity);
      const { draft, prefilled, skillReferences, workspaceReferences, starterLocation } = entry;
      if (old?.draft === draft && old.prefilled === prefilled && old.skillReferences === skillReferences
        && old.workspaceReferences === workspaceReferences && old.starterLocation === starterLocation) continue;
      writer.write(identity, draft || (starterLocation && starterLocation !== 'local')
        ? { draft, skillReferences, workspaceReferences, starterLocation,
            ...(identity.startsWith('new-thread-draft:') && { prefilled: !!prefilled }) }
        : null);
    }
    for (const identity of previous.entries.keys()) if (!sessions.entries.has(identity)) writer.write(identity, null);
  }, [sessions, windowKey, writer]);

  useEffect(() => {
    // React can replay the transition render (including in StrictMode). Consume
    // ownership only after commit, without erasing a new claim from this target.
    if (claimRef.current?.fromIdentity !== targetIdentity) claimRef.current = null;
  }, [targetIdentity]);

  const retainedStoresRef = useRef(new Set<ChatAttachmentStore>());
  useEffect(() => {
    const retained = new Set([...sessions.entries.values()].map((entry) => entry.attachments));
    for (const store of retainedStoresRef.current) {
      if (!retained.has(store)) store.dispose();
    }
    retainedStoresRef.current = retained;
  }, [sessions.entries]);
  useEffect(() => () => {
    for (const store of retainedStoresRef.current) store.dispose();
  }, []);

  const setDraft = useCallback<SetChatComposerDraft>((value, skillReferences, workspaceReferences, options) => {
    setStoredSessions((current) => {
      // Async sends keep writing to their originating draft even when it is hidden.
      // A reset rotates sessionId, so stale callbacks cannot resurrect discarded input.
      const entry = [...current.entries.values()].find((item) => item.sessionId === sessionId);
      if (!entry) return current;
      const nextDraft = typeof value === 'function' ? value(entry.draft) : value;
      const sendIntent = options?.sendIntent ?? entry.sendIntent;
      const retrievingQueuedInput = options?.retrievingQueuedInput ?? entry.retrievingQueuedInput;
      const sameControls = sendIntent === entry.sendIntent && retrievingQueuedInput === entry.retrievingQueuedInput;
      if (typeof value === 'function' && nextDraft === entry.draft && sameControls) return current;
      // Plain-text appends retain existing offsets; replacements must supply their own references.
      const nextReferences = skillReferences ?? (nextDraft.startsWith(entry.draft) ? entry.skillReferences : []);
      const nextWorkspaceReferences = workspaceReferences ?? (nextDraft.startsWith(entry.draft) ? entry.workspaceReferences : []);
      if (sameControls && nextDraft === entry.draft && nextReferences.length === entry.skillReferences.length
        && nextReferences.every((reference, index) => {
          const previous = entry.skillReferences[index];
          return reference.skillId === previous.skillId && reference.start === previous.start && reference.end === previous.end;
        }) && nextWorkspaceReferences.length === entry.workspaceReferences.length
        && nextWorkspaceReferences.every((reference, index) => {
          const previous = entry.workspaceReferences[index];
          return reference.start === previous.start && reference.end === previous.end && reference.entry === previous.entry;
        })) return current;
      const entries = new Map(current.entries);
      entries.set(entry.targetIdentity, {
        ...entry, draft: nextDraft, prefilled: entry.prefilled && !!nextDraft, sendIntent, retrievingQueuedInput,
        skillReferences: nextReferences, workspaceReferences: nextWorkspaceReferences,
      });
      return { ...current, entries };
    });
  }, [sessionId]);

  const setStarterLocation = useCallback((value: ChatStarterLocationChoice) => {
    setStoredSessions((current) => {
      const entry = current.entries.get(targetIdentity);
      if (entry?.sessionId !== sessionId || entry.starterLocation === value) return current;
      return { ...current, entries: new Map(current.entries).set(targetIdentity, { ...entry, starterLocation: value }) };
    });
  }, [sessionId, targetIdentity]);

  const starterLocation: ChatStarterLocationDraft = { value: session.starterLocation ?? 'local', onChange: setStarterLocation };

  const reset = useCallback(() => {
    claimRef.current = null;
    const identity = targetIdentityRef.current;
    const next: RetainedComposerSession = {
      draft: '', skillReferences: [], workspaceReferences: [], sessionId: nextSessionIdRef.current++, targetIdentity: identity,
      sendIntent: 'message',
      retrievingQueuedInput: false,
      attachments: createChatAttachmentStore(servicesRef.current.client, servicesRef.current.t),
    };
    setStoredSessions((current) => ({
      ...current, entries: new Map(current.entries).set(identity, next),
    }));
  }, []);

  const claimForThread = useCallback((threadId: string) => {
    claimRef.current = {
      fromIdentity: targetIdentity,
      sessionId,
      toIdentity: chatComposerTargetIdentity(threadId, null),
    };
  }, [sessionId, targetIdentity]);

  const resolveNewChatDraftId = useCallback((projectId: string | null) => {
    const entries = committedSessionsRef.current.entries;
    const defaultIdentity = chatComposerTargetIdentity(null, projectId);
    const slot = entries.get(defaultIdentity);
    const available = (identity: ChatComposerTargetIdentity) => {
      const entry = entries.get(identity);
      const attachments = entry?.attachments.getSnapshot();
      const saved = entry ?? readChatDraft(windowKey, identity);
      // Explicit history navigation restores its own target directly. A normal new chat skips templates.
      if (saved.prefilled) return false;
      // Opening a dedicated worktree chat saves its location even before anything is composed.
      const defaultLocationSelected = identity === defaultIdentity && saved.starterLocation && saved.starterLocation !== 'local';
      return !attachments?.sending && Boolean(saved.draft || attachments?.items.length || defaultLocationSelected);
    };
    if (available(defaultIdentity)) return null;
    // A first send owns its slot until it finishes. Resume a separate unsent draft even after a restart.
    const findDraft = (keys: Iterable<string>) => {
      for (const key of keys) {
        const identity = parseChatComposerIdentity(key);
        const target = identity && chatComposerNewThreadTarget(identity);
        if (identity && target?.projectId === projectId && target.draftId && available(identity)) return target.draftId;
      }
      return null;
    };
    return findDraft(Array.from(entries.keys()).reverse())
      ?? findDraft(sessionRecordIdentities(windowKey, 'draft', 'new-thread-draft:'))
      ?? (slot?.attachments.getSnapshot().sending ? crypto.randomUUID() : null);
  }, [windowKey]);

  const initializeNewThreadDraft = useCallback((projectId: string | null, draft: string, worktree?: WorkspaceWorktree) => {
    const sessionId = nextSessionIdRef.current++;
    const draftId = crypto.randomUUID();
    const identity = chatComposerTargetIdentity(null, projectId, draftId);
    claimRef.current = null;
    const next: RetainedComposerSession = {
      draft, prefilled: !!draft, skillReferences: [], workspaceReferences: [], sessionId, targetIdentity: identity, starterLocation: worktree,
      sendIntent: 'message',
      retrievingQueuedInput: false,
      attachments: createChatAttachmentStore(servicesRef.current.client, servicesRef.current.t),
    };
    // Prefills get a local identity so neither visible nor hidden unsent input is replaced.
    setStoredSessions((current) => ({ ...current, entries: new Map(current.entries).set(identity, next) }));
    return draftId;
  }, []);

  const claimForProject = useCallback((projectId: string | null) => {
    const target = chatComposerNewThreadTarget(targetIdentity);
    if (!target) return;
    // Choosing a workspace for the same unsent message must keep its draft and attachments.
    claimRef.current = {
      fromIdentity: targetIdentity,
      sessionId,
      toIdentity: chatComposerTargetIdentity(null, projectId, target.draftId),
    };
  }, [sessionId, targetIdentity]);

  const discardThread = useCallback((threadId: string) => {
    const identity = chatComposerTargetIdentity(threadId, null);
    writer.write(identity, null);
    setStoredSessions((current) => {
      const entry = current.entries.get(identity);
      if (!entry) return current;
      const entries = new Map(current.entries);
      entries.set(identity, {
        ...entry, draft: '', skillReferences: [], workspaceReferences: [], sessionId: nextSessionIdRef.current++,
        sendIntent: 'message',
        retrievingQueuedInput: false,
        attachments: createChatAttachmentStore(servicesRef.current.client, servicesRef.current.t),
      });
      return { ...current, entries };
    });
  }, [writer]);

  return {
    attachmentStore: session.attachments,
    starterLocation,
    claimForProject,
    claimForThread,
    composerKey: `chat-composer-session:${sessionId}`,
    draft: session.draft,
    draftSendIntent: session.sendIntent,
    retrievingQueuedInput: session.retrievingQueuedInput,
    draftSkillReferences: session.skillReferences,
    draftWorkspaceReferences: session.workspaceReferences,
    discardThread,
    initializeNewThreadDraft,
    resolveNewChatDraftId,
    reset,
    setDraft,
  };
}
