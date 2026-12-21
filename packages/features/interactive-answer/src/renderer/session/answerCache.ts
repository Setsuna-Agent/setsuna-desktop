import { byteLength, type SavedValues } from '../../contracts/index.js';
import type { Frame } from '../jsx/protocol.js';

type Entry = { revision?: number; source: string; state: Frame['state']; approved: SavedValues; seconds: number };
const recent = new Map<string, Entry>();

export function recall(key: string, source: string) {
  const entry = recent.get(key);
  if (entry && source.startsWith(entry.source)) return entry;
  recent.delete(key);
}

export function remember(key: string, entry?: Entry) {
  recent.delete(key);
  if (!entry) return;
  recent.set(key, entry);
  let bytes = 0;
  let count = 0;
  for (const [id, value] of [...recent].reverse()) {
    bytes += byteLength(JSON.stringify(value));
    if (bytes > 1048576 || ++count > 32) recent.delete(id);
  }
}
