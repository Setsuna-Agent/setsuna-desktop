import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  TOOL_OUTPUT_LOCAL_HARD_CAP_BYTES,
  TOOL_OUTPUT_THREAD_QUOTA_BYTES,
  utf8CharEnd,
  utf8CharStart,
} from '../../loop/tools/tool-output-budget.js';
import {
  type RetainStoredToolResultsInput,
  type RetainStoredToolResultsResult,
  type StoredToolResultInput,
  type StoredToolResultPage,
  type StoredToolResultRecord,
  type ToolResultStore,
} from '../../ports/tool-result-store.js';
import { assertSafeRuntimeId } from '../../security/runtime-id.js';
import { readJsonFile, writeJsonFile } from './json-file.js';

type IndexedToolResult = StoredToolResultRecord & { pendingFor?: string };
type ToolResultIndex = {
  version: 1;
  results: IndexedToolResult[];
};

const EMPTY_INDEX: ToolResultIndex = { version: 1, results: [] };

/**
 * 超限工具结果的本地存储,目录位于 runtime/tool-results/。
 *
 * - 单结果 16 MiB 硬上限:落盘前裁剪并在记录上标记 locallyTruncated。
 * - 单 thread 128 MiB 配额:按最旧优先淘汰,防止结果长期堆积。
 * - 读取按 thread 授权,只有记录 threadIds 包含请求线程才能读到。
 */
export class FileToolResultStore implements ToolResultStore {
  private readonly root: string;
  private readonly filesRoot: string;
  private readonly indexPath: string;
  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(
    dataDir: string,
    private readonly hardCapBytes = TOOL_OUTPUT_LOCAL_HARD_CAP_BYTES,
    private readonly threadQuotaBytes = TOOL_OUTPUT_THREAD_QUOTA_BYTES,
  ) {
    this.root = path.join(dataDir, 'tool-results');
    this.filesRoot = path.join(this.root, 'files');
    this.indexPath = path.join(this.root, 'index.json');
  }

  save(input: StoredToolResultInput): Promise<{ locallyTruncated: boolean }> {
    return this.enqueueMutation(async () => {
      const { record } = await this.writeResult(input, 'published');
      return { locallyTruncated: record.locallyTruncated };
    });
  }

  /** Keep quota victims recoverable until the event batch that references the new result is durable. */
  withPendingResult(publish: (store: Pick<ToolResultStore, 'save'>) => Promise<void>, isPublished: () => Promise<boolean>): Promise<void> {
    return this.enqueueMutation(async () => {
      let pending: Awaited<ReturnType<FileToolResultStore['writeResult']>> | undefined;
      try {
        await publish({ save: async (input) => {
          if (pending) throw new Error('Only one tool result can be published at a time.');
          pending = await this.writeResult(input, 'pending');
          return { locallyTruncated: pending.record.locallyTruncated };
        } });
      } catch (error) {
        // Notifications can fail after SQLite commits. An unreadable commit outcome stays pending for recovery.
        if (!await isPublished()) {
          if (pending) {
            await this.writeIndex(pending.index);
            await rm(this.filePath(pending.record.resultId), { force: true });
          }
          throw error;
        }
      }
      // Publication is durable. Keep the reply dispatchable even if its quota cleanup needs recovery.
      if (pending) await this.commitResult(pending.index, pending.record).catch((error: unknown) => {
        console.warn('[desktop-runtime] Deferred published tool result quota cleanup until recovery.', error);
      });
    });
  }

  private async writeResult(input: StoredToolResultInput, publication: 'published' | 'pending') {
    const safeThreadId = assertSafeRuntimeId(input.threadId, 'Thread id');
    const resultId = assertSafeRuntimeId(input.resultId, 'Tool result id');
    const fullBuffer = Buffer.from(input.fullText, 'utf8');
    const locallyTruncated = input.locallyTruncated || fullBuffer.byteLength > this.hardCapBytes;
    const storedBuffer = locallyTruncated
      ? fullBuffer.subarray(0, utf8CharEnd(fullBuffer, this.hardCapBytes))
      : fullBuffer;
    const index = await this.readIndex();
    const record: StoredToolResultRecord = {
      resultId,
      threadIds: [safeThreadId],
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      originalEstimatedTokens: input.originalEstimatedTokens,
      visibleTokenLimit: input.visibleTokenLimit,
      locallyTruncated,
      sizeBytes: storedBuffer.byteLength,
      createdAt: new Date().toISOString(),
    };
    await mkdir(this.filesRoot, { recursive: true });
    await writeFile(this.filePath(resultId), storedBuffer, { flag: 'wx', mode: 0o600 });
    try {
      if (publication === 'pending') {
        await this.writeIndex({ version: 1, results: [...index.results, { ...record, pendingFor: safeThreadId }] });
      } else {
        await this.commitResult(index, record);
      }
    } catch (error) {
      await rm(this.filePath(resultId), { force: true }).catch(() => undefined);
      throw error;
    }
    return { index, record };
  }

  private async commitResult(index: ToolResultIndex, record: StoredToolResultRecord): Promise<void> {
    const { results, orphaned } = enforceThreadQuota([...index.results, record], record.threadIds[0]!, this.threadQuotaBytes);
    await this.writeIndex({ version: 1, results });
    await Promise.all(orphaned.map((id) => rm(this.filePath(id), { force: true }).catch(() => undefined)));
  }

  async read(threadId: string, resultId: string, offset: number, limit: number): Promise<StoredToolResultPage | null> {
    await this.mutationQueue;
    const safeThreadId = assertSafeRuntimeId(threadId, 'Thread id');
    const safeResultId = assertSafeRuntimeId(resultId, 'Tool result id');
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1) return null;
    const index = await this.readIndex();
    const record = index.results.find((item) => item.resultId === safeResultId);
    if (!record || !record.threadIds.includes(safeThreadId)) return null;

    const buffer = await readFile(this.filePath(safeResultId)).catch(() => null);
    if (!buffer) return null;
    if (offset >= buffer.length) return { content: '', nextOffset: null, totalBytes: buffer.length };

    const start = utf8CharStart(buffer, offset);
    let end = utf8CharEnd(buffer, Math.min(buffer.length, start + limit));
    if (end <= start && start < buffer.length) {
      // A caller may request fewer bytes than the next UTF-8 code point. Allow
      // that one code point through so returned nextOffset always makes progress
      // and page-by-page recovery never drops data or loops forever.
      end = nextUtf8CharacterEnd(buffer, start);
    }
    const content = buffer.subarray(start, end).toString('utf8');
    return {
      content,
      nextOffset: end < buffer.length ? end : null,
      totalBytes: buffer.length,
    };
  }

  retainForThread(input: RetainStoredToolResultsInput): Promise<RetainStoredToolResultsResult> {
    return this.enqueueMutation(async () => {
      const sourceThreadId = assertSafeRuntimeId(input.sourceThreadId, 'Source thread id');
      const destinationThreadId = assertSafeRuntimeId(input.destinationThreadId, 'Destination thread id');
      const ids = [...new Set(input.resultIds.map((id) => assertSafeRuntimeId(id, 'Tool result id')))];
      if (!ids.length) return { retainedResultIds: [], unavailableResultIds: [] };
      const index = await this.readIndex();
      const recordsById = new Map(index.results.map((record) => [record.resultId, record]));
      const unavailableResultIds: string[] = [];
      const records = ids.flatMap((id) => {
        const record = recordsById.get(id);
        if (!record?.threadIds.includes(sourceThreadId)) {
          unavailableResultIds.push(id);
          return [];
        }
        return [record];
      });
      let changed = false;
      for (const record of records) {
        if (!record.threadIds.includes(destinationThreadId)) {
          record.threadIds.push(destinationThreadId);
          changed = true;
        }
      }
      if (changed) await this.writeIndex(index);
      return {
        retainedResultIds: records.map((record) => record.resultId),
        unavailableResultIds,
      };
    });
  }

  releaseThread(threadId: string): Promise<void> {
    return this.enqueueMutation(async () => {
      const safeThreadId = assertSafeRuntimeId(threadId, 'Thread id');
      const index = await this.readIndex();
      const removedIds: string[] = [];
      const results = index.results.flatMap((record) => {
        if (!record.threadIds.includes(safeThreadId)) return [record];
        const threadIds = record.threadIds.filter((id) => id !== safeThreadId);
        if (threadIds.length) return [{ ...record, threadIds }];
        removedIds.push(record.resultId);
        return [];
      });
      await this.writeIndex({ version: 1, results });
      await Promise.all(removedIds.map((id) => rm(this.filePath(id), { force: true }).catch(() => undefined)));
    });
  }

  async recover(validThreadIds: string[], referencedResults: (threadId: string) => Promise<ReadonlySet<string>>): Promise<void> {
    const validThreads = new Set(validThreadIds.map((id) => assertSafeRuntimeId(id, 'Thread id')));
    await this.enqueueMutation(async () => {
      await mkdir(this.filesRoot, { recursive: true });
      const index = await this.readIndex();
      const references = new Map<string, ReadonlySet<string>>();
      const committedThreads = new Set<string>();
      let results: IndexedToolResult[] = [];
      for (const { pendingFor, ...record } of index.results) {
        let threadIds = record.threadIds.filter((id) => validThreads.has(id));
        if (pendingFor && threadIds.includes(pendingFor)) {
          // Only interrupted publications need a transcript lookup. An uncommitted answer cannot evict prior output.
          let ids = references.get(pendingFor);
          if (!ids) {
            ids = await referencedResults(pendingFor);
            references.set(pendingFor, ids);
          }
          if (ids.has(record.resultId)) committedThreads.add(pendingFor);
          else threadIds = threadIds.filter((id) => id !== pendingFor);
        }
        if (threadIds.length) results.push({ ...record, threadIds });
      }
      for (const threadId of committedThreads) results = enforceThreadQuota(results, threadId, this.threadQuotaBytes).results;
      await this.writeIndex({ version: 1, results });

      const retainedIds = new Set(results.map((record) => record.resultId));
      const files = await readdir(this.filesRoot, { withFileTypes: true });
      const orphanFiles = files
        .filter((entry) => entry.isFile() && !retainedIds.has(entry.name))
        .map((entry) => entry.name)
        // readdir 名称进入删除前仍需显式范围校验。
        .filter((name) => {
          const candidate = path.resolve(this.filesRoot, name);
          return path.dirname(candidate) === path.resolve(this.filesRoot);
        });
      await Promise.all(orphanFiles.map((name) => rm(path.join(this.filesRoot, name), { force: true }).catch(() => undefined)));
    });
  }

  private enqueueMutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutationQueue.then(operation, operation);
    this.mutationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  private readIndex(): Promise<ToolResultIndex> {
    return readJsonFile(this.indexPath, EMPTY_INDEX).then(normalizeIndex);
  }

  private writeIndex(index: ToolResultIndex): Promise<void> {
    return writeJsonFile(this.indexPath, index, { mode: 0o600 });
  }

  private filePath(resultId: string): string {
    return path.join(this.filesRoot, assertSafeRuntimeId(resultId, 'Tool result id'));
  }
}

function enforceThreadQuota(results: IndexedToolResult[], threadId: string, quota: number) {
  const owned = results.filter((item) => item.threadIds.includes(threadId) && item.pendingFor !== threadId);
  let excess = owned.reduce((sum, item) => sum + item.sizeBytes, 0) - quota;
  const orphaned: string[] = [];
  if (excess <= 0) return { results, orphaned };
  // Always retain the latest admission. Shared results only lose this thread's ownership.
  const candidates = owned.slice(0, -1).sort((a, b) => createdAtMs(a) - createdAtMs(b) || a.resultId.localeCompare(b.resultId));
  const evicted = new Set<string>();
  for (const record of candidates) {
    if (excess <= 0) break;
    evicted.add(record.resultId);
    excess -= record.sizeBytes;
  }
  return {
    results: results.flatMap((record) => {
      if (!evicted.has(record.resultId)) return [record];
      const threadIds = record.threadIds.filter((id) => id !== threadId);
      if (threadIds.length) return [{ ...record, threadIds }];
      orphaned.push(record.resultId);
      return [];
    }),
    orphaned,
  };
}

function createdAtMs(record: StoredToolResultRecord): number {
  const parsed = Date.parse(record.createdAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeIndex(value: ToolResultIndex): ToolResultIndex {
  if (!value || value.version !== 1 || !Array.isArray(value.results)) return EMPTY_INDEX;
  const results = value.results.flatMap<IndexedToolResult>((record) => {
    if (!record || typeof record !== 'object') return [];
    try {
      const resultId = assertSafeRuntimeId(String(record.resultId ?? ''), 'Tool result id');
      if (typeof record.toolName !== 'string' || typeof record.createdAt !== 'string') return [];
      const threadIds = Array.isArray(record.threadIds)
        ? [...new Set(record.threadIds.flatMap((threadId) => {
            try {
              return [assertSafeRuntimeId(String(threadId), 'Thread id')];
            } catch {
              return [];
            }
          }))]
        : [];
      if (!threadIds.length) return [];
      return [{
        resultId,
        threadIds,
        ...(record.pendingFor && threadIds.includes(record.pendingFor) ? { pendingFor: record.pendingFor } : {}),
        toolCallId: typeof record.toolCallId === 'string' ? record.toolCallId : '',
        toolName: record.toolName,
        originalEstimatedTokens: finiteNonNegative(record.originalEstimatedTokens),
        visibleTokenLimit: finiteNonNegative(record.visibleTokenLimit),
        locallyTruncated: record.locallyTruncated === true,
        sizeBytes: finiteNonNegative(record.sizeBytes),
        createdAt: record.createdAt,
      } satisfies IndexedToolResult];
    } catch {
      return [];
    }
  });
  return { version: 1, results };
}

function finiteNonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function nextUtf8CharacterEnd(buffer: Buffer, start: number): number {
  const firstByte = buffer[start] ?? 0;
  const width = firstByte < 0x80
    ? 1
    : firstByte < 0xe0
      ? 2
      : firstByte < 0xf0
        ? 3
        : 4;
  return Math.min(buffer.length, start + width);
}
