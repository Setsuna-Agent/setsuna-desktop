import type {
  DesktopThreadDeletionResult,
  DesktopNetworkProxyState,
  DesktopResolveNetworkProxyInput,
  DesktopResolvedNetworkProxy,
  ThreadDeletionOptions,
} from '@setsuna-desktop/contracts';
import type { DesktopSandboxNetworkEnvironment } from '@setsuna-desktop/feature-windows-sandbox/contracts';

export type SecretStoreStatus = {
  available: boolean;
  backend: string;
};

export interface SecretStore {
  status(): Promise<SecretStoreStatus>;
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface DesktopNativeBridge extends SecretStore {
  withWorktreeRemovalGuard(directory: string, remove: () => Promise<void>): Promise<void>;
  close(): Promise<void>;
  deleteThread(threadId: string, signal?: AbortSignal, options?: ThreadDeletionOptions): Promise<DesktopThreadDeletionResult>;
  writeClipboardText(text: string): Promise<void>;
  deleteNetworkProxy(proxyServerId: string): Promise<DesktopNetworkProxyState>;
  fetchWithSystemProxy(input: string | URL, init?: RequestInit): Promise<Response>;
  openExternal(url: string): Promise<void>;
  resolveNetworkProxy(input: DesktopResolveNetworkProxyInput): Promise<DesktopResolvedNetworkProxy>;
  resolveSandboxNetworkEnvironment(): Promise<DesktopSandboxNetworkEnvironment>;
  validateNetworkProxyReferences(proxyServerIds: readonly string[]): Promise<void>;
}
