import { WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES, type WorkspaceFileChange, type WorkspaceFileChangeAction } from '@setsuna-desktop/contracts';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { RuntimeUseCaseError } from '../../runtime/use-cases/errors.js';
import { applyFileChangePatch, fileContentHash } from '../../utils/file-change-patch.js';
import { withFileStateUpdates } from '../store/file-state-coordinator.js';
import { workspaceFileQueueKey } from './workspace-file-coordinator.js';
import { invalidateFileMentionIndex } from '../tool/file-mentions.js';
import { commitFileChanges, type LocalFileChange } from '../tool/pc-local/pc-local-tool-file-transaction.js';
import { realWorkspaceRoot, resolveWorkspaceDeletionPath } from '../tool/pc-local/pc-local-tool-paths.js';
import { groupFileChangePaths } from './workspace-file-change-paths.js';
import { canonicalFilesystemPath } from '../../security/workspace-path-policy.js';

type ChangeSource = { content: string; mode?: number } | null;

/** Recheck the displayed revision after acquiring the target, before staging the save. */
export async function saveEditedWorkspaceFile(
  root: string, target: string, content: string, expectedRevision: string,
): Promise<void> {
  const source = await readChangeSource(target);
  const revision = source && fileContentHash(source.content);
  if (!source || revision !== expectedRevision) {
    throw new RuntimeUseCaseError('conflict', 'The file changed on disk. Reload it before saving your edits.', {
      reason: 'workspace_file_changed', revision,
    });
  }
  await commitFileChanges([{
    action: 'write', filePath: target, existed: true, previousContent: source.content,
    previousMode: source.mode, nextContent: content,
  }], { root, permissionProfile: 'danger-full-access' });
  invalidateFileMentionIndex(target);
}

/** Validate the whole card before committing once, including repeated edits to the same file. */
export async function applyWorkspaceFileChanges(
  workspaceRoot: string,
  changes: WorkspaceFileChange[],
  action: WorkspaceFileChangeAction,
  persist?: () => Promise<void>,
): Promise<void> {
  const root = realWorkspaceRoot(workspaceRoot);
  const paths = changes.map((change) => resolveRecordedChangePath(root, change));
  // The workspace tree also takes the root lock. Keep parents from moving
  // while undo retains backups for its pending event-store write.
  await withFileStateUpdates([root, ...paths.map(workspaceFileQueueKey)], async () => {
    if (changes.some((change, index) => resolveRecordedChangePath(root, change) !== paths[index])) {
      throw new RuntimeUseCaseError('conflict', 'A file location changed. No files were changed.');
    }
    const groupedPaths = await groupFileChangePaths(paths);
    const files = new Map<string, { original: ChangeSource; restored: ChangeSource }>();
    // Undo walks back through the operations; reapply restores their original order.
    const entries = changes.map((change, index) => ({ change, filePath: groupedPaths.get(paths[index])! }));
    for (const { change, filePath } of action === 'undo' ? entries.reverse() : entries) {
      let file = files.get(filePath);
      if (!file) {
        const original = await readChangeSource(filePath);
        file = { original, restored: original };
        files.set(filePath, file);
      }
      try {
        const expectedMode = action === 'undo' ? change.patch.afterMode : change.patch.beforeMode;
        const restoredMode = action === 'undo' ? change.patch.beforeMode : change.patch.afterMode;
        if (expectedMode !== undefined && file.restored?.mode !== undefined && file.restored.mode !== expectedMode) {
          throw new Error('File permissions changed after this operation.');
        }
        const content = applyFileChangePatch(file.restored?.content ?? null, change.patch, action);
        file.restored = content === null ? null : { content, mode: restoredMode ?? file.restored?.mode };
      } catch {
        throw new RuntimeUseCaseError('conflict', `Cannot ${action === 'undo' ? 'undo' : 'reapply'} ${change.path}: the file changed or its change record is incomplete. No files were changed.`);
      }
    }
    const mutations: LocalFileChange[] = [];
    for (const [filePath, file] of files) {
      if (file.original?.content === file.restored?.content && file.original?.mode === file.restored?.mode) continue;
      mutations.push({
        action: file.restored === null ? 'delete' : 'write',
        filePath,
        existed: file.original !== null,
        previousContent: file.original?.content ?? '',
        nextContent: file.restored?.content ?? '',
        previousMode: file.original?.mode,
        nextMode: file.restored?.mode,
      });
    }
    // The existing transaction rechecks file contents and identities after staging,
    // then rolls back the entire set if a write fails or another process races it.
    // Explicit restoration uses server-recorded targets, including configuration
    // files written with full access. Hash, type and canonical-path checks above,
    // plus transaction identity checks, still protect unrelated files and edits.
    await commitFileChanges(mutations, { root, permissionProfile: 'danger-full-access' }, persist);
    for (const filePath of paths) invalidateFileMentionIndex(filePath);
  });
}

function resolveRecordedChangePath(root: string, change: WorkspaceFileChange): string {
  if (!change.absolutePath) return resolveChangePath(root, change.path);
  const target = change.absolutePath;
  if (target.includes('\0') || !path.isAbsolute(target) || canonicalFilesystemPath(target) !== target) {
    throw new RuntimeUseCaseError('invalid_request', 'The original file location changed. No files were changed.');
  }
  return target;
}

function resolveChangePath(root: string, value: string): string {
  if (!value || value.includes('\0') || path.posix.isAbsolute(value) || path.win32.isAbsolute(value)) {
    throw new RuntimeUseCaseError('invalid_input', 'File change paths must be relative to the workspace.');
  }
  const target = resolveWorkspaceDeletionPath(value.replace(/\\/gu, '/'), root);
  const relative = path.relative(root, target);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new RuntimeUseCaseError('invalid_input', 'File change path escapes the workspace.');
  }
  return target;
}

async function readChangeSource(filePath: string): Promise<ChangeSource> {
  const info = await lstat(filePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return null;
  if (!info.isFile() || info.size > WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES) {
    throw new RuntimeUseCaseError('invalid_request', 'Only regular text files within the editor size limit can be restored.');
  }
  const bytes = await readFile(filePath);
  const content = bytes.toString('utf8');
  if (!Buffer.from(content, 'utf8').equals(bytes)) {
    throw new RuntimeUseCaseError('invalid_request', 'Only UTF-8 text file changes can be restored.');
  }
  return { content, mode: info.mode & 0o777 };
}
