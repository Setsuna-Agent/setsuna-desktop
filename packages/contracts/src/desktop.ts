import type { DesktopActivityPreferences } from './desktop/activity-preferences.js';
export * from './desktop/activity-preferences.js';
export type { ScreenshotDisplayImage, ScreenshotEditorBridge, ScreenshotFrame, ScreenshotOutput, ScreenshotPick, ScreenshotPoint, ScreenshotRect } from './desktop/screenshot.js';
import type { RuntimeAttachmentUploadInput, RuntimeStoredMessageAttachment } from './attachments.js';
import type { RuntimeEventBatch } from './events.js';
import type { RuntimeRequestInput } from './http.js';
import type { ThreadDeletionOptions } from './threads/deletion.js';
import type { RuntimeInterfaceLanguage } from './config.js';
import type { DesktopStorageCleanupCategory, DesktopStorageCleanupResult, DesktopStorageUsage } from './desktop/storage.js';
import type { SandboxDialogSession } from './desktop/sandbox-dialogs.js';
import type { PluginUiDocument, PluginUiDocumentInput } from './desktop/plugin-ui-documents.js';
import type { DocumentPreviewReadResult } from './workspace/document-preview.js';
import type { WorkspaceFileTarget } from './workspace.js';
import type { DesktopConversationExportInput, DesktopConversationExportPreviewResult, DesktopConversationExportResult } from './desktop/conversation-export.js';
export * from './desktop/conversation-export.js';
import type {
  DesktopDataMigrationPlan,
  DesktopDataRootActionResult,
  DesktopDataRootRetainedBackupInspection,
  DesktopDataRootState,
} from './data-root.js';

export type DesktopOpenPathResult =
  | { ok: true }
  | { ok: false; error: string };

export type DesktopTextEditCommand = 'cut' | 'copy' | 'paste';
export type DesktopThemeMode = 'light' | 'dark' | 'system';
// Existing renderer profiles use this spelling.
export const DESKTOP_THEME_STORAGE_KEY = 'setusna-theme-mode';
export const STARTUP_SPLASH_THEME_CHANNEL = 'startup-splash:theme';

export function isDesktopThemeMode(value: unknown): value is DesktopThemeMode {
  return value === 'light' || value === 'dark' || value === 'system';
}

export type DesktopWindowControlsState = Readonly<{
  maximized: boolean;
  fullScreen: boolean;
  focused: boolean;
}>;

export const DESKTOP_CLIPBOARD_WRITE_PATH = '/v1/clipboard/write-text';

export type DesktopClipboardWriteInput = Readonly<{ text: string }>;

export type DesktopWorkspaceFilePreviewResult =
  | { ok: true; url: string; previewId: string }
  | { ok: false; error: string };

export type DesktopWorkspaceEntriesWatchOptions = Readonly<{
  /** Include entries in descendant directories. */
  recursive?: boolean;
  /** Limit content changes by suffix. Additions, removals and moves still invalidate the listing. */
  contentExtensions?: readonly string[];
}>;

export type DesktopWorkspaceEntriesWatchInput = {
  subscriptionId: string;
  workspaceRoot: string;
  directoryPaths: string[];
  options?: DesktopWorkspaceEntriesWatchOptions;
};

export const WORKSPACE_ENTRIES_WATCH_CHANNELS = {
  subscribe: 'desktop:watch-workspace-entries',
  unsubscribe: 'desktop:unwatch-workspace-entries',
  changed: 'desktop:workspace-entries-changed',
} as const;

export const MAX_DESKTOP_IMAGE_BYTES = 20 * 1024 ** 2;

export type DesktopImageActionResult =
  | { ok: true; cancelled?: boolean }
  | { ok: false; error: string };

export type DesktopImageInput = {
  attachment?: { threadId: string; assetId: string };
  assetId?: string;
  dataUrl?: string;
  name: string;
};

export type DesktopDesignHtmlInput = Readonly<{ name: string; html: string }>;
export type DesktopDesignSvgInput = Readonly<{ name: string; svg: string }>;
export type DesktopDesignHtmlResult = { ok: true; cancelled?: boolean } | { ok: false; error: string };
export type DesktopDesignPasteResult = Readonly<{ kind: 'svg'; markup: string }> | Readonly<{ kind: 'issued' | 'unavailable' }>;
export const MAX_DESIGN_SVG_BYTES = 512 * 1024;

export type DesktopFileDragInput =
  | { kind: 'workspace-file'; workspaceRoot: string; filePath: string }
  | { kind: 'image'; image: DesktopImageInput };

export type DesktopImageDataResult =
  | { ok: true; data: Uint8Array; type: string }
  | { ok: false; error: string };

export type DesktopScreenshotShortcuts = {
  capture: readonly string[];
  hideWindow: readonly string[];
  recording: boolean;
};

/** With no open window on macOS, capture can finish before a draft exists. */
export type DesktopScreenshotRequest = { hideWindow: boolean } | { result: DesktopImageDataResult };

export type DesktopUserProfile = {
  username: string;
  displayName: string;
  homeDir: string | null;
  shell: string | null;
  hostName: string | null;
};

export type DesktopRuntimeBridge = {
  onThreadDeletionCheck(
    check: () => DesktopThreadDeletionState,
    finished: (result: DesktopThreadDeletionFinished) => void,
  ): () => void;
  request<T = unknown>(input: RuntimeRequestInput): Promise<T>;
  cancelRequest(requestId: string): Promise<boolean>;
  linkAttachment(file: File): Promise<RuntimeStoredMessageAttachment | null>;
  uploadAttachment(input: RuntimeAttachmentUploadInput): Promise<RuntimeStoredMessageAttachment>;
  readAttachmentImage(threadId: string, assetId: string): Promise<DesktopImageDataResult>;
  startSse(threadId: string, sinceSeq: number | undefined, onBatch: (batch: RuntimeEventBatch) => void): () => void;
};

export const THREAD_DELETION_CHANNELS = {
  check: 'runtime:thread-deletion-check',
  checked: 'runtime:thread-deletion-checked',
  finished: 'runtime:thread-deletion-finished',
} as const;

export type DesktopThreadDeletionState = {
  threadId: string | null;
  dirty: boolean;
  busy: boolean;
};

export type DesktopThreadDeletionFinished = { deletedThreadIds: string[] };
export const DESKTOP_THREAD_DELETE_PATH = '/v1/threads/delete';
export type DesktopThreadDeletionInput = Readonly<{ threadId: string } & ThreadDeletionOptions>;
export type DesktopThreadDeletionResult = { ok: true; cancelled?: false } | { cancelled: true; ok?: false };

export type DesktopRuntimeEventPayload =
  | {
    batch: RuntimeEventBatch;
    error?: never;
    subscriptionId: string;
  }
  | {
    batch?: never;
    error: string;
    subscriptionId: string;
  };

export type DesktopKeyboardShortcutInput = {
  altGraph: boolean;
  altKey: boolean;
  code: string;
  ctrlKey: boolean;
  isComposing: boolean;
  key: string;
  metaKey: boolean;
  repeat: boolean;
  shiftKey: boolean;
  source?: {
    kind: 'embedded-browser';
    tabId: string | null;
  };
};

export type DesktopWindowCloseBehavior = 'quit' | 'hide-to-tray';

/** 向渲染进程暴露的有限预加载 API 所使用的共享契约。 */
export type SetsunaDesktopBridge = {
  desktop: {
    createPluginUiDocument(input: PluginUiDocumentInput): Promise<PluginUiDocument>;
    releasePluginUiDocument(id: string): Promise<void>;
    createSandboxDialogSession(title: string): Promise<SandboxDialogSession>;
    updateSandboxDialogSession(id: string, title: string): Promise<void>;
    releaseSandboxDialogSession(id: string): Promise<void>;
    platform: string;
    /** Resolves once main has prepared the services required by renderer initialization. */
    whenReady(): Promise<void>;
    setInterfaceLanguage(locale: RuntimeInterfaceLanguage): Promise<boolean>;
    setActiveKeyboardShortcutBindings(bindings: readonly string[]): Promise<boolean>;
    setKeyboardShortcutRecording(recording: boolean): Promise<boolean>;
    onKeyboardShortcutInput(callback: (input: DesktopKeyboardShortcutInput) => void): () => void;
    setScreenshotShortcuts(shortcuts: DesktopScreenshotShortcuts): Promise<readonly string[]>;
    onScreenshotShortcut(callback: (request: DesktopScreenshotRequest) => void): () => void;
    chooseDesignDirectory(): Promise<{ id: string; path: string } | null>;
    selectDirectory(options?: { title?: string }): Promise<string | null>;
    /** Only confirmation adds the edited PNG to the originating draft. */
    captureScreenshot(hideWindow: boolean): Promise<DesktopImageDataResult | null>;
    getUserProfile(): Promise<DesktopUserProfile>;
    copyImageToClipboard(input: DesktopImageInput): Promise<DesktopImageActionResult>;
    readImageAsset(assetId: string): Promise<DesktopImageDataResult>;
    revealImageInFolder(input: DesktopImageInput): Promise<DesktopImageActionResult>;
    saveImageAs(input: DesktopImageInput): Promise<DesktopImageActionResult>;
    saveDesignHtml(input: DesktopDesignHtmlInput): Promise<DesktopDesignHtmlResult>;
    saveDesignSvg(input: DesktopDesignSvgInput): Promise<DesktopDesignHtmlResult>;
    copyDesignText(content: string): Promise<void>;
    copyDesignLayers(content: string): Promise<void>;
    readDesignLayers(): Promise<string | null>;
    pasteDesign(acceptSvg: boolean): Promise<DesktopDesignPasteResult>;
    saveConversationExport(input: DesktopConversationExportInput): Promise<DesktopConversationExportResult>;
    prepareConversationExport(input: DesktopConversationExportInput): Promise<DesktopConversationExportPreviewResult>;
    savePreparedConversationExport(exportId: string): Promise<DesktopConversationExportResult>;
    openPath(targetPath: string): Promise<DesktopOpenPathResult>;
    revealPath(targetPath: string): Promise<DesktopOpenPathResult>;
    openWorkspaceDirectory(workspaceRoot: string, directoryPath: string): Promise<DesktopOpenPathResult>;
    openWorkspaceFile(workspaceRoot: string, filePath: string): Promise<DesktopOpenPathResult>;
    startFileDrag(input: DesktopFileDragInput): Promise<DesktopOpenPathResult>;
    /** Resolve an OS drop back into this workspace; foreign files and directories return null. */
    resolveWorkspaceFileDrop(workspaceRoot: string, file: File): Promise<string | null>;
    copyWorkspaceFilePath(workspaceRoot: string, filePath: string): Promise<DesktopOpenPathResult>;
    copyWorkspaceFile(file: WorkspaceFileTarget): Promise<DesktopOpenPathResult>;
    revealWorkspaceFile(workspaceRoot: string, filePath: string): Promise<DesktopOpenPathResult>;
  createWorkspaceFilePreview(workspaceRoot: string, filePath: string, options?: { htmlContent?: string; sandbox?: boolean }): Promise<DesktopWorkspaceFilePreviewResult>;
    releaseWorkspaceFilePreview(previewId: string): Promise<boolean>;
    readWorkspaceDocument(workspaceRoot: string, filePath: string): Promise<DocumentPreviewReadResult>;
    watchWorkspaceEntries(workspaceRoot: string, directoryPaths: string[], callback: () => void, options?: DesktopWorkspaceEntriesWatchOptions): () => void;
  };
  dataRoot: {
    getState(): Promise<DesktopDataRootState>;
    getStorageUsage(options?: { afterCleanup?: boolean }): Promise<DesktopStorageUsage>;
    clearStorage(categories: DesktopStorageCleanupCategory[]): Promise<DesktopStorageCleanupResult>;
    scanTarget(targetRoot: string): Promise<DesktopDataMigrationPlan>;
    beginMigration(planId: string): Promise<DesktopDataRootActionResult>;
    runMigration(): Promise<DesktopDataRootActionResult>;
    cancelMigration(): Promise<DesktopDataRootActionResult>;
    retryStartup(): Promise<DesktopDataRootActionResult>;
    restorePreviousRoot(): Promise<DesktopDataRootActionResult>;
    inspectRetainedBackup(backupId: string): Promise<DesktopDataRootRetainedBackupInspection>;
    deleteRetainedBackup(backupId: string): Promise<DesktopDataRootActionResult>;
    dismissRetainedBackups(backupIds: string[]): Promise<DesktopDataRootActionResult>;
    onStateChange(callback: (state: DesktopDataRootState) => void): () => void;
  };
  links: {
    openExternal(url: string): Promise<boolean>;
  };
  runtime: DesktopRuntimeBridge;
  windowControls: {
    executeTextEdit(command: DesktopTextEditCommand): Promise<boolean>;
    openThread(threadId: string): Promise<void>;
    getSessionContext(): Promise<{ initialThreadId: string | null; sessionKey: string }>;
    minimize(): Promise<boolean>;
    toggleMaximize(): Promise<boolean>;
    close(): Promise<boolean>;
    getActivityPreferences(): Promise<DesktopActivityPreferences>;
    setActivityPreferences(value: DesktopActivityPreferences): Promise<DesktopActivityPreferences>;
    onNewChat(callback: () => void): () => void;
    getCloseBehavior(): Promise<DesktopWindowCloseBehavior>;
    setCloseBehavior(behavior: DesktopWindowCloseBehavior): Promise<DesktopWindowCloseBehavior>;
    setThemeMode(mode: DesktopThemeMode): Promise<Exclude<DesktopThemeMode, 'system'> | null>;
    getState(): Promise<DesktopWindowControlsState>;
    onStateChange(callback: (state: DesktopWindowControlsState) => void): () => void;
    setTitlebarScale(scale: number): Promise<boolean>;
  };
};
