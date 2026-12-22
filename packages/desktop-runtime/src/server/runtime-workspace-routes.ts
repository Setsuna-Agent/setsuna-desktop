import { readRuntimeThreadMetadata } from '../runtime/thread-metadata.js';
import {
  WORKSPACE_ENTRY_EXISTS_ERROR_CODE,
  workspaceTarget,
  type WorkspaceProjectTarget,
  WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES,
  type WorkspaceFileSaveInput,
  type WorkspaceEntryCreateInput,
  type WorkspaceEntryRenameInput,
  type WorkspaceEntryMoveInput,
  type WorkspaceSearchResponse,
  type WorkspaceSearchOptions,
  normalizeWorkspaceSearchExtensions,
} from '@setsuna-desktop/contracts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { URL } from 'node:url';
import type { WorkspaceProjectStore } from '../ports/workspace-project-store.js';
import { WorkspaceSearchCancelledError } from '../ports/workspace-search-engine.js';
import {
  archiveRuntimeWorkspaceProject,
  removeRuntimeWorkspaceProject,
  saveRuntimeWorkspaceFile,
} from '../runtime/use-cases/workspace-operations.js';
import {
  createRuntimeProjectWorktree, listRuntimeProjectWorktrees, readRuntimeWorktreeSetup,
  removeRuntimeProjectWorktree, requireWorktreeProject, restoreRuntimeProjectWorktree, updateRuntimeWorktreeSetup,
} from '../runtime/use-cases/workspace-worktrees.js';
import {
  readRuntimeWorktreeEnvironment, readRuntimeWorktreeSettings, saveRuntimeWorktreeEnvironment, saveRuntimeWorktreeSettings,
} from '../runtime/use-cases/worktree-settings.js';
import { assertSafeRuntimeId } from '../security/runtime-id.js';
import { isNodeErrorCode } from '../shared/node-errors.js';
import { RuntimeHttpError } from './http-error.js';
import { decodeRuntimeId, readBody, responseCloseSignal, sendJson } from './http-utils.js';
import type { RuntimeFactory } from './types.js';

const PROJECT_CONTENT_SEARCH_SUPERSEDE_KEY = 'project-content-search';

export async function searchWorkspaceProjectForRest(
  workspaceProjects: Pick<WorkspaceProjectStore, 'search'>,
  projectId: WorkspaceProjectTarget,
  query: string,
  options: WorkspaceSearchOptions = {},
): Promise<WorkspaceSearchResponse> {
  try {
    return await workspaceProjects.search(projectId, query, {
      supersedeKey: PROJECT_CONTENT_SEARCH_SUPERSEDE_KEY,
      ...options,
    });
  } catch (error) {
    if (!(error instanceof WorkspaceSearchCancelledError)) throw error;
    return { query, results: [], truncated: false, superseded: true };
  }
}

export async function handleRuntimeWorkspaceRequest(
  runtime: RuntimeFactory,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
): Promise<boolean> {
  if (request.method === 'GET' && url.pathname === '/v1/projects') {
    sendJson(response, 200, await runtime.workspaceProjects.listProjects());
    return true;
  }

  if (request.method === 'POST' && url.pathname === '/v1/projects') {
    sendJson(response, 201, await runtime.workspaceProjects.addProject(await readBody(request)));
    return true;
  }

  const worktreesMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/worktrees$/u);
  if (worktreesMatch && (request.method === 'GET' || request.method === 'POST')) {
    const projectId = decodeRuntimeId(worktreesMatch[1], 'Project id');
    if (request.method === 'POST') {
      sendJson(response, 201, await createRuntimeProjectWorktree(runtime, projectId, responseCloseSignal(response)));
    } else {
      sendJson(response, 200, await listRuntimeProjectWorktrees(runtime, projectId));
    }
    return true;
  }

  const worktreeMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/worktrees\/([^/]+)$/u);
  if (worktreeMatch && request.method === 'DELETE') {
    await removeRuntimeProjectWorktree(runtime, decodeRuntimeId(worktreeMatch[1], 'Project id'), decodeRuntimeId(worktreeMatch[2], 'Worktree id'),
      { signal: responseCloseSignal(response) });
    sendJson(response, 200, { ok: true });
    return true;
  }

  const settingsMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/worktree-settings$/u);
  if (settingsMatch && (request.method === 'GET' || request.method === 'PUT')) {
    const projectId = decodeRuntimeId(settingsMatch[1], 'Project id');
    const settings = request.method === 'GET' ? await readRuntimeWorktreeSettings(runtime, projectId)
      : await saveRuntimeWorktreeSettings(runtime, projectId, await readBody(request));
    sendJson(response, 200, settings);
    return true;
  }
  const environmentMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/worktree-environment$/u);
  if (environmentMatch && (request.method === 'GET' || request.method === 'PUT')) {
    const projectId = decodeRuntimeId(environmentMatch[1], 'Project id');
    const environment = request.method === 'GET' ? await readRuntimeWorktreeEnvironment(runtime, projectId)
      : await saveRuntimeWorktreeEnvironment(runtime, projectId, await readBody(request));
    sendJson(response, 200, environment);
    return true;
  }
  const archivesMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/worktree-archives(?:\/([^/]+))?$/u);
  if (archivesMatch) {
    const projectId = decodeRuntimeId(archivesMatch[1], 'Project id');
    if (request.method === 'GET' && !archivesMatch[2]) {
      sendJson(response, 200, await runtime.workspaceFork.listArchives(await requireWorktreeProject(runtime, projectId)));
      return true;
    }
    if (request.method === 'POST' && archivesMatch[2]) {
      await restoreRuntimeProjectWorktree(runtime, projectId, decodeRuntimeId(archivesMatch[2], 'Worktree id'));
      sendJson(response, 200, { ok: true });
      return true;
    }
  }

  const setupMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/worktree-setup$/u);
  if (setupMatch && (request.method === 'GET' || request.method === 'PUT')) {
    const projectId = runtimeQueryId(decodeURIComponent(setupMatch[1]), 'Project id');
    const setup = request.method === 'GET'
      ? await readRuntimeWorktreeSetup(runtime, projectId)
      : await updateRuntimeWorktreeSetup(runtime, projectId, await readBody(request));
    sendJson(response, 200, setup);
    return true;
  }

  const unavailableRootsMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/unavailable-roots$/u);
  if (unavailableRootsMatch && request.method === 'GET') {
    sendJson(response, 200, await runtime.workspaceProjects.listUnavailableProjectRootIds(decodeURIComponent(unavailableRootsMatch[1])));
    return true;
  }

  const projectUpdateMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)$/u);
  if (projectUpdateMatch && request.method === 'PATCH') {
    sendJson(
      response,
      200,
      await runtime.workspaceProjects.updateProject(
        decodeURIComponent(projectUpdateMatch[1]),
        await readBody(request),
      ),
    );
    return true;
  }

  if (request.method === 'GET' && url.pathname === '/v1/workspace/root') {
    // Native file actions need the registered directory without the status endpoint's file count scan.
    const projectId = runtimeQueryId(url.searchParams.get('projectId'), 'Project id');
    const target = workspaceTarget(projectId, url.searchParams.get('rootId'));
    sendJson(response, 200, { path: await runtime.workspaceProjects.resolveWorkspaceRoot(target) });
    return true;
  }

  if (request.method === 'GET' && url.pathname === '/v1/workspace/status') {
    if (url.searchParams.has('threadId')) {
      const threadId = runtimeQueryId(url.searchParams.get('threadId'), 'Thread id');
      const thread = await readRuntimeThreadMetadata(runtime.threadStore, threadId);
      if (!thread) {
        sendJson(response, 404, { error: 'Thread not found' });
        return true;
      }
      const projectId = thread.workspaceId ?? thread.projectId
        ?? (await runtime.workspaceProjects.ensureTemporaryWorkspace({
          threadId,
          createdAt: thread.createdAt,
        })).id;
      sendJson(response, 200, await runtime.workspaceProjects.getStatus(workspaceTarget(projectId, url.searchParams.get('rootId')), thread.workspaceId ? thread.projectId : undefined));
      return true;
    }
    sendJson(
      response,
      200,
      await runtime.workspaceProjects.getStatus(url.searchParams.has('projectId')
        ? workspaceTarget(url.searchParams.get('projectId')!, url.searchParams.get('rootId')) : undefined),
    );
    return true;
  }

  const projectArchiveMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/archive$/u);
  if (projectArchiveMatch && request.method === 'POST') {
    await archiveRuntimeWorkspaceProject(
      runtime,
      decodeURIComponent(projectArchiveMatch[1]),
    );
    sendJson(response, 200, { ok: true });
    return true;
  }

  const projectMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)$/u);
  if (projectMatch && request.method === 'DELETE') {
    await removeRuntimeWorkspaceProject(runtime, decodeURIComponent(projectMatch[1]));
    sendJson(response, 200, { ok: true });
    return true;
  }

  const projectFilesMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/files$/u);
  if (projectFilesMatch && request.method === 'GET') {
    sendJson(
      response,
      200,
      await runtime.workspaceProjects.listEntries(
        workspaceTarget(decodeURIComponent(projectFilesMatch[1]), url.searchParams.get('rootId')),
        url.searchParams.get('path') ?? '.',
      ),
    );
    return true;
  }

  const projectEntriesMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/entries$/u);
  if (projectEntriesMatch && request.method === 'POST') {
    sendJson(response, 201, await workspaceEntryMutationForRest(runtime.workspaceProjects.createEntry(
      workspaceTarget(decodeURIComponent(projectEntriesMatch[1]), url.searchParams.get('rootId')), await readBody<WorkspaceEntryCreateInput>(request),
    )));
    return true;
  }
  if (projectEntriesMatch && request.method === 'PATCH') {
    sendJson(response, 200, await workspaceEntryMutationForRest(runtime.workspaceProjects.renameEntry(
      workspaceTarget(decodeURIComponent(projectEntriesMatch[1]), url.searchParams.get('rootId')), url.searchParams.get('path') ?? '',
      await readBody<WorkspaceEntryRenameInput>(request),
    )));
    return true;
  }
  if (projectEntriesMatch && request.method === 'DELETE') {
    await runtime.workspaceProjects.deleteEntry(
      workspaceTarget(decodeURIComponent(projectEntriesMatch[1]), url.searchParams.get('rootId')), url.searchParams.get('path') ?? '',
    );
    sendJson(response, 200, { ok: true });
    return true;
  }
  const projectEntryMoveMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/entries\/move$/u);
  if (projectEntryMoveMatch && request.method === 'POST') {
    sendJson(response, 200, await workspaceEntryMutationForRest(runtime.workspaceProjects.moveEntry(
      workspaceTarget(decodeURIComponent(projectEntryMoveMatch[1]), url.searchParams.get('rootId')), url.searchParams.get('path') ?? '',
      await readBody<WorkspaceEntryMoveInput>(request),
    )));
    return true;
  }
  const projectEntriesSearchMatch = url.pathname.match(
    /^\/v1\/projects\/([^/]+)\/entries\/search$/u,
  );
  if (projectEntriesSearchMatch && request.method === 'GET') {
    sendJson(
      response,
      200,
      await runtime.workspaceProjects.searchEntries(
        workspaceTarget(decodeURIComponent(projectEntriesSearchMatch[1]), url.searchParams.get('rootId')),
        url.searchParams.get('q') ?? '',
        url.searchParams.has('parent') ? url.searchParams.get('parent') : undefined,
        { filesOnly: url.searchParams.get('filesOnly') === 'true', fileExtensions: searchFileExtensions(url) },
      ),
    );
    return true;
  }

  const projectReadMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/read$/u);
  if (projectReadMatch && request.method === 'GET') {
    sendJson(
      response,
      200,
      await runtime.workspaceProjects.readFile(
        workspaceTarget(decodeURIComponent(projectReadMatch[1]), url.searchParams.get('rootId')),
        url.searchParams.get('path') ?? '',
        // CodeView virtualizes long files, so the regular preview can use the
        // same complete-content budget as edit mode instead of the legacy
        // lightweight prefix.
        { maxTextBytes: WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES },
      ),
    );
    return true;
  }

  const projectWriteMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/write$/u);
  if (projectWriteMatch && request.method === 'PUT') {
    sendJson(
      response,
      200,
      await saveRuntimeWorkspaceFile(
        runtime.workspaceProjects,
        workspaceTarget(decodeURIComponent(projectWriteMatch[1]), url.searchParams.get('rootId')),
        url.searchParams.get('path') ?? '',
        await readBody<WorkspaceFileSaveInput>(request),
      ),
    );
    return true;
  }

  const projectSearchMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/search$/u);
  if (projectSearchMatch && request.method === 'GET') {
    const query = url.searchParams.get('q') ?? '';
    sendJson(
      response,
      200,
      await searchWorkspaceProjectForRest(
        runtime.workspaceProjects,
        workspaceTarget(decodeURIComponent(projectSearchMatch[1]), url.searchParams.get('rootId')),
        query,
        { fileExtensions: searchFileExtensions(url) },
      ),
    );
    return true;
  }

  return false;
}

function searchFileExtensions(url: URL): string[] {
  try {
    return normalizeWorkspaceSearchExtensions(url.searchParams.getAll('extension'));
  } catch {
    throw new RuntimeHttpError(400, 'Invalid file extension.', 'invalid_file_extension');
  }
}

async function workspaceEntryMutationForRest<T>(mutation: Promise<T>): Promise<T> {
  try {
    return await mutation;
  } catch (error) {
    if (isNodeErrorCode(error, 'EEXIST')) {
      throw new RuntimeHttpError(409, 'A file or folder with that name already exists.', WORKSPACE_ENTRY_EXISTS_ERROR_CODE);
    }
    throw error;
  }
}

function runtimeQueryId(value: string | null, label: string): string {
  try {
    return assertSafeRuntimeId(value ?? '', label);
  } catch {
    throw new RuntimeHttpError(400, `${label} is invalid.`, 'invalid_runtime_id');
  }
}
