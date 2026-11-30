import type { DesktopWorkspaceEntriesWatchOptions } from '@setsuna-desktop/contracts';
import { EventEmitter } from 'node:events';
import { watch, type FSWatcher } from 'node:fs';
import { mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { watchWorkspaceEntries } from '../../../src/workspace/entry-watcher.js';

vi.mock('node:fs', () => ({ watch: vi.fn() }));
const watchDirectory = vi.mocked(watch as (
  root: string, options: { persistent: boolean; recursive: boolean },
  listener: (event: string, filename: string) => void,
) => FSWatcher);

async function subscribe(directories: string[], options?: DesktopWorkspaceEntriesWatchOptions) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'setsuna-watch-events-')));
  const watcher = Object.assign(new EventEmitter(), { close: vi.fn() });
  const changed = vi.fn<() => void>();
  let close: (() => void) | undefined;
  onTestFinished(async () => {
    close?.();
    vi.useRealTimers();
    watchDirectory.mockReset();
    await rm(root, { recursive: true, force: true });
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  watchDirectory.mockReturnValue(watcher as unknown as FSWatcher);
  close = await watchWorkspaceEntries(root, directories, changed, options);
  expect(watchDirectory).toHaveBeenCalledExactlyOnceWith(root, { persistent: false, recursive: true }, expect.any(Function));
  const notify = watchDirectory.mock.calls[0]![2];
  async function expectChange(event: string, filename: string) {
    const published = new Promise<void>((resolve) => { changed.mockImplementationOnce(resolve); });
    notify(event, filename);
    expect(vi.getTimerCount()).toBe(1);
    vi.runOnlyPendingTimers();
    await published;
  }
  return { root, notify, changed, expectChange, close, watcher };
}

it('reports the first edit in a listed directory even when it or its parent was just replaced', async () => {
  const { root, notify, changed, expectChange, close, watcher } = await subscribe(['src/nested']);
  notify('change', 'src/unlisted/file.ts');
  notify('change', '../outside/file.ts');
  expect(vi.getTimerCount()).toBe(0);
  expect(changed).not.toHaveBeenCalled();

  const nested = path.join(root, 'src', 'nested');
  await mkdir(nested, { recursive: true });
  // A child edit can reach the root before any notification for the new parent.
  await expectChange('change', 'src/nested/file.ts');
  await rename(path.join(root, 'src'), path.join(root, 'old-src'));
  await mkdir(nested, { recursive: true });
  await expectChange('change', 'src/nested/replacement.ts');
  await expectChange('rename', 'src');
  expect(watchDirectory).toHaveBeenCalledOnce();
  close();
  expect(watcher.close).toHaveBeenCalledOnce();
});

it('reports nested design edits and ancestor renames while filtering unrelated content', async () => {
  const { notify, changed, expectChange } = await subscribe(['.'], { recursive: true, contentExtensions: ['design.json'] });
  notify('change', 'screens/inbox/notes.txt');
  notify('rename', 'node_modules/dependency');
  notify('change', '../outside/first.design.json');
  expect(vi.getTimerCount()).toBe(0);
  expect(changed).not.toHaveBeenCalled();

  await expectChange('change', 'screens/inbox/first.design.json');
  await expectChange('rename', 'screens');
});
