import type { DesktopOpenPathResult } from '@setsuna-desktop/contracts';
import type { Clipboard } from 'electron';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { resolveWorkspaceFile } from './file-opening.js';

export type ResolveWorkspaceRoot = (projectId: string, rootId?: string) => Promise<string>;

export async function copyWorkspaceFile(
  input: unknown,
  resolveRoot: ResolveWorkspaceRoot,
  writeFile: (path: string) => Promise<void>,
): Promise<DesktopOpenPathResult> {
  const file = input as Record<string, unknown> | null;
  if (!file || typeof file.projectId !== 'string' || !file.projectId || typeof file.path !== 'string'
    || (file.rootId !== undefined && (typeof file.rootId !== 'string' || !file.rootId))) {
    return { ok: false, error: 'Invalid workspace file.' };
  }
  try {
    // Resolve the binding in the runtime. The renderer cannot designate an arbitrary directory as a root.
    const root = await resolveRoot(file.projectId, file.rootId);
    const resolved = await resolveWorkspaceFile(root, file.path);
    if (!resolved.ok) return resolved;
    await writeFile(resolved.targetPath);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Failed to copy workspace file.' };
  }
}

export async function writeFileToClipboard(filePath: string, clipboard: Pick<Clipboard, 'writeBuffer'>): Promise<void> {
  if (process.platform === 'darwin') {
    clipboard.writeBuffer('public.file-url', Buffer.from(pathToFileURL(filePath).href));
    return;
  }
  if (process.platform === 'win32') {
    // Windows PowerShell writes a native file drop list. Keep the path out of the command and wildcard expansion.
    const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    await promisify(execFile)(powershell, [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command',
      'Set-Clipboard -LiteralPath $env:SETSUNA_CLIPBOARD_FILE -ErrorAction Stop',
    ], { env: { ...process.env, SETSUNA_CLIPBOARD_FILE: filePath }, windowsHide: true, timeout: 5_000 });
    return;
  }
  throw new Error('Copying files is unavailable on this platform.');
}
