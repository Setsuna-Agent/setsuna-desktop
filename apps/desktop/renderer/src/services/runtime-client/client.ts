import { workspaceTargetProjectId, workspaceTargetRootId, type WorkspaceProjectTarget } from '@setsuna-desktop/contracts';
import type {
  WorkspaceFileChangeAction,
  AddWorkspaceProjectInput,
  UpdateWorkspaceProjectInput,
  ThreadFileChangesInput,
  ThreadFileChangesResult,
  RuntimeFileChangeOperation,
  RuntimeFileChangePreviewInput,
  AnswerRuntimeApprovalInput,
  CreateThreadInput,
  ForkThreadInput,
  DesktopRuntimeClient,
  DesktopThreadDeletionResult,
  ThreadDeletionOptions,
  MessageDeleteInput,
  MessagePatch,
  QueueTurnInput,
  QueuedTurnInputResponse,
  ReorderQueuedTurnInputsInput,
  ReorderQueuedTurnInputsResponse,
  DeleteQueuedTurnInputResponse,
  RegenerateMessageInput,
  RuntimeApprovalList,
  RuntimeConfigInput,
  RuntimeConfigState,
  RuntimeMessagePage,
  RuntimeMessagePageQuery,
  RuntimeRequestInput,
  RuntimeFeatureOperationResponse,
  RuntimeThread,
  RuntimeQueuedTurnInput,
  SendTurnInput,
  SendTurnResponse,
  StartTurnResponse,
  SteerTurnInput,
  ThreadList,
  ThreadPatch,
  ThreadQuery,
  WorkspaceEntry,
  WorkspaceEntryCreateInput,
  WorkspaceEntryRenameInput,
  WorkspaceEntryMoveInput,
  WorkspaceEntryList,
  WorkspaceEntrySearchResponse,
  WorkspaceFileRead,
  WorkspaceFileSaveInput,
  WorkspaceProject,
  WorkspaceProjectList,
  WorkspaceSearchResponse,
  WorkspaceSearchOptions,
  WorkspaceEntrySearchOptions,
  WorkspaceStatus,
  WorkspaceWorktree,
  WorkspaceWorktreeArchive,
  WorkspaceWorktreeEnvironment,
  WorkspaceWorktreeSettingsState,
  WorkspaceWorktreeSetup,
  WorktreeSettingState,
} from '@setsuna-desktop/contracts';
import { RuntimeClientError } from './runtimeClientErrors.js';

/**
 * 基于 preload bridge 构造 renderer 侧 runtime client；renderer 永远不直接访问 runtime 端口。
 */
export function createDesktopRuntimeClient(): DesktopRuntimeClient {
  const bridge = window.setsunaDesktop?.runtime;
  if (!bridge) throw new Error('Desktop runtime bridge is unavailable.');

  // 底层 request 只留在适配器闭包内，避免 renderer 业务绕过窄 client 契约。
  const request = <T = unknown>(input: RuntimeRequestInput): Promise<T> => bridge.request<T>(input);
  const requestEntryMutation = async <T>(input: RuntimeRequestInput): Promise<T> => {
    // IPC strips custom properties from thrown errors; reuse the structured response envelope.
    const response = await request<RuntimeFeatureOperationResponse<T>>({ ...input, responseMode: 'feature-operation' });
    if (!response.ok) throw new RuntimeClientError(response.error.code, response.error.message);
    return response.value;
  };

  return {
    getThreadFileChangePreview(threadId: string, input: RuntimeFileChangePreviewInput) {
      return request<RuntimeFileChangeOperation[]>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/file-changes/preview`, method: 'POST', body: input,
      });
    },
    applyThreadFileChanges(threadId: string, input: ThreadFileChangesInput, action: WorkspaceFileChangeAction) {
      return request<ThreadFileChangesResult>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/file-changes/${action}`,
        method: 'POST',
        body: input,
      });
    },
    linkAttachment(file) {
      return bridge.linkAttachment(file);
    },
    uploadAttachment(input) {
      return bridge.uploadAttachment(input);
    },
    deleteAttachment(assetId) {
      return request({
        path: `/v1/attachments/${encodeURIComponent(assetId)}`,
        method: 'DELETE',
      });
    },
    listThreads(query: ThreadQuery = {}) {
      const params = new URLSearchParams();
      if (query.search) params.set('search', query.search);
      if (query.includeArchived) params.set('includeArchived', 'true');
      if (query.includeFeatures) params.set('includeFeatures', 'true');
      if (query.ancestorThreadId) params.set('ancestorThreadId', query.ancestorThreadId);
      if (query.parentThreadId) params.set('parentThreadId', query.parentThreadId);
      if (query.scope) params.set('scope', query.scope);
      if (query.projectId) params.set('projectId', query.projectId);
      const suffix = params.size ? `?${params}` : '';
      return request<ThreadList>({ path: `/v1/threads${suffix}` });
    },
    async getThread(threadId: string, options: { fullHistory?: boolean } = {}) {
      // Preserve the HTTP missing-thread distinction across Electron's error serialization.
      const response = await request<RuntimeFeatureOperationResponse<RuntimeThread>>({
        path: `/v1/threads/${encodeURIComponent(threadId)}${options.fullHistory ? '' : '?messageLimit=160'}`,
        responseMode: 'feature-operation',
      });
      if (!response.ok) throw new RuntimeClientError(
        response.status === 404 ? 'thread_not_found' : response.error.code, response.error.message,
      );
      return response.value;
    },
    async getThreadIfChanged(threadId: string, lastSeq: number, activeTurnId: string | null) {
      const params = new URLSearchParams({ messageLimit: '160', knownSeq: String(lastSeq), knownActiveTurnId: activeTurnId ?? '' });
      const response = await request<RuntimeFeatureOperationResponse<RuntimeThread | null>>({
        path: `/v1/threads/${encodeURIComponent(threadId)}?${params}`,
        responseMode: 'feature-operation',
      });
      if (!response.ok) throw new RuntimeClientError(
        response.status === 404 ? 'thread_not_found' : response.error.code, response.error.message,
      );
      return response.value;
    },
    listThreadMessages(threadId: string, query: RuntimeMessagePageQuery = {}) {
      const params = new URLSearchParams();
      if (query.before !== undefined) params.set('before', String(query.before));
      if (query.beforeMessageId) params.set('beforeMessageId', query.beforeMessageId);
      if (query.limit !== undefined) params.set('limit', String(query.limit));
      const suffix = params.size ? `?${params}` : '';
      return request<RuntimeMessagePage>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/messages${suffix}`,
      });
    },
    createThread(input: CreateThreadInput = {}) {
      return request<RuntimeThread>({ path: '/v1/threads', method: 'POST', body: input });
    },
    forkThread(threadId: string, input: ForkThreadInput) {
      return request<RuntimeThread>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/fork`, method: 'POST', body: input,
      });
    },
    updateThread(threadId: string, patch: ThreadPatch) {
      return request<RuntimeThread>({
        path: `/v1/threads/${encodeURIComponent(threadId)}`,
        method: 'PATCH',
        body: patch,
      });
    },
    async deleteThread(threadId: string, options?: ThreadDeletionOptions) {
      const result = await request<DesktopThreadDeletionResult | undefined>({
        path: `/v1/threads/${encodeURIComponent(threadId)}`,
        method: 'DELETE',
        ...(options ? { body: options } : {}),
      });
      if (result?.cancelled) throw new RuntimeClientError('thread_deletion_cancelled', 'Thread deletion cancelled.');
    },
    clearThreadContext(threadId: string) {
      return request<RuntimeThread>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/context`,
        method: 'DELETE',
      });
    },
    compactThreadContext(threadId: string) {
      return request<RuntimeThread>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/context/compact`,
        method: 'POST',
      });
    },
    getPromptSuggestion(threadId, turnId) {
      return request<string | null>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/prompt-suggestion`,
      });
    },
    sendTurn(threadId: string, input: SendTurnInput) {
      return request<StartTurnResponse>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/turns`,
        method: 'POST',
        body: input,
      });
    },
    steerTurn(threadId: string, turnId: string, input: SteerTurnInput) {
      return request<SendTurnResponse>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/steer`,
        method: 'POST',
        body: input,
      });
    },
    queueTurnInput(threadId: string, input: QueueTurnInput) {
      return request<QueuedTurnInputResponse>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/queued-turn-inputs`,
        method: 'POST',
        body: input,
      });
    },
    reorderQueuedTurnInputs(threadId: string, input: ReorderQueuedTurnInputsInput) {
      return request<ReorderQueuedTurnInputsResponse>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/queued-turn-inputs/reorder`,
        method: 'POST',
        body: input,
      });
    },
    retrieveQueuedTurnInput(threadId: string, inputId: string) {
      return request<RuntimeQueuedTurnInput>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/queued-turn-inputs/${encodeURIComponent(inputId)}/retrieve`,
        method: 'POST',
      });
    },
    deleteQueuedTurnInput(threadId: string, inputId: string) {
      return request<DeleteQueuedTurnInputResponse>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/queued-turn-inputs/${encodeURIComponent(inputId)}`,
        method: 'DELETE',
      });
    },
    sendQueuedTurnInputNow(threadId: string, inputId: string) {
      return request<QueuedTurnInputResponse>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/queued-turn-inputs/${encodeURIComponent(inputId)}/send-now`,
        method: 'POST',
      });
    },
    updateMessage(threadId: string, messageId: string, patch: MessagePatch) {
      return request<RuntimeThread>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}`,
        method: 'PATCH',
        body: patch,
      });
    },
    deleteMessages(threadId: string, input: MessageDeleteInput) {
      return request<RuntimeThread>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/messages`,
        method: 'DELETE',
        body: input,
      });
    },
    regenerateFromMessage(threadId: string, messageId: string, input: RegenerateMessageInput) {
      return request<SendTurnResponse>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}/regenerate`,
        method: 'POST',
        body: input,
      });
    },
    cancelTurn(threadId: string, turnId: string) {
      return request<void>({
        path: `/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/cancel`,
        method: 'POST',
      });
    },
    subscribeEvents(threadId, sinceSeq, onBatch) {
      return bridge.startSse(threadId, sinceSeq, onBatch);
    },
    getConfig() {
      return request<RuntimeConfigState>({ path: '/v1/config' });
    },
    saveConfig(input: RuntimeConfigInput) {
      return request<RuntimeConfigState>({ path: '/v1/config', method: 'PUT', body: input });
    },
    listProjects() {
      return request<WorkspaceProjectList>({ path: '/v1/projects' });
    },
    listProjectWorktrees(projectId) {
      return request<WorkspaceWorktree[]>({ path: `/v1/projects/${encodeURIComponent(projectId)}/worktrees` });
    },
    createProjectWorktree(projectId) {
      return request<{ id: string }>({ path: `/v1/projects/${encodeURIComponent(projectId)}/worktrees`, method: 'POST' });
    },
    removeProjectWorktree(projectId, worktreeId) {
      return request<void>({ path: `/v1/projects/${encodeURIComponent(projectId)}/worktrees/${encodeURIComponent(worktreeId)}`, method: 'DELETE' });
    },
    listProjectWorktreeArchives(projectId) {
      return request<WorkspaceWorktreeArchive[]>({ path: `/v1/projects/${encodeURIComponent(projectId)}/worktree-archives` });
    },
    restoreProjectWorktree(projectId, worktreeId) {
      return request<void>({ path: `/v1/projects/${encodeURIComponent(projectId)}/worktree-archives/${encodeURIComponent(worktreeId)}`, method: 'POST' });
    },
    getProjectWorktreeSettings(projectId) {
      return request<WorkspaceWorktreeSettingsState>({ path: `/v1/projects/${encodeURIComponent(projectId)}/worktree-settings` });
    },
    saveProjectWorktreeSettings(projectId, input) {
      return request<WorkspaceWorktreeSettingsState>({
        path: `/v1/projects/${encodeURIComponent(projectId)}/worktree-settings`, method: 'PUT', body: input,
      });
    },
    getProjectWorktreeEnvironment(projectId) {
      return request<WorktreeSettingState<WorkspaceWorktreeEnvironment>>({ path: `/v1/projects/${encodeURIComponent(projectId)}/worktree-environment` });
    },
    saveProjectWorktreeEnvironment(projectId, input) {
      return request<WorktreeSettingState<WorkspaceWorktreeEnvironment>>({
        path: `/v1/projects/${encodeURIComponent(projectId)}/worktree-environment`, method: 'PUT', body: input,
      });
    },
    getProjectWorktreeSetup(projectId) {
      return request<WorkspaceWorktreeSetup>({ path: `/v1/projects/${encodeURIComponent(projectId)}/worktree-setup` });
    },
    setProjectWorktreeSetup(projectId, input) {
      return request<WorkspaceWorktreeSetup>({
        path: `/v1/projects/${encodeURIComponent(projectId)}/worktree-setup`, method: 'PUT', body: input,
      });
    },
    listUnavailableProjectRootIds(projectId) {
      return request<string[]>({ path: `/v1/projects/${encodeURIComponent(projectId)}/unavailable-roots` });
    },
    addProject(input: AddWorkspaceProjectInput) {
      return request<WorkspaceProject>({ path: '/v1/projects', method: 'POST', body: input });
    },
    updateProject(projectId: string, input: UpdateWorkspaceProjectInput) {
      return request<WorkspaceProject>({
        path: `/v1/projects/${encodeURIComponent(projectId)}`,
        method: 'PATCH',
        body: input,
      });
    },
    archiveProject(projectId: string) {
      return request<void>({ path: `/v1/projects/${encodeURIComponent(projectId)}/archive`, method: 'POST' });
    },
    removeProject(projectId: string) {
      return request<void>({ path: `/v1/projects/${encodeURIComponent(projectId)}`, method: 'DELETE' });
    },
    getWorkspaceStatus(query = {}) {
      const params = new URLSearchParams();
      if (query.projectId) params.set('projectId', query.projectId);
      if (query.rootId) params.set('rootId', query.rootId);
      if (query.threadId) params.set('threadId', query.threadId);
      const suffix = params.size ? `?${params}` : '';
      return request<WorkspaceStatus>({ path: `/v1/workspace/status${suffix}` });
    },
    listProjectEntries(projectId: WorkspaceProjectTarget, path = '.') {
      return request<WorkspaceEntryList>({
        path: workspaceRequestPath(projectId, `/files?path=${encodeURIComponent(path)}`),
      });
    },
    searchProjectEntries(projectId: WorkspaceProjectTarget, query = '', parent?: string | null, options: WorkspaceEntrySearchOptions = {}) {
      const params = new URLSearchParams();
      params.set('q', query);
      if (parent !== undefined && parent !== null) params.set('parent', parent);
      if (options.filesOnly) params.set('filesOnly', 'true');
      for (const extension of options.fileExtensions ?? []) params.append('extension', extension);
      return request<WorkspaceEntrySearchResponse>({
        path: workspaceRequestPath(projectId, `/entries/search?${params}`),
      });
    },
    readProjectFile(projectId: WorkspaceProjectTarget, path: string) {
      return request<WorkspaceFileRead>({
        path: workspaceRequestPath(projectId, `/read?path=${encodeURIComponent(path)}`),
      });
    },
    createProjectEntry(projectId: WorkspaceProjectTarget, input: WorkspaceEntryCreateInput) {
      return requestEntryMutation<WorkspaceEntry>({
        path: workspaceRequestPath(projectId, `/entries`), method: 'POST', body: input,
      });
    },
    renameProjectEntry(projectId: WorkspaceProjectTarget, path: string, input: WorkspaceEntryRenameInput) {
      return requestEntryMutation<WorkspaceEntry>({
        path: workspaceRequestPath(projectId, `/entries?path=${encodeURIComponent(path)}`),
        method: 'PATCH', body: input,
      });
    },
    moveProjectEntry(projectId: WorkspaceProjectTarget, path: string, input: WorkspaceEntryMoveInput) {
      return requestEntryMutation<WorkspaceEntry>({
        path: workspaceRequestPath(projectId, `/entries/move?path=${encodeURIComponent(path)}`),
        method: 'POST', body: input,
      });
    },
    deleteProjectEntry(projectId: WorkspaceProjectTarget, path: string) {
      return request<void>({
        path: workspaceRequestPath(projectId, `/entries?path=${encodeURIComponent(path)}`),
        method: 'DELETE',
      });
    },
    readProjectFileForEdit(projectId: WorkspaceProjectTarget, path: string) {
      return request<WorkspaceFileRead>({
        path: workspaceRequestPath(projectId, `/read?path=${encodeURIComponent(path)}&mode=edit`),
      });
    },
    saveProjectFile(projectId: WorkspaceProjectTarget, path: string, input: WorkspaceFileSaveInput) {
      return request<WorkspaceFileRead>({
        path: workspaceRequestPath(projectId, `/write?path=${encodeURIComponent(path)}`),
        method: 'PUT',
        body: input,
      });
    },
    searchProject(projectId: WorkspaceProjectTarget, query: string, options: WorkspaceSearchOptions = {}) {
      const params = new URLSearchParams({ q: query });
      for (const extension of options.fileExtensions ?? []) params.append('extension', extension);
      return request<WorkspaceSearchResponse>({
        path: workspaceRequestPath(projectId, `/search?${params}`),
      });
    },
    listApprovals() {
      return request<RuntimeApprovalList>({ path: '/v1/approvals' });
    },
    answerApproval(approvalId: string, { threadId, ...answer }: AnswerRuntimeApprovalInput & { threadId?: string | null }) {
      const threadQuery = threadId ? `?threadId=${encodeURIComponent(threadId)}` : '';
      return request<void>({ path: `/v1/approvals/${encodeURIComponent(approvalId)}${threadQuery}`, method: 'POST', body: answer });
    },
  };
}

/** Keep directory selection explicit on the wire while preserving single-directory callers. */
function workspaceRequestPath(target: WorkspaceProjectTarget, suffix: string): string {
  const rootId = workspaceTargetRootId(target);
  const rootQuery = rootId ? `${suffix.includes('?') ? '&' : '?'}rootId=${encodeURIComponent(rootId)}` : '';
  return `/v1/projects/${encodeURIComponent(workspaceTargetProjectId(target))}${suffix}${rootQuery}`;
}
