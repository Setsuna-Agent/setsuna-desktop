import { randomUUID } from 'node:crypto';
import { runGit } from './git-command.js';

export type SavedGitChanges = { oid: string; ref: string; subject: string };

export async function stashGitChanges(gitRoot: string, description: string, includeUntracked = false): Promise<SavedGitChanges | undefined> {
  const message = `${description} ${randomUUID()}`;
  const findSaved = async () => (await listGitStashes(gitRoot)).find((entry) => entry.subject.endsWith(message));
  try {
    await runGit(['stash', 'push', ...(includeUntracked ? ['--include-untracked'] : []), '--message', message], gitRoot);
  } catch (error) {
    // Git can write a stash before reporting a failure to clear the working tree.
    const saved = await findSaved().catch(() => undefined);
    if (saved) throw new Error(`${gitErrorMessage(error)}\n${savedGitChangesMessage(saved)}`, { cause: error });
    throw error;
  }
  // A clean worktree creates no entry. Identify this operation's stash even if another process adds one.
  return findSaved();
}

export async function listGitStashes(gitRoot: string): Promise<SavedGitChanges[]> {
  const output = await runGit(['stash', 'list', '--format=%H%x00%gd%x00%gs'], gitRoot);
  return output.split('\n').filter(Boolean).map((line) => {
    const [oid, ref, subject] = line.split('\0');
    return { oid, ref, subject };
  });
}

export function savedGitChangesMessage(saved: SavedGitChanges): string {
  return `原始暂存与未暂存改动已保留在 stash ${saved.oid}，可在处理完当前 Git 状态后使用 git stash apply --index ${saved.oid} 恢复。`;
}

export function gitErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
