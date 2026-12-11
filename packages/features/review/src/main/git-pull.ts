import { stat } from 'node:fs/promises';
import path from 'node:path';
import { runGit } from './git-command.js';
import { gitErrorMessage, listGitStashes, savedGitChangesMessage, stashGitChanges, type SavedGitChanges } from './git-stash.js';

/** Explicit rebase actions preserve both sides of a partially staged file. */
export async function pullGitChanges(gitRoot: string, rebase: boolean): Promise<void> {
  if (!rebase) {
    // Ordinary pulls retain the repository's configured merge/rebase behavior.
    await runGit(['pull', '--no-edit'], gitRoot);
    await assertNoPullConflicts(gitRoot);
    return;
  }

  const saved = await stashGitChanges(gitRoot, 'Setsuna before rebase');
  try {
    await runGit(['pull', '--no-edit', '--rebase', '--no-autostash'], gitRoot);
  } catch (error) {
    if (saved) {
      if (await rebaseInProgress(gitRoot)) {
        // Applying dirty work into a paused rebase would contaminate conflict resolution.
        throw new Error(`${gitErrorMessage(error)}\n变基尚未完成。${savedGitChangesMessage(saved)}`, { cause: error });
      }
      try {
        await restoreChanges(gitRoot, saved);
      } catch (restoreError) {
        throw new Error(`${gitErrorMessage(error)}\n${gitErrorMessage(restoreError)}`, { cause: restoreError });
      }
    }
    throw error;
  }
  if (saved) await restoreChanges(gitRoot, saved);
  await assertNoPullConflicts(gitRoot);
}

async function restoreChanges(gitRoot: string, saved: SavedGitChanges): Promise<void> {
  try {
    // --index restores the selected commit scope as well as the working tree.
    await runGit(['stash', 'apply', '--index', saved.oid], gitRoot);
  } catch (error) {
    const conflicts = await unmergedFiles(gitRoot);
    const message = conflicts ? '恢复本地改动时发生冲突，请先解决冲突。' : '无法恢复本地暂存与未暂存改动。';
    throw new Error(`${message}${savedGitChangesMessage(saved)}\n${gitErrorMessage(error)}`, { cause: error });
  }
  // Resolve the owned entry again: a Git hook or another operation may have added a stash.
  const entry = (await listGitStashes(gitRoot)).find(({ oid }) => oid === saved.oid);
  if (entry) await runGit(['stash', 'drop', entry.ref], gitRoot);
}

async function rebaseInProgress(gitRoot: string): Promise<boolean> {
  const states = await Promise.all(['rebase-merge', 'rebase-apply'].map(async (name) => {
    const directory = await runGit(['rev-parse', '--git-path', name], gitRoot);
    return stat(path.resolve(gitRoot, directory)).then(() => true).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
  }));
  return states.some(Boolean);
}

async function assertNoPullConflicts(gitRoot: string): Promise<void> {
  // Configured autostash can leave conflicts even when an ordinary pull exits successfully.
  if (await unmergedFiles(gitRoot)) throw new Error('拉取已完成，但恢复本地改动时发生冲突，请先解决冲突。');
}

function unmergedFiles(gitRoot: string): Promise<string> {
  return runGit(['diff', '--name-only', '--diff-filter=U', '--'], gitRoot);
}
