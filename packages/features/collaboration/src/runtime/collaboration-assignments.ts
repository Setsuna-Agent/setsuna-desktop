import { lstat, opendir } from 'node:fs/promises';
import path from 'node:path';
import { isTerminalCollaborationTaskStatus, type CollaborationState, type CollaborationTask } from '../contracts/index.js';

// Probe filesystem identity, never a model-supplied path. Listing tasks cannot write a probe file.
async function ignoresCase(root: string): Promise<boolean> {
  try {
    // Use an entry on the workspace volume when possible. For an empty workspace use its own name.
    let sample = root;
    let inspected = 0;
    for await (const entry of await opendir(root)) {
      if (/[a-z]/iu.test(entry.name)) {
        sample = path.join(root, entry.name);
        break;
      }
      if (++inspected >= 32) break;
    }
    // Flip the last available letter, skipping the drive or UNC prefix for a non-Latin root.
    const prefix = path.parse(sample).root;
    const alias = prefix + sample.slice(prefix.length).replace(/[a-z](?=[^a-z]*$)/iu,
      letter => letter === letter.toUpperCase() ? letter.toLowerCase() : letter.toUpperCase());
    if (alias === sample) return false;
    const [actual, alternate] = await Promise.all([sample, alias].map(file => lstat(file, { bigint: true })));
    return actual.dev === alternate.dev && actual.ino === alternate.ino;
  } catch { return false; }
}

/** Compare normalized workspace-relative assignments. Keep the original spelling in receipts. */
export async function assignmentOverlaps(state: CollaborationState, root?: string) {
  const active = state.tasks.filter(task => task.assignedFiles?.length && !isTerminalCollaborationTaskStatus(task.status));
  const fold = active.length > 0 && root && await ignoresCase(root);
  const key = (file: string) => fold ? file.normalize('NFC').toLowerCase() : file;
  return (task: CollaborationTask) => active.flatMap(other => {
    if (other.id === task.id) return [];
    const paths = other.assignedFiles!.map(key);
    const files = (task.assignedFiles ?? []).filter(file => {
      const name = key(file);
      return paths.some(other => name === other || name.startsWith(other + '/') || other.startsWith(name + '/'));
    });
    return files.length ? [{ childThreadId: other.childThreadId, files }] : [];
  });
}
