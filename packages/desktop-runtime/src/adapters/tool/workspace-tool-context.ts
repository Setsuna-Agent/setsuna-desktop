import { isTemporaryWorkspaceProjectId, isValidWorkspaceEntryName } from '@setsuna-desktop/contracts';
import type { ToolExecutionContext } from '../../ports/tool-host.js';
import type { WorkspaceProjectStore } from '../../ports/workspace-project-store.js';
import { isNodeErrorCode } from '../../shared/node-errors.js';
import { canonicalFilesystemPath } from '../../security/workspace-path-policy.js';
import { resolveWritablePath } from './pc-local/pc-local-tool-paths.js';

/**
 * Resolve the workspace selected for a tool without turning a conversation workspace into
 * a persisted project scope. Global threads intentionally keep context.projectId undefined.
 */
export function workspaceProjectIdForToolContext(
  explicitProjectId: unknown,
  context: ToolExecutionContext,
): string | undefined {
  const backingProjectId = context.environment?.workspaceProjectId?.trim();
  const logicalProjectId = context.projectId?.trim();
  if (typeof explicitProjectId === 'string' && explicitProjectId.trim()) {
    const projectId = explicitProjectId.trim();
    if (isTemporaryWorkspaceProjectId(projectId)) {
      const activeWorkspaceId = backingProjectId || context.environment?.id.trim() || logicalProjectId;
      if (projectId !== activeWorkspaceId) {
        throw new Error('A conversation temporary workspace can only be used by its active thread.');
      }
    }
    if (backingProjectId && projectId === logicalProjectId) return backingProjectId;
    return projectId;
  }
  if (backingProjectId) return backingProjectId;
  if (logicalProjectId) return logicalProjectId;
  return context.environment?.id.trim() || undefined;
}

/** Both editor and worker exports must still target the active, writable project at commit.
 * A single filename plus exclusive creation prevents traversal and overwriting an existing file. */
export async function createWorkspaceToolFile(
  projects: Pick<WorkspaceProjectStore, 'createEntry'> | undefined,
  context: ToolExecutionContext, name: unknown, bytes: Uint8Array,
) {
  const projectId = workspaceProjectIdForToolContext(undefined, context);
  const root = context.environment?.workspaceRoot;
  if (!projectId || !root || !projects || !context.signal) throw new Error('No active workspace for export.');
  if (context.readOnly || (context.toolAccess ?? 'all') !== 'all' || !isValidWorkspaceEntryName(name)) {
    throw new Error('Use a new filename in the writable workspace root.');
  }
  resolveWritablePath(name, { root, permissionProfile: context.permissionProfile, sandboxWorkspaceWrite: context.sandboxWorkspaceWrite });
  try {
    return await projects.createEntry(projectId, { name, type: 'file', parentPath: '' },
      { content: bytes, expectedRoot: canonicalFilesystemPath(root), signal: context.signal });
  } catch (error) {
    if (!isNodeErrorCode(error, 'EEXIST')) throw error;
    throw Object.assign(new Error(`${name} already exists. Choose a new filename.`), { code: 'EEXIST' });
  }
}
