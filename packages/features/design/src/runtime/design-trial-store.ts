import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES } from '@setsuna-desktop/contracts';
import { designTaskRecord, isBatchableDesignAction, readTrialReplay, type DesignTaskStart } from '../contracts/design-task.js';
import { designFileKey } from '../contracts/operations.js';
import { designProfileDirectory } from './design-profile-directory.js';
import type { DesignTrial } from './design-trial.js';

const lifetime = 24 * 60 * 60 * 1000;
type Scope = { selection: string[]; targets: string[] };

function ownerKey({ threadId, documentId, ref, pageId }: DesignTaskStart) {
  const owner = [threadId, documentId, designFileKey(ref)];
  if (pageId) owner.push(pageId);
  return createHash('sha256').update(JSON.stringify(owner)).digest('hex');
}

function scopeKey({ selection, targets }: Scope) {
  // Siblings created by earlier saves are transient permissions, not an input the user
  // can reproduce. Restore checks the edits against today's live roots from scratch.
  return JSON.stringify(selection.length ? [...targets].sort() : null);
}

// Only the last validated plan belongs here. Never store an editor snapshot, rendered
// images or a second design file. Recovery is opt-in and repeats the usual edit checks.
export class DesignTrialStore {
  private nextSweep = 0;

  constructor(private readonly dataDir: string) {}

  async read(start: DesignTaskStart, scope: Scope, revision: unknown): Promise<DesignTrial | undefined> {
    try {
      const directory = await designProfileDirectory(this.dataDir, 'trials');
      if (!directory) return;
      const owner = ownerKey(start);
      const file = path.join(directory, owner + '.json');
      const stat = await lstat(file);
      if (!stat.isFile() || stat.size > WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES || stat.mtimeMs < Date.now() - lifetime) return;
      const saved = designTaskRecord(JSON.parse(await readFile(file, 'utf8')));
      if (saved.owner !== owner || saved.scope !== scopeKey(scope) || saved.revision !== revision
        || typeof saved.id !== 'string' || !Array.isArray(saved.scopes)) return;
      const plan = readTrialReplay(saved);
      if (saved.scopes.length !== plan.operationSizes.length) return;
      const scopes = saved.scopes.map((item): DesignTrial['scopes'][number] => {
        const { action, rootEdit } = designTaskRecord(item);
        if (!isBatchableDesignAction(action) || (rootEdit !== undefined && rootEdit !== 'insert' && rootEdit !== 'reparent')) {
          throw new Error('Invalid checkpoint scope.');
        }
        return { action, rootEdit };
      });
      return { ...plan, id: saved.id, scopes };
    } catch {
      // Missing, unsupported or damaged checkpoints must not block opening or editing the saved draft.
      return;
    }
  }

  async replace(start: DesignTaskStart, scope: Scope, trial?: DesignTrial): Promise<boolean> {
    try {
      const directory = await designProfileDirectory(this.dataDir, 'trials', !!trial);
      if (!directory) return !trial;
      const owner = ownerKey(start);
      const file = path.join(directory, owner + '.json');
      if (!trial) {
        await rm(file, { force: true });
        return true;
      }
      const content = JSON.stringify({ owner, scope: scopeKey(scope), ...trial });
      if (Buffer.byteLength(content) > WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES) return false;
      const temp = path.join(directory, randomUUID() + '.tmp');
      try {
        await writeFile(temp, content, { flag: 'wx', mode: 0o600 });
        await rename(temp, file);
      } finally {
        await rm(temp, { force: true });
      }
      // Expire abandoned work lazily, off the application startup path.
      if (Date.now() >= this.nextSweep) {
        this.nextSweep = Date.now() + lifetime;
        await this.sweep(directory).catch(() => undefined);
      }
      return true;
    } catch {
      // A full or read-only disk must not invalidate the live trial or turn a saved edit into a failure.
      return false;
    }
  }

  private async sweep(directory: string) {
    for (const name of await readdir(directory)) {
      if (!/^(?:[0-9a-f]{64}\.json|[0-9a-f-]{36}\.tmp)$/u.test(name)) continue;
      const file = path.join(directory, name);
      const stat = await lstat(file).catch(() => undefined);
      if (stat?.isFile() && stat.mtimeMs < Date.now() - lifetime) await rm(file, { force: true });
    }
  }
}
