import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function runGit(args: string[], cwd: string): Promise<string> {
  return (await runGitRaw(args, cwd)).trim();
}

/** NUL-delimited filenames must retain leading/trailing whitespace. */
export async function runGitRaw(args: string[], cwd: string, options: { indexFile?: string; input?: string } = {}): Promise<string> {
  const command = execFileAsync('git', ['-c', 'core.quotepath=false', ...args], {
    ...gitOptions(cwd, options.indexFile),
    maxBuffer: 12 * 1024 * 1024,
  });
  const stdin = command.child.stdin;
  const writing = stdin && options.input !== undefined ? finished(stdin) : undefined;
  if (writing) stdin?.end(options.input);
  const [{ stdout }] = await Promise.all([command, writing]);
  return stdout;
}

/** A repository-wide index listing can exceed the buffer limit even when it contains no matching paths. */
export async function readGitEntries(args: string[], cwd: string, onEntry: (entry: string) => void, indexFile?: string): Promise<void> {
  const child = spawn('git', args, { ...gitOptions(cwd, indexFile), stdio: ['ignore', 'pipe', 'pipe'] });
  let pending = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    const entries = (pending + chunk).split('\0');
    pending = entries.pop()!;
    for (const entry of entries) onEntry(entry);
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4096); });
  const [code] = await once(child, 'close');
  if (code !== 0) throw new Error(stderr.trim() || `Git exited with code ${code}`);
}

function gitOptions(cwd: string, indexFile?: string) {
  return { cwd, windowsHide: true, ...(indexFile ? { env: { ...process.env, GIT_INDEX_FILE: indexFile } } : {}) };
}

export async function resolveGitCommit(gitRoot: string, ref: string): Promise<string> {
  if (!ref || ref.startsWith('-') || /[\0\r\n]/u.test(ref)) throw new Error('Invalid Git revision.');
  return runGit(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], gitRoot);
}
