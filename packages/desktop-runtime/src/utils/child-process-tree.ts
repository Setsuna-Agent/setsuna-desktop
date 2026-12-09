import { spawn, type ChildProcess } from 'node:child_process';

export function killChildProcess(child: ChildProcess, childSignal: NodeJS.Signals): void {
  if (process.platform === 'win32' && child.pid) {
    try {
      const args = windowsProcessTreeKillArgs(child.pid, childSignal);
      const killer = spawn('taskkill', args, {
        shell: false,
        stdio: 'ignore',
        windowsHide: true,
      });
      const killShell = () => {
        try {
          child.kill(childSignal);
        } catch {
          // 进程可能已经退出。
        }
      };
      killer.on('error', killShell);
      killer.on('exit', (code) => { if (code !== 0) killShell(); });
      return;
    } catch {
      // 回退到直接终止包装进程。
    }
  }
  try {
    if (process.platform !== 'win32' && child.pid) {
      process.kill(-child.pid, childSignal);
      return;
    }
  } catch {
    // 回退到下方逻辑，终止直接子进程。
  }
  try {
    child.kill(childSignal);
  } catch {
    // 进程可能已经退出。
  }
}

export function windowsProcessTreeKillArgs(
  pid: number,
  _childSignal: NodeJS.Signals,
): string[] {
  // Windows has no graceful POSIX signal for a whole process tree. Without
  // /f, cmd.exe can exit first and leave its long-running children orphaned.
  return ['/pid', String(pid), '/t', '/f'];
}
