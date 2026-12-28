import type { RuntimeDiagnosticReporter } from '@setsuna-desktop/contracts';
import type { AddressInfo } from 'node:net';
import type { DesktopNativeBridge } from '../ports/secret-store.js';
import type { createRuntimeFactory, RuntimeFactoryOptions } from '../runtime/runtime-factory.js';
import type { AppServerPtyFactory } from './app-server/command-exec.js';

export type RuntimeServerOptions = Pick<RuntimeFactoryOptions, 'extensionWorkerEntryPath' | 'extensionWorkerExecArgv'> & {
  dataDir: string;
  token: string;
  version: string;
  builtinSkillsDir?: string;
  builtinPluginsDir?: string;
  onDiagnostic?: RuntimeDiagnosticReporter;
  onActivity?(activeTurns: number): void;
  commandExecPtyFactory?: AppServerPtyFactory;
  nativeBridge?: DesktopNativeBridge;
};

export type RuntimeServer = {
  listen(port: number): Promise<void>;
  close(): Promise<void>;
  address(): string | AddressInfo | null;
};

export type RuntimeFactory = ReturnType<typeof createRuntimeFactory>;
