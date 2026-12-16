import { realpathSync } from 'node:fs';
import path from 'node:path';
import { withFileStateUpdates } from '../store/file-state-coordinator.js';

// Callers resolve symlinks and validate permissions first. Fold only the queue
// key so aliases on macOS/Windows wait together without changing actual paths.
export function workspaceFileQueueKey(target: string): string {
  return path.resolve(target).normalize('NFC').toLowerCase();
}

/** Hold every target through validation, installation, persistence and rollback. */
export function withWorkspaceFiles<T>(
  targets: readonly string[],
  operation: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  return withFileStateUpdates(targets.map(workspaceFileQueueKey), operation, signal);
}

// realpathSync may preserve the caller's spelling on insensitive volumes.
// Use the filesystem spelling for observations, never a lowercased permission key.
export function workspaceFileKey(target: string): string {
  try {
    return realpathSync.native(target);
  } catch {
    return path.resolve(target);
  }
}

type FileWriter = { threadId?: string; hash: string | null };
const recentWriters = new Map<string, FileWriter>();

/** Attribution is advisory. Never use a cached hash to authorize a mutation. */
export function recordFileWriter(target: string, hash: string | null, threadId?: string): void {
  target = workspaceFileKey(target);
  recentWriters.delete(target);
  recentWriters.set(target, { hash, threadId });
  if (recentWriters.size > 2048) recentWriters.delete(recentWriters.keys().next().value!);
}

export function fileChangeSource(target: string, hash: string | null | undefined, threadId?: string) {
  const writer = recentWriters.get(workspaceFileKey(target));
  if (!writer || hash !== writer.hash || !writer.threadId) return 'external_or_unknown';
  return writer.threadId === threadId ? 'same_thread' : 'another_thread';
}
