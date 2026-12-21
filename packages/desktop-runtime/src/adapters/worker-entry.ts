import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Resolve sibling workers in the Electron bundle, tsc output or source tree. */
export function workerEntry(base: string, bundle: string, source: string): { path: string; execArgv: string[] } {
  for (const name of [bundle, source + '.js']) {
    const path = fileURLToPath(new URL(name, base));
    if (existsSync(path)) return { path, execArgv: [] };
  }
  return { path: fileURLToPath(new URL(source + '.ts', base)),
    execArgv: ['--import', pathToFileURL(createRequire(base).resolve('tsx/esm')).href] };
}
