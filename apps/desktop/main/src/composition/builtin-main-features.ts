import { notificationsMainFeature, notificationsMainHostCapability } from '@setsuna-desktop/feature-notifications/main';
import { runtimeActivityMainFeature, runtimeActivityMainHostCapability } from '@setsuna-desktop/feature-runtime-activity/main';
import { diagnosticsMainFeature, diagnosticsMainHostCapability } from '@setsuna-desktop/feature-diagnostics/main';
import { designMainFeature, designMcpLifecycleCapability, designMcpMainHostCapability, designPackageMainHostCapability,
  type DesignPackageHost } from '@setsuna-desktop/feature-design/main';
import { notificationChannels } from '@setsuna-desktop/feature-notifications/contracts';
import type {
  DiagnosticReporter,
  RuntimeInterfaceLanguage,
  RuntimeRequestInput,
} from '@setsuna-desktop/contracts';
import {
  optionalCapability,
  provideHostCapability,
  requiredCapability,
} from '@setsuna-desktop/feature-core/capability';
import {
  completeFeatureHostActivation,
  defineMainFeatureHost,
  type MainFeatureComposition,
} from '@setsuna-desktop/feature-core/main';
import type { ComputerConnection } from '@setsuna-desktop/feature-computer-use/contracts';
import { writeJsonAtomically } from '../data-root/atomic-json.js';
import type { CredentialVault } from '../security/credential-vault.js';
import { computerMainFeature, computerMainHostCapability, computerConnectionCapability, computerMainLifecycleCapability, diagnoseComputerUse, type ComputerMainLifecycle } from '@setsuna-desktop/feature-computer-use/main';
import type { BrowserControlConnection } from '@setsuna-desktop/feature-browser/contracts';
import {
  browserControlConnectionCapability,
  browserMainFeature,
  browserMainHostCapability,
  extensionFaviconScheme,
} from '@setsuna-desktop/feature-browser/main';
import {
  networkProxyMainFeature,
  networkProxyMainHostCapability,
  networkProxyMainServiceCapability,
  type NetworkProxyMainHost,
  type NetworkProxyMainService,
} from '@setsuna-desktop/feature-network-proxy/main';
import {
  pluginManagementMainFeature,
  pluginManagementMainHostCapability,
  type PluginManagementMainHost,
} from '@setsuna-desktop/feature-plugin-management/main';
import {
  generateReviewCommitMessage,
  reviewCommitMessageCapability,
  reviewFilePreviewCapability,
  reviewRendererSenderCapability,
  type DesktopCommitMessageGenerationSource,
  type ReviewCommitMessageGenerator,
} from '@setsuna-desktop/feature-review/contracts';
import { reviewMainFeature } from '@setsuna-desktop/feature-review/main';
import {
  TERMINAL_IPC_CHANNELS,
  terminalEnvironmentCapability,
  terminalEventPublisherCapability,
  terminalWorktreeGuardCapability,
  type DesktopTerminalEventPayload,
  type TerminalWorktreeGuard,
} from '@setsuna-desktop/feature-terminal/contracts';
import { terminalMainFeature } from '@setsuna-desktop/feature-terminal/main';
import {
  updaterLifecycleCapability,
  updaterMainFeature,
  updaterMainHostCapability,
  type UpdaterLifecycle,
  type UpdaterMainHost,
} from '@setsuna-desktop/feature-updater/main';
import { workspaceAppsMainFeature } from '@setsuna-desktop/feature-workspace-apps/main';
import {
  windowsSandboxMainFeature,
  windowsSandboxMainHostCapability,
  windowsSandboxMainServiceCapability,
  type WindowsSandboxMainHost,
  type WindowsSandboxMainService,
} from '@setsuna-desktop/feature-windows-sandbox/main';
import { app, BrowserWindow, clipboard, protocol } from 'electron';
import path from 'node:path';
import type { DesktopNativeBridgeServer } from '../runtime/native-bridge-server.js';
import { desktopWindows } from '../window/registry.js';
import { desktopShellPath } from '../runtime/desktop-environment.js';
import { resolveRuntimeNodeExecutable } from '../runtime/runtime-process-environment.js';
import { resolveWorkspaceFilePreview } from '../workspace/file-opening.js';
import { prepareDesktopNotification } from '../app-identity.js';
import { pluginUiDocumentScheme } from '../window/plugin-ui-documents.js';

const mainFeatures = defineMainFeatureHost({
  required: [
    // Apply the browser session proxy before restored extensions start workers.
    networkProxyMainFeature,
    browserMainFeature,
    computerMainFeature,
    pluginManagementMainFeature,
    reviewMainFeature,
    terminalMainFeature,
    updaterMainFeature,
    windowsSandboxMainFeature,
    workspaceAppsMainFeature,
  ],
  optional: [designMainFeature, diagnosticsMainFeature, notificationsMainFeature, runtimeActivityMainFeature],
});

/** Protocol privileges must be declared before Electron creates any renderer or worker. */
export function registerBuiltinMainFeatureSchemes(): void {
  protocol.registerSchemesAsPrivileged([extensionFaviconScheme, pluginUiDocumentScheme]);
}

export type ActivatedBuiltinMainFeatures = Readonly<{
  browserControl: BrowserControlConnection;
  computerControl: ComputerConnection;
  computerLifecycle: ComputerMainLifecycle;
  composition: MainFeatureComposition;
  designMcp: { restore(): void };
  networkProxy: NetworkProxyMainService;
  terminalWorktrees: TerminalWorktreeGuard;
  updater: UpdaterLifecycle;
  windowsSandbox: WindowsSandboxMainService;
}>;

export async function activateBuiltinMainFeatures(input: Readonly<{
  diagnosticLogDirectory: string;
  onDiagnostic: DiagnosticReporter;
  designMcpDirectory: string;
  designPackageHost: DesignPackageHost;
  credentialVault: CredentialVault;
  activeKeyboardShortcutBindings(senderId: number): ReadonlySet<string>;
  interfaceLanguage(): RuntimeInterfaceLanguage;
  nativeBridge: DesktopNativeBridgeServer;
  networkProxy(): NetworkProxyMainService;
  networkProxyHost: NetworkProxyMainHost;
  pluginManagementHost: PluginManagementMainHost;
  requestRuntime(input: RuntimeRequestInput): Promise<unknown>;
  requestRuntimeProgress(input: RuntimeRequestInput, options: { signal?: AbortSignal; onProgress: (value: unknown) => void }): Promise<unknown>;
  updaterHost: UpdaterMainHost;
  windowsSandboxHost: WindowsSandboxMainHost;
}>): Promise<ActivatedBuiltinMainFeatures> {
  const composition = await mainFeatures.activate({
    hostCapabilities: [
      provideHostCapability(diagnosticsMainHostCapability, {
        directory: input.diagnosticLogDirectory,
        onDiagnostic: input.onDiagnostic,
        isAllowedSender: (id: number) => Boolean(desktopWindows.get(id)),
      }),
      provideHostCapability(designMcpMainHostCapability, {
        directory: input.designMcpDirectory,
        appRoot: app.getAppPath(),
        executable: resolveRuntimeNodeExecutable,
        writeJsonAtomically,
        copyText: (text: string) => clipboard.writeText(text),
        windowFor: (senderId: number) => desktopWindows.get(senderId),
        onWindowAdded: desktopWindows.onWindowAdded.bind(desktopWindows),
      }),
      provideHostCapability(designPackageMainHostCapability, input.designPackageHost),
      provideHostCapability(runtimeActivityMainHostCapability, {
        isRendererSender: (senderId: number) => Boolean(desktopWindows.get(senderId)),
      }),
      provideHostCapability(notificationsMainHostCapability, {
        prepareNotification: prepareDesktopNotification,
        isForeground: () => BrowserWindow.getFocusedWindow() !== null,
        registerNativeRequest: (requestPath: string, handler: (value: unknown, signal: AbortSignal) => Promise<unknown>) =>
          input.nativeBridge.registerFeatureRequest(requestPath, handler),
        openThread: (threadId: string) => {
          const window = desktopWindows.all().find((window) => window.isFocused()) ?? desktopWindows.all()[0];
          if (!window || window.isDestroyed()) return;
          if (window.isMinimized()) window.restore();
          window.show();
          window.focus();
          window.webContents.send(notificationChannels.openThread, threadId);
        },
      }),
      provideHostCapability(computerMainHostCapability, {
        isAllowedSender: (senderId: number) => Boolean(desktopWindows.get(senderId)),
        interfaceLanguage: input.interfaceLanguage,
        writeJsonAtomically,
        cancelTurn: async (threadId: string, turnId: string) => {
          await input.requestRuntime({
            path: `/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/cancel`,
            method: 'POST',
          });
        },
      }),
      provideHostCapability(
        browserMainHostCapability,
        Object.freeze({
          extensionPreloadPath: path.join(app.getAppPath(), 'dist', 'electron', 'preload', 'browser-extensions.cjs'),
          passwordStorage: {
            read: () => input.credentialVault.get('browser.passwords.v1'),
            write: (value: string) => input.credentialVault.set('browser.passwords.v1', value),
          },
          activeKeyboardShortcutBindings: input.activeKeyboardShortcutBindings,
          interfaceLanguage: input.interfaceLanguage,
          focusedWindow: () => desktopWindows.all().find((window) => window.isFocused()) ?? desktopWindows.all()[0] ?? null,
          onWindowAdded: (listener: (window: BrowserWindow) => () => void) => desktopWindows.onWindowAdded(listener),
        }),
      ),
      provideHostCapability(
        networkProxyMainHostCapability,
        input.networkProxyHost,
      ),
      provideHostCapability(
        pluginManagementMainHostCapability,
        input.pluginManagementHost,
      ),
      provideHostCapability(
        reviewCommitMessageCapability,
        Object.freeze({
          generate: async (source: DesktopCommitMessageGenerationSource, options?: Parameters<ReviewCommitMessageGenerator['generate']>[1]) => {
            const request = {
              path: generateReviewCommitMessage.path,
              method: generateReviewCommitMessage.method,
              body: source,
            };
            const result = options?.onProgress
              ? await input.requestRuntimeProgress(request, {
                signal: options.signal,
                onProgress: (value) => options.onProgress?.(generateReviewCommitMessage.output.parse(value).message),
              })
              : await input.requestRuntime(request);
            return generateReviewCommitMessage.output.parse(result).message;
          },
        }),
      ),
      provideHostCapability(
        reviewFilePreviewCapability,
        Object.freeze({
          createWorkspacePreview: async (workspaceRoot: string, filePath: string) => {
            const resolved = await resolveWorkspaceFilePreview(workspaceRoot, filePath);
            if (!resolved.ok) return resolved;
            return {
              ok: true as const,
              ...input.nativeBridge.registerManagedFilePreview({ ...resolved.preview, sandbox: true }),
            };
          },
          registerContentPreview: (preview: Readonly<{
            content: Uint8Array;
            mimeType: string;
            name: string;
          }>) => input.nativeBridge.registerContentPreview({
            ...preview,
            content: Buffer.from(
              preview.content.buffer,
              preview.content.byteOffset,
              preview.content.byteLength,
            ),
          }),
          release: (previewId: string) => input.nativeBridge.releaseFilePreview(previewId),
          registerHtmlPreview: (preview: Readonly<{
            filePath: string;
            content: string;
            readResource(filePath: string): Promise<Uint8Array | null>;
          }>) => input.nativeBridge.registerManagedFilePreview({
            name: preview.filePath.split(/[\\/]/u).at(-1) ?? preview.filePath,
            mimeType: 'text/html',
            sandbox: true,
            content: Buffer.from(preview.content, 'utf8'),
            resourcePath: preview.filePath,
            readResource: async (filePath) => {
              const content = await preview.readResource(filePath);
              return content ? Buffer.from(content.buffer, content.byteOffset, content.byteLength) : null;
            },
          }),
        }),
      ),
      provideHostCapability(
        reviewRendererSenderCapability,
        Object.freeze({
          isAllowed: (senderId: number) => Boolean(desktopWindows.get(senderId)),
        }),
      ),
      provideHostCapability(
        terminalEnvironmentCapability,
        Object.freeze({
          resolve: async () => Object.freeze({
            PATH: desktopShellPath(process.env.PATH),
            ...await input.networkProxy().environmentFor('terminal'),
          }),
        }),
      ),
      provideHostCapability(
        terminalEventPublisherCapability,
        Object.freeze({
          publish: (event: DesktopTerminalEventPayload) => {
            desktopWindows.publish(TERMINAL_IPC_CHANNELS.event, event);
          },
        }),
      ),
      provideHostCapability(
        updaterMainHostCapability,
        input.updaterHost,
      ),
      provideHostCapability(
        windowsSandboxMainHostCapability,
        input.windowsSandboxHost,
      ),
    ],
  });
  return completeFeatureHostActivation(composition, (host) => {
    const dependencies = host.composition.resolveHostDependencies({
      browserControl: requiredCapability(browserControlConnectionCapability),
      computerControl: requiredCapability(computerConnectionCapability),
      computerLifecycle: requiredCapability(computerMainLifecycleCapability),
      designMcp: optionalCapability(designMcpLifecycleCapability, () => ({ restore() {} })),
      networkProxy: requiredCapability(networkProxyMainServiceCapability),
      terminalWorktrees: requiredCapability(terminalWorktreeGuardCapability),
      updater: requiredCapability(updaterLifecycleCapability),
      windowsSandbox: requiredCapability(windowsSandboxMainServiceCapability),
    });
    return Object.freeze({
      browserControl: dependencies.browserControl,
      computerControl: dependencies.computerControl,
      computerLifecycle: dependencies.computerLifecycle,
      composition: host.composition,
      designMcp: dependencies.designMcp,
      networkProxy: dependencies.networkProxy,
      terminalWorktrees: dependencies.terminalWorktrees,
      updater: dependencies.updater,
      windowsSandbox: dependencies.windowsSandbox,
    });
  });
}

export async function diagnoseBuiltinComputerUse(): Promise<unknown> {
  return diagnoseComputerUse();
}
