import type { RuntimeConfigState, RuntimeThread, RuntimeConfiguredModelReference, WorkspaceProject } from '@setsuna-desktop/contracts';
import { usePageSessionState } from '@setsuna-desktop/renderer-ui';
import { useId, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { chatThreadModelSelection, type ChatModelSelectionHandler } from '../../chatModelSelection.js';
import { availableProjectDefaultModel } from './projectConversationDefaults.js';

type DraftModelOverride = {
  projectId: string;
  model: RuntimeConfiguredModelReference;
};

export function useComposerModelSelection({ preferenceKey, config, currentThread, parentThread, activeProject, onSelectModel }: {
  preferenceKey?: string;
  config: RuntimeConfigState | null;
  currentThread: RuntimeThread | null;
  parentThread?: RuntimeThread | null;
  activeProject?: WorkspaceProject;
  onSelectModel: ChatModelSelectionHandler;
}) {
  // A new side conversation inherits its parent's binding at creation. Only the side thread can be edited.
  const modelSource = currentThread ?? parentThread ?? null;
  const projectDefaults = !modelSource ? activeProject?.conversationDefaults : undefined;
  const projectModel = availableProjectDefaultModel(config, projectDefaults);
  const instanceId = useId();
  const [draftOverride, setDraftOverride] = usePageSessionState<DraftModelOverride | undefined>(
    `chat:${preferenceKey ?? instanceId}:model`, undefined,
  );
  // Only a project default needs a draft override. Other drafts follow the latest manual pick.
  const draftModel = projectModel && draftOverride?.projectId === activeProject?.id
    ? availableProjectDefaultModel(config, draftOverride)
    : undefined;
  const modelSelectionRequestRef = useRef(0);
  const [pendingModelSelection, setPendingModelSelection] = useState<{
    reference: RuntimeConfiguredModelReference;
    threadId: string | null;
  } | null>(null);
  const persistedThreadModel = useMemo(
    () => chatThreadModelSelection(config, modelSource, draftModel ?? projectModel),
    [config, modelSource, draftModel, projectModel],
  );
  const persistedReference = persistedThreadModel.reference;
  const pendingMatchesPersisted = Boolean(
    pendingModelSelection
    && pendingModelSelection.threadId === (currentThread?.id ?? null)
    && pendingModelSelection.reference.providerId === persistedReference?.providerId
    && pendingModelSelection.reference.modelId === persistedReference.modelId
    // A matching configured model proves that the persisted modelCode is still the same.
    && (!modelSource?.modelBinding || persistedThreadModel.model),
  );
  const pendingReference = pendingModelSelection
    && pendingModelSelection.threadId === (currentThread?.id ?? null)
    && !pendingMatchesPersisted
    ? pendingModelSelection.reference
    : undefined;
  const selectedThreadModel = useMemo(
    () => pendingReference
      ? chatThreadModelSelection(config, currentThread, pendingReference)
      : persistedThreadModel,
    [config, currentThread, pendingReference, persistedThreadModel],
  );
  const turnModelSelection = pendingReference
    ?? (modelSource?.modelBinding ? undefined : selectedThreadModel.reference ?? undefined);
  useEffect(() => {
    if (pendingMatchesPersisted) setPendingModelSelection(null);
  }, [pendingMatchesPersisted]);
  const selectModel = useCallback(async (providerId: string, modelId: string) => {
    const requestId = ++modelSelectionRequestRef.current;
    const reference = { providerId, modelId };
    if (projectModel && activeProject) {
      setDraftOverride({ projectId: activeProject.id, model: reference });
    } else {
      setPendingModelSelection({ reference, threadId: currentThread?.id ?? null });
    }
    try {
      await onSelectModel(providerId, modelId, currentThread?.id);
    } catch {
      if (modelSelectionRequestRef.current !== requestId) return;
      if (projectModel) setDraftOverride(undefined);
      else setPendingModelSelection(null);
    }
  }, [activeProject, currentThread, onSelectModel, projectModel, setDraftOverride]);

  return { selectedThreadModel, turnModelSelection, selectModel, defaultThinking: draftModel ? undefined : projectDefaults?.thinking };
}
