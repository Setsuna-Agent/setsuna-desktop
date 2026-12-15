import path from 'node:path';
import { abortable } from '../../loop/core/runtime-turn-errors.js';

const fileStateQueues = new Map<string, Promise<void>>();

/** Acquire related state locks in the same order for every writer. */
export function withFileStateUpdates<T>(filePaths: readonly string[], operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  return [...new Set(filePaths.map((filePath) => path.resolve(filePath)))].sort()
    .reduceRight((next, filePath) => () => withFileStateUpdate(filePath, next, signal), operation)();
}

/**
 * 串行处理单个持久化状态文件的读取、修改与写入操作。
 *
 * 此协调器有意在存储实例间共享，因为测试及未来的 runtime 组合可能会为同一路径
 * 创建多个适配器。
 */
export async function withFileStateUpdate<T>(filePath: string, operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const key = path.resolve(filePath);
  const previous = fileStateQueues.get(key) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = previous.then(() => current, () => current);
  fileStateQueues.set(key, queued);
  // Abandoning a later key releases earlier keys promptly. Keep this link
  // behind the previous owner until it finishes, even when a waiter cancels.
  void queued.then(() => {
    if (fileStateQueues.get(key) === queued) fileStateQueues.delete(key);
  });
  try {
    if (signal) await abortable(previous, signal);
    else await previous;
    signal?.throwIfAborted();
    return await operation();
  } finally {
    release();
  }
}
