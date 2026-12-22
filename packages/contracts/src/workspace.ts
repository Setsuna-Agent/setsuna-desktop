import type { WorkspaceConversationDefaults } from './workspace/conversation-defaults.js';
export * from './workspace/conversation-defaults.js';
import type { WorkspaceProjectIcon } from './workspace/project-icon.js';

export const TEMPORARY_WORKSPACE_PROJECT_ID = 'temporary_workspace';
export const TEMPORARY_WORKSPACE_PROJECT_ID_PREFIX = `${TEMPORARY_WORKSPACE_PROJECT_ID}.`;

export type TemporaryWorkspaceProjectReference = {
  date: string;
  threadId: string;
};

/** Build the opaque workspace id used for one conversation's date-grouped temporary directory. */
export function temporaryWorkspaceProjectId({ date, threadId }: TemporaryWorkspaceProjectReference): string {
  return `${TEMPORARY_WORKSPACE_PROJECT_ID_PREFIX}${date}.${threadId}`;
}

export function parseTemporaryWorkspaceProjectId(projectId: string): TemporaryWorkspaceProjectReference | null {
  if (!projectId.startsWith(TEMPORARY_WORKSPACE_PROJECT_ID_PREFIX)) return null;
  const value = projectId.slice(TEMPORARY_WORKSPACE_PROJECT_ID_PREFIX.length);
  const separator = value.indexOf('.');
  if (separator <= 0 || separator === value.length - 1) return null;
  const date = value.slice(0, separator);
  const threadId = value.slice(separator + 1);
  return /^\d{4}-\d{2}-\d{2}$/u.test(date) ? { date, threadId } : null;
}

export function isTemporaryWorkspaceProjectId(projectId: string): boolean {
  return projectId === TEMPORARY_WORKSPACE_PROJECT_ID || parseTemporaryWorkspaceProjectId(projectId) !== null;
}

export const WORKSPACE_PROJECT_NAME_MAX_CHARS = 80;

export function normalizeWorkspaceProjectName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!name) throw new Error('Project name is required.');
  if (Array.from(name).length > WORKSPACE_PROJECT_NAME_MAX_CHARS) {
    throw new Error(`Project name must not exceed ${WORKSPACE_PROJECT_NAME_MAX_CHARS} characters.`);
  }
  return name;
}

/** Names are the portable identity used to reconnect projects across devices. */
export function workspaceProjectNameKey(value: unknown): string {
  return normalizeWorkspaceProjectName(value).normalize('NFKC').toLocaleLowerCase('en-US');
}

export type WorkspaceProject = {
  id: string;
  name: string;
  icon?: WorkspaceProjectIcon;
  conversationDefaults?: WorkspaceConversationDefaults;
  /** Device-local directory binding. Missing for a restored project awaiting association. */
  path?: string;
  gitRoot?: string;
  /** Ordered source directories. The first is primary; path/gitRoot mirror it for older consumers. */
  roots?: WorkspaceProjectRoot[];
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type WorkspaceProjectRoot = {
  id: string;
  path: string;
  gitRoot?: string;
};

/** File operations select a source directory without changing logical project ownership. */
export type WorkspaceProjectTarget = string | { projectId: string; rootId: string };

export type WorkspaceProjectRootInput = { id?: string; path: string };

export type WorkspaceProjectList = {
  projects: WorkspaceProject[];
};

export type WorkspaceWorktree = {
  id: string;
  /** The directory the project's conversations will use, which may be below the Git root. */
  path: string;
  gitRoot: string;
  head: string;
  branch?: string;
  canRemove: boolean;
  /** Only app-created worktrees have a managed creation timestamp. */
  createdAt?: string;
};

export const WORKTREE_SETUP_COMMAND_MAX_LENGTH = 8192;

export type WorkspaceWorktreeSetup = { command: string };
export type WorkspaceWorktreeSetupUpdate = WorkspaceWorktreeSetup & { previousCommand: string };

export type AddWorkspaceProjectInput = {
  path?: string;
  name?: string;
  roots?: WorkspaceProjectRootInput[];
  icon?: WorkspaceProjectIcon | null;
  conversationDefaults?: WorkspaceConversationDefaults | null;
};

export type UpdateWorkspaceProjectInput = {
  name?: string;
  /** `null` restores the default folder icon; omission preserves the current icon. */
  icon?: WorkspaceProjectIcon | null;
  conversationDefaults?: WorkspaceConversationDefaults | null;
  /** `null` explicitly removes the device-local directory binding. */
  path?: string | null;
  roots?: WorkspaceProjectRootInput[];
};

export type WorkspaceStatus = {
  project?: WorkspaceProject;
  exists: boolean;
  readable: boolean;
  fileCount?: number;
  gitRoot?: string;
};

export type WorkspaceStatusQuery = {
  projectId?: string;
  rootId?: string;
  threadId?: string;
};

export const WORKSPACE_ENTRY_EXISTS_ERROR_CODE = 'workspace_entry_exists';

export type WorkspaceEntry = {
  name: string;
  path: string;
  type: 'file' | 'directory';
  size?: number;
  modifiedAt?: string;
};

export type WorkspaceEntryList = {
  basePath: string;
  entries: WorkspaceEntry[];
};

export type WorkspaceEntryCreateInput = {
  parentPath: string;
  name: string;
  type: WorkspaceEntry['type'];
};

export type WorkspaceEntryRenameInput = {
  name: string;
};

export type WorkspaceEntryMoveInput = {
  parentPath: string;
};

/** Entry names are single path components that remain usable on every desktop platform. */
export function isValidWorkspaceEntryName(name: unknown): name is string {
  return typeof name === 'string'
    && name.length > 0
    && name.trim() === name
    && name !== '.' && name !== '..'
    && !/[<>:"/\\|?*]/u.test(name)
    && [...name].every((character) => character.charCodeAt(0) >= 32)
    && !name.endsWith('.')
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name);
}

export type WorkspaceEntrySearchItem = {
  kind: WorkspaceEntry['type'];
  name: string;
  path: string;
  parent: string;
  rootId?: string;
  rootName?: string;
  /** Absolute reference given to the model; UI operations use rootId and path. */
  absolutePath?: string;
};

export type WorkspaceEntrySearchResponse = {
  entries: WorkspaceEntrySearchItem[];
  query: string;
  scanned: number;
  truncated: boolean;
  workspaceRoot: string;
};

export type WorkspaceFilePreviewImageMimeType =
  | 'image/bmp'
  | 'image/gif'
  | 'image/jpeg'
  | 'image/png'
  | 'image/svg+xml'
  | 'image/webp'
  | 'image/x-icon';

export type DocumentPreviewFormat = 'docx' | 'pptx' | 'xlsx' | 'csv' | 'pdf';

export type WorkspaceFilePreview =
  | { kind: 'text' }
  | { kind: 'document'; format: Exclude<DocumentPreviewFormat, 'csv'> }
  | { kind: 'video'; mimeType: 'video/mp4' }
  | { kind: 'image'; base64: string; mimeType: WorkspaceFilePreviewImageMimeType }
  | { kind: 'unsupported'; reason: 'binary' | 'image-too-large' };

const BINARY_SAMPLE_BYTES = 8 * 1024;
const SVG_SAMPLE_BYTES = 64 * 1024;

/** MP4 is streamed by the native player; only its container header is needed here. */
export function detectWorkspacePreviewVideoMimeType(filePath: string, content: Uint8Array): 'video/mp4' | null {
  return /\.mp4$/iu.test(filePath) && matchesAsciiAt(content, 4, 'ftyp') ? 'video/mp4' : null;
}

/** Detect browser-previewable images by content instead of trusting a spoofable extension. */
export function detectWorkspacePreviewImageMimeType(content: Uint8Array): WorkspaceFilePreviewImageMimeType | null {
  if (startsWithBytes(content, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWithBytes(content, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWithAscii(content, 'GIF87a') || startsWithAscii(content, 'GIF89a')) return 'image/gif';
  if (startsWithAscii(content, 'RIFF') && matchesAsciiAt(content, 8, 'WEBP')) return 'image/webp';
  if (startsWithAscii(content, 'BM')) return 'image/bmp';
  if (isIcon(content)) return 'image/x-icon';
  if (looksLikeSvg(content)) return 'image/svg+xml';
  return null;
}

/** Classify a bounded content sample before any caller decodes a workspace file as text. */
export function isProbablyBinaryFileContent(content: Uint8Array): boolean {
  if (!content.length) return false;
  const sample = content.subarray(0, Math.min(content.length, BINARY_SAMPLE_BYTES));
  if (hasKnownBinarySignature(sample) || sample.includes(0)) return true;
  try {
    // A bounded prefix may end halfway through a valid multi-byte character.
    // Streaming mode keeps that trailing sequence pending while fatal mode still
    // rejects malformed UTF-8 anywhere else in the sample.
    new TextDecoder('utf-8', { fatal: true }).decode(sample, {
      stream: sample.byteLength < content.byteLength,
    });
  } catch {
    return true;
  }

  let controlBytes = 0;
  for (const byte of sample) {
    const allowedWhitespace = byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d;
    if (!allowedWhitespace && (byte < 0x20 || byte === 0x7f)) controlBytes += 1;
  }
  return controlBytes / sample.length > 0.1;
}

function hasKnownBinarySignature(content: Uint8Array): boolean {
  return startsWithAscii(content, '%PDF-')
    || startsWithAscii(content, 'MZ')
    || startsWithAscii(content, 'Rar!')
    || startsWithBytes(content, [0x7f, 0x45, 0x4c, 0x46])
    || startsWithBytes(content, [0x1f, 0x8b])
    || startsWithBytes(content, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])
    || startsWithBytes(content, [0x50, 0x4b, 0x03, 0x04])
    || startsWithBytes(content, [0x50, 0x4b, 0x05, 0x06])
    || startsWithBytes(content, [0x50, 0x4b, 0x07, 0x08]);
}

function startsWithAscii(content: Uint8Array, value: string): boolean {
  return matchesAsciiAt(content, 0, value);
}

function startsWithBytes(content: Uint8Array, value: number[]): boolean {
  return content.length >= value.length && value.every((byte, index) => content[index] === byte);
}

function matchesAsciiAt(content: Uint8Array, offset: number, value: string): boolean {
  if (content.length < offset + value.length) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (content[offset + index] !== value.charCodeAt(index)) return false;
  }
  return true;
}

function isIcon(content: Uint8Array): boolean {
  return content.length >= 6
    && startsWithBytes(content, [0x00, 0x00, 0x01, 0x00])
    && (content[4] | (content[5] << 8)) > 0;
}

function looksLikeSvg(content: Uint8Array): boolean {
  const source = new TextDecoder()
    .decode(content.subarray(0, Math.min(content.length, SVG_SAMPLE_BYTES)))
    .replace(/^\uFEFF/u, '');
  if (source.includes('\uFFFD') || source.includes('\u0000')) return false;
  return hasSvgRootElement(source);
}

/** Walk the bounded SVG preamble once so crafted comments cannot trigger regex backtracking. */
function hasSvgRootElement(source: string): boolean {
  let cursor = skipWhitespace(source, 0);

  if (startsWithAsciiIgnoreCase(source, cursor, '<?xml')) {
    cursor = indexAfter(source, '>', cursor + '<?xml'.length);
    if (cursor < 0) return false;
    cursor = skipWhitespace(source, cursor);
  }

  while (source.startsWith('<!--', cursor)) {
    cursor = indexAfter(source, '-->', cursor + '<!--'.length);
    if (cursor < 0) return false;
    cursor = skipWhitespace(source, cursor);
  }

  if (startsWithAsciiIgnoreCase(source, cursor, '<!doctype')) {
    cursor += '<!doctype'.length;
    if (!isWhitespace(source[cursor])) return false;
    cursor = skipWhitespace(source, cursor);
    if (!startsWithAsciiIgnoreCase(source, cursor, 'svg')) return false;
    cursor = indexAfter(source, '>', cursor + 'svg'.length);
    if (cursor < 0) return false;
    cursor = skipWhitespace(source, cursor);
  }

  if (!startsWithAsciiIgnoreCase(source, cursor, '<svg')) return false;
  const boundary = source[cursor + '<svg'.length];
  return boundary === '>' || isWhitespace(boundary);
}

function indexAfter(source: string, marker: string, fromIndex: number): number {
  const index = source.indexOf(marker, fromIndex);
  return index < 0 ? -1 : index + marker.length;
}

function skipWhitespace(source: string, fromIndex: number): number {
  let index = fromIndex;
  while (isWhitespace(source[index])) index += 1;
  return index;
}

function startsWithAsciiIgnoreCase(source: string, index: number, expected: string): boolean {
  return source.slice(index, index + expected.length).toLowerCase() === expected;
}

function isWhitespace(value: string | undefined): boolean {
  return value !== undefined && value.trim() === '';
}

/** Maximum text prefix returned by the lightweight file preview request. */
export const WORKSPACE_TEXT_FILE_MAX_BYTES = 256 * 1024;

/** Maximum complete text file loaded into and saved from the workspace editor. */
export const WORKSPACE_TEXT_FILE_EDIT_MAX_BYTES = 8 * 1024 * 1024;

/** Maximum image size returned by the workspace preview. */
export const MAX_WORKSPACE_IMAGE_BYTES = 8 * 1024 * 1024;

export type WorkspaceFileTarget = {
  projectId: string;
  rootId?: string;
  path: string;
};

export type WorkspaceFileRead = WorkspaceFileTarget & {
  content: string;
  size: number;
  modifiedAt?: string;
  /** Content hash for editable text; metadata token for previews that do not read the complete file. */
  revision?: string;
  /** Optional for compatibility with runtimes that predate typed file previews. */
  preview?: WorkspaceFilePreview;
  truncated: boolean;
};

export type WorkspaceFileSaveInput = {
  content: string;
  expectedRevision: string;
};

export type WorkspaceFileChangeAction = 'undo' | 'redo';

export type ThreadFileChangeState = { action: WorkspaceFileChangeAction; seq: number };

/** Card identity is independent of tool display order or repeated ids. */
export function threadFileChangeKey(toolCallIds: readonly string[]): string {
  return JSON.stringify([...new Set(toolCallIds)].sort());
}

/** Exact inverse of one text mutation; null hashes represent a missing file. */
export type WorkspaceFileChangePatch = {
  beforeHash: string | null;
  afterHash: string | null;
  start: number;
  deleteCount: number;
  insert: string;
  /** Text removed by undo, needed to reapply. Absent in older undo-only records. */
  removed?: string;
  /** A targeted edit with unique whole-line ranges, safe to relocate on unrelated edits. */
  linewise?: boolean;
  /** Permission bits captured before deletion / when a move creates its destination. */
  beforeMode?: number;
  afterMode?: number;
};

export type WorkspaceFileChange = {
  path: string;
  /** Canonical target from a persisted tool result, never supplied by a client undo request. */
  absolutePath?: string;
  patch: WorkspaceFileChangePatch;
};

export type ThreadFileChangesInput = {
  toolCallIds: string[];
};

export type ThreadFileChangesResult = {
  files: string[];
  state: ThreadFileChangeState;
};

export type WorkspaceFileWrite = {
  projectId: string;
  rootId?: string;
  path: string;
  size: number;
  modifiedAt?: string;
  revision?: string;
  created: boolean;
};

export type WorkspaceSearchResult = {
  path: string;
  line: number;
  preview: string;
};

export type WorkspaceSearchOptions = {
  /** Literal file suffixes, e.g. ts, .tsx or *.d.ts; empty means all file types. */
  fileExtensions?: string[];
};

export type WorkspaceEntrySearchOptions = {
  /** Exclude directories before applying the result limit. */
  filesOnly?: boolean;
  /** Include only files with one of these literal suffixes, before applying the result limit. */
  fileExtensions?: readonly string[];
};

export type WorkspaceSearchResponse = {
  query: string;
  results: WorkspaceSearchResult[];
  truncated: boolean;
  /** A newer request in the same caller-owned search group replaced this one. */
  superseded?: boolean;
};
