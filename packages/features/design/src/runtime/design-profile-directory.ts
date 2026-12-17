import { lstat, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';

export async function designProfileDirectory(dataDir: string, leaf: 'fonts' | 'trials', create = false): Promise<string | undefined> {
  // An ancestor link must not redirect cleanup or staging into a user-owned directory.
  let directory = await realpath(dataDir);
  for (const name of ['features', 'design', leaf]) {
    directory = path.join(directory, name);
    if (create) await mkdir(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    const stats = await lstat(directory).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (!stats) return;
    if (!stats.isDirectory()) throw new Error('The design storage directory has changed.');
  }
  return directory;
}
