import { existsSync, type Stats } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { workspaceFileKey, workspaceFileQueueKey } from '../../workspace/workspace-file-coordinator.js';
import { fileContentHash } from '../../../utils/file-change-patch.js';
import { MAX_FILE_READ_STATE_ENTRIES } from './pc-local-tool-constants.js';
import { formatPath } from './pc-local-tool-paths.js';

const RECENT_READ_LIMIT = 16;

type ReadVersion = Pick<Stats, 'mtimeMs' | 'size'> & Partial<Pick<Stats, 'ctimeMs' | 'ino'>>;
type FileReadIdentity = ReadVersion & {
  missing?: boolean;
  contentHash?: string;
  content?: string;
  samplingStepId?: string;
  notified?: boolean;
};

export function sameReadVersion(previous: ReadVersion, info: ReadVersion): boolean {
  return previous.mtimeMs === info.mtimeMs && previous.size === info.size
    && previous.ctimeMs === info.ctimeMs && previous.ino === info.ino;
}

export type FileReadCacheState = { reads: Map<string, FileReadIdentity>; samplingStepId?: string };

/** Only actual reads establish observations; writes and previews must not refresh them. */
export function rememberRead(
  state: FileReadCacheState,
  filePath: string,
  info: ReadVersion,
  completeContent?: string,
): void {
  const previous = state.reads.get(filePath);
  const sameVersion = previous && sameReadVersion(previous, info);
  const contentHash = completeContent === undefined
    ? sameVersion ? previous.contentHash : undefined
    : fileContentHash(completeContent);
  // An unchanged reread must not erase evidence already available to an earlier
  // sampling step. A new content hash belongs to the step that actually read it.
  const samplingStepId = contentHash && contentHash === previous?.contentHash
    && (previous.samplingStepId || completeContent === undefined)
    ? previous.samplingStepId
    : state.samplingStepId;
  recordRead(state, filePath, {
    mtimeMs: info.mtimeMs, size: info.size, ctimeMs: info.ctimeMs, ino: info.ino,
    content: completeContent ?? (sameVersion ? previous.content : undefined),
    contentHash, samplingStepId,
  });
}

// A missing path has no native casing. Aliases may only veto a mutation,
// never grant overwrite permission on a case-sensitive volume.
export function observationKey(state: FileReadCacheState, filePath: string, exists: boolean): string {
  if (state.reads.has(filePath)) return filePath;
  const key = workspaceFileQueueKey(filePath);
  for (const [previous, read] of state.reads) {
    if (exists && !read.missing) continue;
    if (workspaceFileQueueKey(previous) !== key) continue;
    if (exists ? workspaceFileKey(previous) === filePath : !existsSync(previous)) return previous;
  }
  return filePath;
}

export function rememberMissingRead(state: FileReadCacheState, filePath: string): void {
  const key = observationKey(state, filePath, false);
  const previous = state.reads.get(key);
  state.reads.delete(key);
  recordRead(state, filePath, {
    missing: true, size: 0, mtimeMs: 0,
    samplingStepId: previous?.missing ? previous.samplingStepId : state.samplingStepId,
  });
}

function recordRead(state: FileReadCacheState, filePath: string, entry: FileReadIdentity): void {
  state.reads.delete(filePath);
  state.reads.set(filePath, entry);
  // Keep full text only for recent small reads. Older hashes still guard writes.
  if (state.reads.size > RECENT_READ_LIMIT) {
    const entries = [...state.reads.values()];
    delete entries[entries.length - RECENT_READ_LIMIT - 1].content;
  }
  while (state.reads.size > MAX_FILE_READ_STATE_ENTRIES) {
    const oldest = state.reads.keys().next().value;
    if (oldest === undefined) break;
    state.reads.delete(oldest);
  }
}

/** Shell commands can write outside the queue. Probe only recently observed paths. */
export async function shellFileChangeHint(state: FileReadCacheState & { root: string }): Promise<string> {
  const recent = [...state.reads.entries()].slice(-RECENT_READ_LIMIT);
  const changes = await Promise.all(recent.map(async ([filePath, previous]) => {
    if (previous.notified) return null;
    const info = await lstat(filePath).catch(() => null);
    if (previous.missing ? !info : info && sameReadVersion(previous, info)) return null;
    if (state.reads.get(filePath) !== previous) return null;
    previous.notified = true;
    return formatPath(filePath, state.root);
  }));
  const paths = changes.filter(Boolean);
  return paths.length ? `\nPreviously read files changed on disk: ${JSON.stringify(paths)}. Re-read before editing.` : '';
}

export function overwriteObservationError(
  state: FileReadCacheState & { root: string }, filePath: string, currentContent: string,
): string | null {
  const observation = state.reads.get(filePath);
  const observed = observation?.contentHash;
  const label = formatPath(filePath, state.root);
  if (!observed) {
    return `覆盖现有文件 ${label} 前，必须在本轮使用 read_file 完整读取它（不指定范围）。局部或截断的读取、预览和写入不能代替完整读取；大文件请使用 edit 或 apply_patch 做定向修改。`;
  }
  if (observed !== fileContentHash(currentContent)) {
    return `${label} 在完整读取后发生了变化，不能按旧版本整文件覆盖。请重新 read_file 后再生成内容，或使用 edit/apply_patch 匹配当前原文。`;
  }
  if (state.samplingStepId && (!observation?.samplingStepId || observation.samplingStepId === state.samplingStepId)) {
    return `覆盖 ${label} 必须依据此前采样返回的完整内容；同一采样批次或批次不明的 read_file 不能授权本次 write_file。请等待读取结果，在下一次回复中生成覆盖内容。`;
  }
  return null;
}
