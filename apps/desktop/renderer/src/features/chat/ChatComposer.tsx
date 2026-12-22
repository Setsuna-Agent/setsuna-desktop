import { useComposerModelSelection } from './composer/preferences/useComposerModelSelection.js';
import type { ChatPresentation } from './conversation/chat-workspace-types.js';
import { useDesignSelectionInsertion } from './mentions/DesignSelectionReference.js';
import { ChatPromptInput } from './composer/editor/ChatPromptInput.js';
import { useChatScreenshotTarget } from './composer/editor/chatScreenshotTarget.js';
import type { WorkspaceDraftReference } from './session/chatDraftReferences.js';
import type { ComposerSlot } from './composer/editor/types.js';
import type {
  DesktopRuntimeClient,
  RuntimeConfiguredModelReference,
  RuntimeConfigState,
  RuntimeQueuedTurnInput,
  RuntimeSkillReference,
  RuntimeSkillSummary,
  RuntimeThread,
  WorkspaceEntrySearchResponse,
  WorkspaceProject,
} from '@setsuna-desktop/contracts';
import type { ReviewTarget } from '@setsuna-desktop/feature-review/contracts';
import {
  chatComposerStatusSlot,
  type ChatComposerActiveTurn,
  type ChatThinkingSelection,
} from '@setsuna-desktop/renderer-contracts/chat';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type {
  ChatImageAttachmentOutcome,
  ChatImageAttachmentRequest,
  ChatCapabilitySelectionRequest,
  ChatWorkspaceMentionRequest,
} from '../../app/types.js';
import { RendererOwnedListSlot } from '../../kernel/renderer-plugins/RendererKernelProvider.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import type { RuntimeAccessModeSelection } from '../../shared/lib/runtimeAccessMode.js';
import { ChatAttachmentTray } from './composer/ChatAttachmentTray.js';
import { ChatComposerCommandButton, ChatComposerFooter, ChatComposerPrimaryAction } from './composer/ChatComposerFooter.js';
import { ChatComposerOverlays } from './composer/ChatComposerOverlays.js';
import { ChatSendQueue } from './composer/ChatSendQueue.js';
import type { SlashCommandMenuItem } from './composer/ChatSlashCommandMenu.js';
import { parseMentionCommand, parseSkillCommand, parseSlashCommand } from './composer/chatCommandUtils.js';
import { createComposerDraftSyncPlan, sameComposerDraftReferences } from './composer/chatComposerDraftSync.js';
import type { ChatComposerSendOptions, ChatComposerSubmission } from './composer/chatComposerSendOptions.js';
import { startChatComposerCapabilitySelection, type ChatComposerCapabilitySelection } from './composer/chatComposerCapabilitySelection.js';
import { parsePluginMentions, type RuntimePluginSummary } from '@setsuna-desktop/contracts';
import {
  createSelectedSkillReferences,
  createWorkspaceDraftReferences,
  createSelectedSkillSlot,
  createSelectedPluginSlot,
  createReferenceDraftSlots,
  createChatMentionSlots,
  createTextSlot,
  createWorkspaceMentionInsertion,
  filterSelectedSkillsBySlots,
} from './composer/chatComposerSlots.js';
import { createChatSkillCommandItems, createChatSlashCommandItems } from './composer/chatSlashCommandItems.js';
import type { ChatAttachmentStore } from './composer/chatAttachmentStore.js';
import { useChatAttachments } from './composer/useChatAttachments.js';
import { chatDesignProjectId, type ChatMentionItem } from './mentions/chatMentionItems.js';
import { useChatCommandController } from './composer/useChatCommandController.js';
import { useChatComposerClipboard } from './composer/useChatComposerClipboard.js';
import { useChatComposerDrop } from './composer/useChatComposerDrop.js';
import { useChatComposerHistory } from './composer/useChatComposerHistory.js';
import { useChatComposerModeController } from './composer/useChatComposerModeController.js';
import { useQueuedTurnComposerEdit } from './composer/useQueuedTurnComposerEdit.js';
import type { ChatContextTokenUsage } from './conversation/chatContextUsage.js';
import type { ChatQueuedTurnActions } from './hooks/useQueuedTurnInputActions.js';
import { usePromptSuggestion } from './hooks/usePromptSuggestion.js';
import type { ChatComposerSendIntent, SetChatComposerDraft } from './hooks/useChatComposerSession.js';
import type { ChatModelSelectionHandler } from './chatModelSelection.js';

const EMPTY_PLUGINS: RuntimePluginSummary[] = [];
const EMPTY_SKILL_REFERENCES: RuntimeSkillReference[] = [];
const EMPTY_WORKSPACE_REFERENCES: WorkspaceDraftReference[] = [];
const EMPTY_QUEUED_TURN_INPUTS: RuntimeQueuedTurnInput[] = [];
const CAPABILITY_SELECTION_MAX_INSERT_ATTEMPTS = 8;

type ComposerFocusTarget = {
  focus?: (options: { cursor?: 'start' | 'end' | 'all'; preventScroll?: boolean }) => void;
};

export function applyChatComposerFocusRequest(
  editor: ComposerFocusTarget | null,
  focusOnReveal: boolean,
  focusRequest: number,
  onConsumed?: (requestId: number) => void,
): void {
  if ((!focusOnReveal && focusRequest === 0) || !editor) return;
  // A conversation can mount behind an open popover that still owns keyboard focus.
  if (focusRequest === 0 && document.activeElement?.closest('[role="dialog"][data-state="open"]')) return;
  editor.focus?.({ cursor: 'end', preventScroll: true });
  if (focusRequest !== 0) onConsumed?.(focusRequest);
}

export function composerActiveTurn(
  thread: RuntimeThread | null | undefined,
  activeTurnId: string | null,
): ChatComposerActiveTurn | undefined {
  if (!thread || !activeTurnId) return undefined;
  const turn = thread.turns?.find((candidate) => candidate.id === activeTurnId);
  if (!turn) return undefined;
  return {
    ...(turn.startedAt ? { startedAt: turn.startedAt } : {}),
    ...(turn.taskKind ? { taskKind: turn.taskKind } : {}),
  };
}

export function ChatComposer({
  header,
  presentation = 'workspace',
  preferenceKey,
  activeTurnId,
  activeProject,
  allowAgentMentions,
  client,
  config,
  defaultThinking,
  canClearContext,
  contextCompacting = false,
  contextUsage,
  currentThread,
  parentThread,
  draft,
  draftSendIntent,
  retrievingQueuedInput,
  draftSkillReferences = EMPTY_SKILL_REFERENCES,
  draftWorkspaceReferences = EMPTY_WORKSPACE_REFERENCES,
  attachmentStore,
  focusOnReveal = false,
  focusRequest = 0,
  imageAttachmentRequest,
  capabilitySelectionRequest,
  workspaceMentionRequest,
  skills,
  plugins = EMPTY_PLUGINS,
  sideConversation = false,
  compact = false,
  starter = false,
  submissionPending = false,
  placeholder,
  onCancelActiveTurn,
  onAccessModeChange,
  onCompactContext,
  onClearContext,
  onDraftChange,
  onFocusRequestConsumed,
  onSelectModel,
  onSearchProjectEntries,
  onOpenSideChat,
  onExternalSendOptions,
  onSend,
  queuedTurnActions,
  onStartThreadReview,
  onImageAttachmentRequestConsumed,
  onCapabilitySelectionRequestConsumed,
  onWorkspaceMentionRequestConsumed,
}: {
  header?: ReactNode;
  presentation?: ChatPresentation;
  activeTurnId: string | null;
  activeProject?: WorkspaceProject;
  allowAgentMentions?: boolean;
  preferenceKey?: string;
  client: DesktopRuntimeClient;
  config: RuntimeConfigState | null;
  defaultThinking?: ChatThinkingSelection;
  canClearContext: boolean;
  contextCompacting?: boolean;
  contextUsage: ChatContextTokenUsage;
  currentThread: RuntimeThread | null;
  parentThread?: RuntimeThread | null;
  draft: string;
  draftSendIntent?: ChatComposerSendIntent;
  retrievingQueuedInput?: boolean;
  draftSkillReferences?: RuntimeSkillReference[];
  draftWorkspaceReferences?: WorkspaceDraftReference[];
  attachmentStore?: ChatAttachmentStore;
  focusOnReveal?: boolean;
  focusRequest?: number;
  imageAttachmentRequest?: ChatImageAttachmentRequest | null;
  capabilitySelectionRequest?: ChatCapabilitySelectionRequest | null;
  workspaceMentionRequest?: ChatWorkspaceMentionRequest | null;
  skills: RuntimeSkillSummary[];
  plugins?: RuntimePluginSummary[];
  sideConversation?: boolean;
  compact?: boolean;
  starter?: boolean;
  submissionPending?: boolean;
  placeholder?: string;
  onCancelActiveTurn: () => void;
  onAccessModeChange: (selection: RuntimeAccessModeSelection) => void;
  onCompactContext: () => void;
  onClearContext: () => void;
  onDraftChange: SetChatComposerDraft;
  onFocusRequestConsumed?: (requestId: number) => void;
  onSelectModel: ChatModelSelectionHandler;
  onSearchProjectEntries: (query?: string, parent?: string | null) => Promise<WorkspaceEntrySearchResponse>;
  onOpenSideChat?: () => void;
  onExternalSendOptions?: (options: ChatComposerSendOptions) => void;
  onSend: (value?: string, options?: ChatComposerSendOptions) => Promise<boolean>;
  queuedTurnActions: ChatQueuedTurnActions;
  onStartThreadReview: (
    target: ReviewTarget,
    modelSelection?: RuntimeConfiguredModelReference,
  ) => Promise<unknown>;
  onImageAttachmentRequestConsumed?: (requestId: number, outcome: ChatImageAttachmentOutcome) => void;
  onCapabilitySelectionRequestConsumed?: (requestId: number) => void;
  onWorkspaceMentionRequestConsumed?: (requestId: number) => void;
}) {
  const { t } = useI18n();
  const messenger = presentation === 'messenger';
  const initialSlotConfigRef = useRef<ComposerSlot[] | null>(null);
  if (initialSlotConfigRef.current === null) initialSlotConfigRef.current = createReferenceDraftSlots(draft, plugins, skills, draftSkillReferences, draftWorkspaceReferences);
  const [selectedSkills, setSelectedSkills] = useState(() => filterSelectedSkillsBySlots(skills, initialSlotConfigRef.current!));
  const selectedPluginIds = useMemo(() => [...new Set(parsePluginMentions(draft).map((mention) => mention.pluginId))], [draft]);
  const [localSubmitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const senderRef = useRef<ComponentRef<typeof ChatPromptInput>>(null);
  const lastEditorDraftRef = useRef(draft);
  const previousExternalDraftRef = useRef(draft);
  const consumedImageAttachmentRequestIdRef = useRef<number | null>(null);
  const consumedCapabilitySelectionRequestIdRef = useRef<number | null>(null);
  const consumedWorkspaceMentionRequestIdRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const addSelectedSkills = useCallback((nextSkills: RuntimeSkillSummary[]) => {
    if (!nextSkills.length) return;
    setSelectedSkills((current) => {
      const selectedIds = new Set(current.map((skill) => skill.id));
      const additions = nextSkills.filter((skill) => !selectedIds.has(skill.id));
      return additions.length ? [...current, ...additions] : current;
    });
  }, []);
  const queuedTurnInputs = currentThread?.queuedTurnInputs ?? EMPTY_QUEUED_TURN_INPUTS;
  const projectConversation = currentThread
    ? Boolean(currentThread.projectId)
    : Boolean(activeProject);
  const deleteQueuedTurnInput = queuedTurnActions.deleteQueuedTurnInput;
  const sendQueuedTurnInputNow = queuedTurnActions.sendQueuedTurnInputNow;
  const getComposerEditor = useCallback(() => senderRef.current, []);
  const getComposerInputElement = useCallback(() => getComposerEditor()?.inputElement ?? null, [getComposerEditor]);
  const { selectedThreadModel, turnModelSelection, selectModel, defaultThinking: projectThinking } = useComposerModelSelection({
    preferenceKey, config, currentThread, parentThread, activeProject, onSelectModel,
  });
  const activeComposerTurn = useMemo(
    () => composerActiveTurn(currentThread, activeTurnId),
    [activeTurnId, currentThread?.turns],
  );
  const setDraftSendIntent = useCallback((sendIntent: ChatComposerSendIntent) => {
    onDraftChange((current) => current, undefined, undefined, { sendIntent });
  }, [onDraftChange]);
  const setRetrievingQueuedInput = useCallback((retrievingQueuedInput: boolean) => {
    onDraftChange((current) => current, undefined, undefined, { retrievingQueuedInput });
  }, [onDraftChange]);
  const modeController = useChatComposerModeController({
    currentThreadId: currentThread?.id,
    preferenceKey,
    defaultThinking: defaultThinking ?? projectThinking,
    model: selectedThreadModel.model,
    provider: selectedThreadModel.provider,
    sendIntentControl: draftSendIntent === undefined ? undefined : { value: draftSendIntent, onChange: setDraftSendIntent },
  });
  const createSendOptions = useCallback((submission: ChatComposerSubmission) => ({
    ...modeController.createSendOptions(submission),
    modelSelection: turnModelSelection,
  }), [modeController.createSendOptions, turnModelSelection]);
  useLayoutEffect(() => {
    onExternalSendOptions?.(createSendOptions({ preserveDraft: true }));
  }, [createSendOptions, onExternalSendOptions]);
  const {
    addExistingImage,
    addFiles: addAttachmentFiles,
    atLimit: attachmentLimitReached,
    beginSend: beginAttachmentSend,
    busy: attachmentsBusy,
    captureScreenshot,
    items: attachmentItems,
    remove: removeAttachment,
    replaceWithExisting: replaceAttachmentsWithExisting,
    sendableAttachments,
    sending: attachmentsSending,
    settleSend: settleAttachmentSend,
  } = useChatAttachments({ client, store: attachmentStore });
  const submitting = localSubmitting || submissionPending || attachmentsSending;
  const regularMode = !modeController.goalModeEnabled && !modeController.reviewModeEnabled;
  const suggestion = usePromptSuggestion(client, currentThread, config?.features?.promptSuggestions === true
    && placeholder === undefined && !activeTurnId && !contextCompacting);
  const attachmentOnlyReady = regularMode && sendableAttachments.length > 0 && !draft.trim();
  const activeQueueReady = Boolean(activeTurnId && (draft.trim() || attachmentOnlyReady));
  const contextCompactPercent = Math.round(Number(contextUsage.percent || 0));
  const replaceQueuedTurnComposer = useCallback((input: RuntimeQueuedTurnInput) => {
    replaceAttachmentsWithExisting(input.attachments ?? []);
    const slots = createReferenceDraftSlots(
      input.input, plugins, skills, input.skillReferences,
    );
    const editor = senderRef.current;
    editor?.clear();
    if (input.input) editor?.insert(slots, 'end', undefined, true);
    setSelectedSkills(filterSelectedSkillsBySlots(skills, slots));
    onDraftChange(input.input, input.skillReferences ?? [], []);
    if (input.kind === 'goal') modeController.enableGoalMode();
    else modeController.resetAfterSend();
    senderRef.current?.focus?.({ cursor: 'end', preventScroll: true });
  }, [
    modeController.enableGoalMode,
    modeController.resetAfterSend,
    onDraftChange,
    plugins,
    replaceAttachmentsWithExisting,
    skills,
  ]);
  const queuedTurnEdit = useQueuedTurnComposerEdit({
    actions: queuedTurnActions,
    hasDraft: Boolean(draft || draftSkillReferences.length || draftWorkspaceReferences.length || attachmentItems.length),
    replaceComposer: replaceQueuedTurnComposer,
    retrievingControl: retrievingQueuedInput === undefined ? undefined : { value: retrievingQueuedInput, onChange: setRetrievingQueuedInput },
    submitting,
  });
  useDesignSelectionInsertion(getComposerEditor, submitting || queuedTurnEdit.retrieving || modeController.reviewModeEnabled);
  const attachmentPickerDisabled = attachmentLimitReached
    || submitting
    || queuedTurnEdit.retrieving
    || modeController.reviewModeEnabled;
  const screenshotTarget = useChatScreenshotTarget('draft', attachmentPickerDisabled ? undefined : captureScreenshot);
  const composerDrop = useChatComposerDrop({
    disabled: submitting || queuedTurnEdit.retrieving || modeController.reviewModeEnabled,
    filesDisabled: attachmentPickerDisabled,
    getEditor: getComposerEditor,
    onFiles: (files) => { void addAttachmentFiles(files); },
  });
  const clipboardHandlers = useChatComposerClipboard({
    allowStructuredPaste: !modeController.reviewModeEnabled,
    disabled: submitting || queuedTurnEdit.retrieving,
    getEditor: getComposerEditor,
    onPasteTextAttachment: (file) => {
      if (attachmentPickerDisabled) return false;
      void addAttachmentFiles([file]);
      return true;
    },
    onSkillsRestored: addSelectedSkills,
    plugins,
    skills,
  });
  const navigateHistory = useChatComposerHistory({
    currentThread, draft, getEditor: getComposerEditor, plugins, skills,
    disabled: submitting || queuedTurnEdit.retrieving || modeController.reviewModeEnabled,
    onRestore: (slots) => setSelectedSkills(filterSelectedSkillsBySlots(skills, slots)),
  });
  const commandController = useChatCommandController({
    activeProject, allowAgentMentions, designProjectId: chatDesignProjectId(currentThread, activeProject),
    draft,
    plugins,
    getInputElement: getComposerInputElement,
    onSearchProjectEntries,
    slashMenuBlocked: queuedTurnEdit.retrieving,
    t,
  });
  const slashEntries = useMemo(() => commandController.skillCommand ? createChatSkillCommandItems({
    query: commandController.slashQuery,
    plugins,
    selectedSkills,
    skills,
  }) : createChatSlashCommandItems({
    activeModelName: modeController.activeModelName,
    activeProjectSelected: Boolean(activeProject),
    activeTurnId,
    attachmentDisabled: attachmentPickerDisabled,
    canClearContext,
    contextCompactPercent,
    contextCompacting,
    goalModeEnabled: modeController.goalModeEnabled,
    hasReviewIncompatibleContent: Boolean(attachmentItems.length || selectedSkills.length || selectedPluginIds.length),
    query: commandController.slashQuery,
    plugins,
    presentation,
    selectedPluginIds,
    selectedSkills,
    sideChatAvailable: Boolean(onOpenSideChat),
    sideConversation,
    skills,
    t,
  }), [
    activeProject,
    activeTurnId,
    attachmentPickerDisabled,
    canClearContext,
    commandController.skillCommand,
    commandController.slashQuery,
    contextCompactPercent,
    contextCompacting,
    attachmentItems.length,
    modeController.activeModelName,
    modeController.goalModeEnabled,
    onOpenSideChat,
    sideConversation,
    selectedSkills,
    skills,
    plugins,
    presentation,
    selectedPluginIds,
    t,
  ]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    applyChatComposerFocusRequest(
      senderRef.current,
      focusOnReveal,
      focusRequest,
      onFocusRequestConsumed,
    );
  }, [focusOnReveal, focusRequest, onFocusRequestConsumed]);

  useEffect(() => {
    if (!workspaceMentionRequest || consumedWorkspaceMentionRequestIdRef.current === workspaceMentionRequest.requestId) return;
    const editor = senderRef.current;
    if (!editor) return;

    consumedWorkspaceMentionRequestIdRef.current = workspaceMentionRequest.requestId;
    const currentValue = editor.getValue();
    const insertion = createWorkspaceMentionInsertion(
      workspaceMentionRequest.entry,
      currentValue.value,
      currentValue.slotConfig,
      workspaceMentionRequest.position,
    );
    if (insertion) {
      editor.focus({ cursor: 'end', preventScroll: true });
      editor.insert(insertion.slots, 'end', insertion.replaceCharacters, true);
    }
    commandController.focusComposer();
    onWorkspaceMentionRequestConsumed?.(workspaceMentionRequest.requestId);
  }, [
    commandController.focusComposer,
    onWorkspaceMentionRequestConsumed,
    workspaceMentionRequest,
  ]);

  useEffect(() => {
    if (!capabilitySelectionRequest || consumedCapabilitySelectionRequestIdRef.current === capabilitySelectionRequest.requestId) return;
    if (modeController.reviewModeEnabled) {
      consumedCapabilitySelectionRequestIdRef.current = capabilitySelectionRequest.requestId;
      onCapabilitySelectionRequestConsumed?.(capabilitySelectionRequest.requestId);
      return;
    }
    const skill = capabilitySelectionRequest.kind === 'skill' ? skills.find((item) => item.id === capabilitySelectionRequest.id && item.enabled) : undefined;
    const plugin = capabilitySelectionRequest.kind === 'plugin' ? plugins.find((item) => item.id === capabilitySelectionRequest.id) : undefined;
    const selection: ChatComposerCapabilitySelection | undefined = skill ? { kind: 'skill', value: skill } : plugin ? { kind: 'plugin', value: plugin } : undefined;
    if (!selection) return;

    return startChatComposerCapabilitySelection({
      getEditor: () => senderRef.current,
      maxAttempts: CAPABILITY_SELECTION_MAX_INSERT_ATTEMPTS,
      scheduler: {
        cancelFrame: window.cancelAnimationFrame.bind(window),
        requestFrame: window.requestAnimationFrame.bind(window),
      },
      selection,
      onConfirmed: () => {
        if (consumedCapabilitySelectionRequestIdRef.current === capabilitySelectionRequest.requestId) return;
        // Consume only after the tag survives ChatPromptInput initialization and a full frame.
        consumedCapabilitySelectionRequestIdRef.current = capabilitySelectionRequest.requestId;
        if (skill) addSelectedSkills([skill]);
        commandController.focusComposer();
        onCapabilitySelectionRequestConsumed?.(capabilitySelectionRequest.requestId);
      },
    });
  }, [
    addSelectedSkills,
    commandController.focusComposer,
    modeController.reviewModeEnabled,
    onCapabilitySelectionRequestConsumed,
    capabilitySelectionRequest,
    skills,
    plugins,
  ]);

  useEffect(() => {
    if (!imageAttachmentRequest || consumedImageAttachmentRequestIdRef.current === imageAttachmentRequest.requestId) return;
    if (modeController.reviewModeEnabled) {
      consumedImageAttachmentRequestIdRef.current = imageAttachmentRequest.requestId;
      onImageAttachmentRequestConsumed?.(imageAttachmentRequest.requestId, 'unsupported');
      return;
    }
    consumedImageAttachmentRequestIdRef.current = imageAttachmentRequest.requestId;
    const outcome = addExistingImage(imageAttachmentRequest.attachment);
    if (outcome === 'added') {
      commandController.focusComposer();
    }
    onImageAttachmentRequestConsumed?.(imageAttachmentRequest.requestId, outcome);
  }, [
    addExistingImage,
    commandController.focusComposer,
    imageAttachmentRequest,
    modeController.reviewModeEnabled,
    onImageAttachmentRequestConsumed,
  ]);

  const selectEntry = useCallback((item?: ChatMentionItem) => {
    const command = commandController.mentionCommand
      ?? parseMentionCommand(draft, commandController.commandCursorOffset);
    if (!command || !item) return;
    senderRef.current?.insert?.(
      createChatMentionSlots(item),
      'cursor',
      draft.slice(command.start, command.end),
      true,
    );
    commandController.acceptMentionSelection();
  }, [commandController.acceptMentionSelection, commandController.commandCursorOffset, commandController.mentionCommand, draft]);

  const selectCapability = (selection: ChatComposerCapabilitySelection) => {
    if (modeController.reviewModeEnabled) {
      commandController.closeSlashMenu();
      commandController.focusComposer();
      return;
    }
    const command = commandController.skillCommand ?? commandController.slashCommand
      ?? parseSkillCommand(draft, commandController.commandCursorOffset)
      ?? parseSlashCommand(draft, commandController.commandCursorOffset);
    if (!command && !commandController.forcedSlashMenuOpen) return;
    senderRef.current?.insert?.(
      [selection.kind === 'skill' ? createSelectedSkillSlot(selection.value) : createSelectedPluginSlot(selection.value), createTextSlot(' ')],
      'cursor',
      command ? draft.slice(command.start, command.end) : undefined,
      true,
    );
    commandController.acceptSlashSelection();
    if (selection.kind === 'skill') addSelectedSkills([selection.value]);
  };

  const handleChange = (value: string, _event?: unknown, slotConfig?: ComposerSlot[]) => {
    commandController.handleDraftValueChange(value);
    setSelectedSkills(filterSelectedSkillsBySlots(skills, slotConfig));
    lastEditorDraftRef.current = value;
    onDraftChange(value, createSelectedSkillReferences(slotConfig, { trim: false }), createWorkspaceDraftReferences(slotConfig));
  };

  useEffect(() => {
    const editor = senderRef.current;
    if (!editor) return;
    const currentEditorValue = editor.getValue();
    const editorReferences = {
      skillReferences: createSelectedSkillReferences(currentEditorValue.slotConfig, { trim: false }),
      workspaceReferences: createWorkspaceDraftReferences(currentEditorValue.slotConfig),
    };
    // Uncontrolled callers keep editor-owned references; retained sessions supply
    // authoritative metadata even if an earlier editor initiated the replacement.
    const externalReferences = {
      skillReferences: draftSkillReferences === EMPTY_SKILL_REFERENCES ? editorReferences.skillReferences : draftSkillReferences,
      workspaceReferences: draftWorkspaceReferences === EMPTY_WORKSPACE_REFERENCES ? editorReferences.workspaceReferences : draftWorkspaceReferences,
    };
    const previousExternalDraft = previousExternalDraftRef.current;
    previousExternalDraftRef.current = draft;
    const syncPlan = createComposerDraftSyncPlan(
      draft,
      previousExternalDraft,
      lastEditorDraftRef.current,
      currentEditorValue.value,
      !sameComposerDraftReferences(externalReferences, editorReferences),
    );
    if (syncPlan.type === 'none') return;
    if (syncPlan.type === 'adopt') {
      lastEditorDraftRef.current = draft;
      return;
    }

    if (syncPlan.type === 'replace') editor.clear();
    if (syncPlan.value) {
      const offset = syncPlan.type === 'append' ? currentEditorValue.value.length : 0;
      const references = externalReferences.skillReferences.filter((reference) => reference.start >= offset)
        .map((reference) => ({ ...reference, start: reference.start - offset, end: reference.end - offset }));
      const workspaceReferences = externalReferences.workspaceReferences.filter((reference) => reference.start >= offset)
        .map((reference) => ({ ...reference, start: reference.start - offset, end: reference.end - offset }));
      // 先聚焦到末尾，确保外部文件引用插入到当前草稿。
      editor.focus({ cursor: 'end', preventScroll: true });
      editor.insert(createReferenceDraftSlots(syncPlan.value, plugins, skills, references, workspaceReferences), 'end', undefined, true);
    }
  }, [draft, draftSkillReferences, draftWorkspaceReferences, plugins, skills]);


  const handleKeyDown = (event: ReactKeyboardEvent) => {
    if (commandController.slashMenuOpen) {
      return commandController.handleSlashKeyDown(event, slashEntries, selectSlashEntry);
    }
    if (commandController.mentionMenuOpen) {
      return commandController.handleMentionKeyDown(event, selectEntry);
    }
    if (navigateHistory(event)) return false;
    return submitActiveQueueFromKeyboard(event);
  };

  const selectSlashEntry = (item?: SlashCommandMenuItem) => {
    if (!item) return;
    if (item.kind === 'skill') {
      selectCapability({ kind: 'skill', value: item.skill });
      return;
    }
    if (item.kind === 'plugin') {
      selectCapability({ kind: 'plugin', value: item.plugin });
      return;
    }
    commandController.closeSlashMenu();
    if (item.kind === 'action' && item.disabled) {
      commandController.focusComposer();
      return;
    }
    const command = commandController.slashCommand
      ?? parseSlashCommand(draft, commandController.commandCursorOffset);
    const nextDraft = command ? `${draft.slice(0, command.start)}${draft.slice(command.end)}`.trimStart() : draft;
    commandController.clearSlashDismissal();
    const shouldPrefillReview = item.kind === 'action'
      && item.type === 'review'
      && !nextDraft.trim();
    const selectedDraft = shouldPrefillReview
      ? t('chat.composer.reviewPrompt')
      : nextDraft;
    if (command) {
      // Replace the command with the review prompt in the editor itself. Sending
      // only an external value update races ChatPromptInput's delayed command-removal echo.
      senderRef.current?.insert?.(
        [createTextSlot(shouldPrefillReview ? selectedDraft : '')],
        'cursor',
        draft.slice(command.start, command.end),
        true,
      );
    }
    onDraftChange(selectedDraft);
    if (item.kind === 'model') {
      modeController.openModelPicker();
      return;
    }
    if (item.kind === 'action' && item.type === 'attachment') {
      fileInputRef.current?.click();
      return;
    }
    if (item.type === 'screenshot') {
      captureScreenshot(item.hideWindow);
      return;
    }
    if (item.kind === 'action' && item.type === 'goal') {
      modeController.enableGoalMode();
      commandController.focusComposer();
      return;
    }
    if (item.kind === 'action' && item.type === 'review' && !item.disabled) {
      modeController.enableReviewMode();
      commandController.focusComposer();
      return;
    }
    if (item.kind === 'action' && item.type === 'side-chat' && !item.disabled) {
      onOpenSideChat?.();
      return;
    }
    if (item.type === 'clear-context' && !item.disabled) {
      onClearContext();
      return;
    }
    if (item.type === 'compact-context' && !item.disabled) {
      onCompactContext();
    }
  };

  const submitDraft = async (value?: string) => {
    if (attachmentsBusy || submitting || queuedTurnEdit.retrieving) return;
    // Send buttons hand focus back before locking the editor, never after an async response.
    senderRef.current?.focus({ preventScroll: true });
    if (modeController.reviewModeEnabled) {
      const instructions = (value ?? draft).trim();
      if (!instructions) return;
      // Clear the session before starting so a first-turn review can claim the
      // newly created thread without carrying the submitted draft into it.
      onDraftChange('');
      setSubmitting(true);
      let sent = false;
      try {
        await onStartThreadReview(
          { type: 'custom', instructions },
          turnModelSelection,
        );
        sent = true;
      } catch {
        if (mountedRef.current) {
          onDraftChange(instructions);
          modeController.enableReviewMode();
        }
      }
      if (sent) modeController.resetAfterSend();
      if (!mountedRef.current) return;
      setSubmitting(false);
      if (!sent) return;
      senderRef.current?.clear?.();
      return;
    }
    const skillReferences = createSelectedSkillReferences(senderRef.current?.getValue().slotConfig);
    const sendOptions = createSendOptions({
      attachments: sendableAttachments,
      selectedSkillIds: skillReferences.length
        ? [...new Set(skillReferences.map((reference) => reference.skillId))]
        : selectedSkills.map((skill) => skill.id),
      selectedSkillReferences: skillReferences,
    });
    const submittedAttachments = sendOptions.attachments ?? [];
    beginAttachmentSend(submittedAttachments);
    setSubmitting(true);
    const sent = await onSend(value, sendOptions).catch(() => false);
    settleAttachmentSend(submittedAttachments, sent);
    if (sent) modeController.resetAfterSend();
    if (!mountedRef.current) return;
    setSubmitting(false);
    if (!sent) return;
    setSelectedSkills([]);
    senderRef.current?.clear?.();
  };

  const addFiles = (files: File[]) => {
    if (!files.length || submitting || queuedTurnEdit.retrieving || modeController.reviewModeEnabled) return;
    void addAttachmentFiles(files);
  };

  const submitActiveQueueFromKeyboard = (event: ReactKeyboardEvent) => {
    if (!activeQueueReady || !isPlainEnter(event)) return undefined;
    event.preventDefault();
    event.stopPropagation();
    void submitDraft(draft);
    return false;
  };

  const openSlashMenu = () => {
    commandController.toggleSlashMenu();
    senderRef.current?.focus?.({ preventScroll: true });
  };

  return (
    <div
      {...screenshotTarget}
      className={`chat-sender ${starter ? 'chat-sender--starter' : ''}`}
      data-drop-active={composerDrop.active || undefined}
      {...composerDrop.handlers}
      {...clipboardHandlers}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="chat-sender__file-input"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          addFiles(files);
          commandController.focusComposer();
        }}
      />
      <ChatComposerOverlays
        {...(compact ? { anchor: 'caret', editorRef: senderRef } as const : { anchor: 'composer' } as const)}
        mentionMenu={{
          activeIndex: commandController.activeMentionIndex,
          items: commandController.mentionItems,
          hasProject: Boolean(activeProject),
          loadError: commandController.loadError,
          loading: commandController.loading,
          open: commandController.mentionMenuOpen,
          onHover: commandController.setActiveMentionIndex,
          onSelect: selectEntry,
        }}
        slashMenu={{
          activeIndex: commandController.activeSlashIndex,
          items: slashEntries,
          open: commandController.slashMenuOpen,
          onHover: commandController.setActiveSlashIndex,
          onSelect: selectSlashEntry,
        }}
      />
      <div className="chat-composer-stack">
        {header}
        {currentThread && !messenger ? (
          <RendererOwnedListSlot
            slot={chatComposerStatusSlot}
            props={{
              activeTurn: activeComposerTurn,
              threadId: currentThread.id,
              translate: t,
            }}
          />
        ) : null}
        <ChatSendQueue
          key={currentThread?.id ?? "new-thread"}
          disabled={submitting || queuedTurnEdit.retrieving}
          hasActiveTurn={Boolean(activeTurnId)}
          items={queuedTurnInputs}
          onDelete={deleteQueuedTurnInput}
          onEdit={queuedTurnEdit.edit}
          onReorder={queuedTurnActions.reorderQueuedTurnInputs}
          onSendNow={sendQueuedTurnInputNow}
        />
      </div>
      <ChatPromptInput
        ref={senderRef}
        value={draft}
        allowEmptySubmit={attachmentOnlyReady}
        disabled={submitting || queuedTurnEdit.retrieving}
        slotConfig={initialSlotConfigRef.current}
        loading={Boolean(activeTurnId)}
        suggestion={regularMode && !attachmentItems.length && !attachmentsBusy
          && !commandController.slashMenuOpen && !commandController.mentionMenuOpen ? suggestion : undefined}
        layout={messenger ? 'inline' : 'stacked'}
        leadingAction={messenger ? <ChatComposerCommandButton iconSize={18}
          active={commandController.slashMenuOpen} disabled={submitting || queuedTurnEdit.retrieving}
          onOpen={openSlashMenu} /> : undefined}
        placeholder={placeholder ?? t(messenger || compact ? 'chat.composer.messagePlaceholder'
          : commandController.canMentionProjectDesigns ? 'chat.composer.projectDesignPlaceholder'
            : projectConversation ? 'chat.composer.projectPlaceholder' : 'chat.composer.placeholder')}
        autoSize={{ minRows: messenger || compact ? 1 : 2, maxRows: 6 }}
        onBlur={commandController.handleComposerBlur}
        onChange={handleChange}
        onFocus={commandController.handleComposerFocus}
        onKeyDown={handleKeyDown}
        onKeyUp={commandController.updateCursorOffset}
        onPasteFile={(files) => {
          addFiles(Array.from(files));
          commandController.focusComposer();
        }}
        onSubmit={submitDraft}
        onCancel={onCancelActiveTurn}
        header={
          <ChatAttachmentTray disabled={submitting || attachmentsSending} items={attachmentItems} onRemove={removeAttachment} />
        }
        footer={(actions) => messenger ? (
          <ChatComposerPrimaryAction hasActiveTurn={Boolean(activeTurnId)} senderActions={actions} primaryAction={{
            attachmentOnlyReady, attachmentsBusy, queueReady: activeQueueReady,
            submitting: submitting || queuedTurnEdit.retrieving, onCancelActiveTurn, onSubmit: () => void submitDraft(draft),
          }} />
        ) : (
          <ChatComposerFooter
            commandControl={{
              active: commandController.slashMenuOpen,
              disabled: queuedTurnEdit.retrieving,
              onOpen: openSlashMenu,
            }}
            config={config}
            contextCompacting={contextCompacting}
            contextUsage={contextUsage}
            hasActiveTurn={Boolean(activeTurnId)}
            modeBadges={{
              goalModeEnabled: modeController.goalModeEnabled,
              onClearGoal: modeController.clearGoalMode,
              onClearReview: modeController.clearReviewMode,
              reviewModeEnabled: modeController.reviewModeEnabled,
            }}
            modelOpenSignal={modeController.modelOpenSignal}
            model={selectedThreadModel.model}
            modelFallbackCode={selectedThreadModel.fallbackModelCode}
            modelProvider={selectedThreadModel.provider}
            primaryAction={{
              attachmentOnlyReady,
              attachmentsBusy,
              queueReady: activeQueueReady,
              submitting: submitting || queuedTurnEdit.retrieving,
              onCancelActiveTurn,
              onSubmit: () => void submitDraft(draft),
            }}
            senderActions={actions}
            thinkingControl={{
              config: modeController.thinkingConfig,
              disabled: queuedTurnEdit.retrieving,
              effort: modeController.thinkingEffort,
              enabled: modeController.thinkingEnabled,
              onEffortChange: modeController.setThinkingEffort,
              onEnabledChange: modeController.setThinkingEnabled,
            }}
            onAccessModeChange={onAccessModeChange}
            onSelectModel={selectModel}
          />
        )}
      />
    </div>
  );
}

function isPlainEnter(event: ReactKeyboardEvent): boolean {
  const nativeEvent = event.nativeEvent as KeyboardEvent & { isComposing?: boolean };
  return event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !nativeEvent.isComposing;
}
