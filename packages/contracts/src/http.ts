import type { AnswerRuntimeApprovalInput, RuntimeApprovalList } from './approvals.js';
import type {
  RuntimeAttachmentDeleteResponse,
  RuntimeAttachmentUploadInput,
  RuntimeStoredMessageAttachment,
} from './attachments.js';
import type {
  RuntimeConfigInput,
  RuntimeConfigState,
} from './config.js';
import type { RuntimeEventBatch } from './events.js';
import type { ThreadDeletionOptions } from './threads/deletion.js';
import type { RuntimeFileChangeOperation, RuntimeFileChangePreviewInput } from './workspace/file-change-group-types.js';
import type {
  CreateThreadInput,
  ForkThreadInput,
  DeleteQueuedTurnInputResponse,
  MessageDeleteInput,
  MessagePatch,
  RuntimeMessagePage,
  RuntimeMessagePageQuery,
  ReorderQueuedTurnInputsInput,
  ReorderQueuedTurnInputsResponse,
  QueuedTurnInputResponse,
  QueueTurnInput,
  RegenerateMessageInput,
  RuntimeThread,
  RuntimeQueuedTurnInput,
  SendTurnInput,
  SendTurnResponse,
  StartTurnResponse,
  SteerTurnInput,
  ThreadList,
  ThreadPatch,
  ThreadQuery,
} from './threads.js';
import type {
  AddWorkspaceProjectInput,
  UpdateWorkspaceProjectInput,
  ThreadFileChangesInput,
  ThreadFileChangesResult,
  WorkspaceFileChangeAction,
  WorkspaceEntry,
  WorkspaceEntryCreateInput,
  WorkspaceEntryRenameInput,
  WorkspaceEntryMoveInput,
  WorkspaceEntryList,
  WorkspaceEntrySearchResponse,
  WorkspaceFileRead,
  WorkspaceFileSaveInput,
  WorkspaceProject,
  WorkspaceProjectTarget,
  WorkspaceProjectList,
  WorkspaceSearchResponse,
  WorkspaceSearchOptions,
  WorkspaceEntrySearchOptions,
  WorkspaceStatus,
  WorkspaceStatusQuery,
  WorkspaceWorktree,
  WorkspaceWorktreeSetup,
  WorkspaceWorktreeSetupUpdate,
} from './workspace.js';
import type {
  WorkspaceWorktreeArchive, WorkspaceWorktreeEnvironment, WorkspaceWorktreeSettings, WorkspaceWorktreeSettingsState, WorktreeSettingState,
} from './workspace/worktree-settings.js';

export type RuntimeHealth = {
  ok: true;
  service: 'setsuna-desktop-runtime';
  startedAt: string;
  version: string;
};

export type RuntimeRequestInput = {
  path: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Correlates a renderer AbortSignal with the private localhost request in main. */
  requestId?: string;
  /** Preserves typed Feature failures across Electron IPC. */
  responseMode?: 'body' | 'feature-operation';
};

export type RuntimeFeatureOperationResponse<TValue = unknown> =
  | Readonly<{ ok: true; value: TValue }>
  | Readonly<{
      ok: false;
      status: number;
      error: Readonly<{
        code: string;
        message: string;
        retryable: boolean;
        details?: unknown;
      }>;
    }>;

export type DesktopRuntimeClient = {
  getThreadFileChangePreview(threadId: string, input: RuntimeFileChangePreviewInput): Promise<RuntimeFileChangeOperation[]>;
  linkAttachment(file: File): Promise<RuntimeStoredMessageAttachment | null>;
  uploadAttachment(input: RuntimeAttachmentUploadInput): Promise<RuntimeStoredMessageAttachment>;
  deleteAttachment(assetId: string): Promise<RuntimeAttachmentDeleteResponse>;
  listThreads(query?: ThreadQuery): Promise<ThreadList>;
  /** Full history is opt-in; normal UI reads keep their bounded message window. */
  getThread(threadId: string, options?: { fullHistory?: boolean }): Promise<RuntimeThread>;
  /** Null means both the event watermark and active turn are unchanged. */
  getThreadIfChanged?(threadId: string, lastSeq: number, activeTurnId: string | null): Promise<RuntimeThread | null>;
  listThreadMessages(threadId: string, query?: RuntimeMessagePageQuery): Promise<RuntimeMessagePage>;
  createThread(input?: CreateThreadInput): Promise<RuntimeThread>;
  forkThread(threadId: string, input: ForkThreadInput): Promise<RuntimeThread>;
  updateThread(threadId: string, patch: ThreadPatch): Promise<RuntimeThread>;
  deleteThread(threadId: string, options?: ThreadDeletionOptions): Promise<void>;
  clearThreadContext(threadId: string): Promise<RuntimeThread>;
  compactThreadContext(threadId: string): Promise<RuntimeThread>;
  getPromptSuggestion(threadId: string, turnId: string): Promise<string | null>;
  sendTurn(threadId: string, input: SendTurnInput): Promise<StartTurnResponse>;
  steerTurn(threadId: string, turnId: string, input: SteerTurnInput): Promise<SendTurnResponse>;
  queueTurnInput(threadId: string, input: QueueTurnInput): Promise<QueuedTurnInputResponse>;
  reorderQueuedTurnInputs(threadId: string, input: ReorderQueuedTurnInputsInput): Promise<ReorderQueuedTurnInputsResponse>;
  retrieveQueuedTurnInput(threadId: string, inputId: string): Promise<RuntimeQueuedTurnInput>;
  deleteQueuedTurnInput(threadId: string, inputId: string): Promise<DeleteQueuedTurnInputResponse>;
  sendQueuedTurnInputNow(threadId: string, inputId: string): Promise<QueuedTurnInputResponse>;
  updateMessage(threadId: string, messageId: string, patch: MessagePatch): Promise<RuntimeThread>;
  deleteMessages(threadId: string, input: MessageDeleteInput): Promise<RuntimeThread>;
  regenerateFromMessage(threadId: string, messageId: string, input: RegenerateMessageInput): Promise<SendTurnResponse>;
  cancelTurn(threadId: string, turnId: string): Promise<void>;
  subscribeEvents(
    threadId: string,
    sinceSeq: number | undefined,
    onBatch: (batch: RuntimeEventBatch) => void,
  ): () => void;
  getConfig(): Promise<RuntimeConfigState>;
  saveConfig(input: RuntimeConfigInput): Promise<RuntimeConfigState>;
  listProjects(): Promise<WorkspaceProjectList>;
  listProjectWorktrees(projectId: string): Promise<WorkspaceWorktree[]>;
  createProjectWorktree(projectId: string): Promise<{ id: string }>;
  removeProjectWorktree(projectId: string, worktreeId: string): Promise<void>;
  listProjectWorktreeArchives(projectId: string): Promise<WorkspaceWorktreeArchive[]>;
  restoreProjectWorktree(projectId: string, worktreeId: string): Promise<void>;
  getProjectWorktreeSettings(projectId: string): Promise<WorkspaceWorktreeSettingsState>;
  saveProjectWorktreeSettings(projectId: string, input: WorktreeSettingState<WorkspaceWorktreeSettings>): Promise<WorkspaceWorktreeSettingsState>;
  getProjectWorktreeEnvironment(projectId: string): Promise<WorktreeSettingState<WorkspaceWorktreeEnvironment>>;
  saveProjectWorktreeEnvironment(projectId: string, input: WorktreeSettingState<WorkspaceWorktreeEnvironment>): Promise<WorktreeSettingState<WorkspaceWorktreeEnvironment>>;
  getProjectWorktreeSetup(projectId: string): Promise<WorkspaceWorktreeSetup>;
  setProjectWorktreeSetup(projectId: string, input: WorkspaceWorktreeSetupUpdate): Promise<WorkspaceWorktreeSetup>;
  listUnavailableProjectRootIds(projectId: string): Promise<string[]>;
  addProject(input: AddWorkspaceProjectInput): Promise<WorkspaceProject>;
  updateProject(projectId: string, input: UpdateWorkspaceProjectInput): Promise<WorkspaceProject>;
  archiveProject(projectId: string): Promise<void>;
  removeProject(projectId: string): Promise<void>;
  getWorkspaceStatus(query?: WorkspaceStatusQuery): Promise<WorkspaceStatus>;
  listProjectEntries(projectId: WorkspaceProjectTarget, path?: string): Promise<WorkspaceEntryList>;
  createProjectEntry(projectId: WorkspaceProjectTarget, input: WorkspaceEntryCreateInput): Promise<WorkspaceEntry>;
  renameProjectEntry(projectId: WorkspaceProjectTarget, path: string, input: WorkspaceEntryRenameInput): Promise<WorkspaceEntry>;
  moveProjectEntry(projectId: WorkspaceProjectTarget, path: string, input: WorkspaceEntryMoveInput): Promise<WorkspaceEntry>;
  deleteProjectEntry(projectId: WorkspaceProjectTarget, path: string): Promise<void>;
  searchProjectEntries(projectId: WorkspaceProjectTarget, query?: string, parent?: string | null, options?: WorkspaceEntrySearchOptions): Promise<WorkspaceEntrySearchResponse>;
  readProjectFile(projectId: WorkspaceProjectTarget, path: string): Promise<WorkspaceFileRead>;
  readProjectFileForEdit(projectId: WorkspaceProjectTarget, path: string): Promise<WorkspaceFileRead>;
  saveProjectFile(projectId: WorkspaceProjectTarget, path: string, input: WorkspaceFileSaveInput): Promise<WorkspaceFileRead>;
  applyThreadFileChanges(threadId: string, input: ThreadFileChangesInput, action: WorkspaceFileChangeAction): Promise<ThreadFileChangesResult>;
  searchProject(projectId: WorkspaceProjectTarget, query: string, options?: WorkspaceSearchOptions): Promise<WorkspaceSearchResponse>;
  listApprovals(): Promise<RuntimeApprovalList>;
  answerApproval(approvalId: string, input: AnswerRuntimeApprovalInput & { threadId?: string | null }): Promise<void>;
};
