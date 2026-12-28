import { app, systemPreferences, type BrowserWindow, type RenderProcessGoneDetails, type WebContents } from 'electron';
import { diagnosticErrorFields } from '@setsuna-desktop/contracts';
import { release } from 'node:os';
import { DesktopDiagnosticLog } from '@setsuna-desktop/feature-diagnostics/main';

/** Sample only on failure. The renderer may already be unable to answer IPC. */
function rendererFailureContext(contents?: WebContents) {
  const fields: Record<string, number | boolean> = {};
  try {
    fields.prefersReducedMotion = systemPreferences.getAnimationSettings().prefersReducedMotion;
    if (contents) {
      const pid = contents.getOSProcessId();
      const memory = app.getAppMetrics().find((metric) => metric.pid === pid)?.memory;
      if (memory) {
        fields.workingSetKiB = memory.workingSetSize;
        fields.peakWorkingSetKiB = memory.peakWorkingSetSize;
        if (memory.privateBytes !== undefined) fields.privateKiB = memory.privateBytes;
      }
    }
  } catch {
    // The window can close or lose its process before the sample is available.
  }
  return fields;
}

/** Bind before any window loads, including the gap before desktop services are ready. */
export function registerDesktopDiagnostics(directory: string): DesktopDiagnosticLog {
  const log = new DesktopDiagnosticLog(directory, {
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    chromeVersion: process.versions.chrome,
    v8Version: process.versions.v8,
    platform: process.platform,
    arch: process.arch,
    osVersion: release(),
  });
  const gone = (_event: unknown, contents: WebContents, details: RenderProcessGoneDetails) => {
    log.record('renderer-process-gone', {
      senderId: contents.id,
      reason: details.reason,
      exitCode: details.exitCode,
      ...rendererFailureContext(),
    });
  };
  const observeWindow = (_event: unknown, window: BrowserWindow) => {
    const senderId = window.webContents.id;
    window.webContents.on('preload-error', (_event, _path, error) => {
      log.record('preload-error', { senderId, ...diagnosticErrorFields(error) });
    });
    const unresponsive = () => log.record('window-unresponsive', {
      senderId, ...rendererFailureContext(window.webContents),
    });
    window.on('unresponsive', unresponsive);
    window.once('closed', () => window.removeListener('unresponsive', unresponsive));
  };
  const uncaught = (error: Error) => log.record('main-uncaught-exception', diagnosticErrorFields(error));
  process.on('uncaughtExceptionMonitor', uncaught);
  app.on('render-process-gone', gone);
  const childGone = (_event: unknown, details: { type: string; reason: string; exitCode: number }) => {
    log.record('native-child-process-gone', {
      processType: details.type, reason: details.reason, exitCode: details.exitCode,
    });
  };
  app.on('child-process-gone', childGone);
  app.on('browser-window-created', observeWindow);
  app.once('will-quit', () => {
    process.removeListener('uncaughtExceptionMonitor', uncaught);
    app.removeListener('render-process-gone', gone);
    app.removeListener('child-process-gone', childGone);
    app.removeListener('browser-window-created', observeWindow);
  });
  return log;
}
