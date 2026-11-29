import type { DesktopBrowserControlCommand, DesktopBrowserControlResult } from './browser-control.js';

/** The runtime supplies the issuing thread independently of model-authored arguments. */
export type BrowserControlRequest = DesktopBrowserControlCommand & { threadId: string; parentThreadId?: string };

export type BrowserControlPort = {
  execute(command: BrowserControlRequest, signal?: AbortSignal): Promise<DesktopBrowserControlResult>;
};

