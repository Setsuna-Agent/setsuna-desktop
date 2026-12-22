import { lstatSync } from 'node:fs';
import { lstat, readlink } from 'node:fs/promises';
import path from 'node:path';
import { isNodeErrorCode } from '../../../shared/node-errors.js';
import { mergeFileChange } from '../../../utils/file-change-merge.js';
import { fileContentHash } from '../../../utils/file-change-patch.js';
import { fileChangeSource, withWorkspaceFiles, workspaceFileKey } from '../../workspace/workspace-file-coordinator.js';
import { invalidateFileMentionIndex } from '../file-mentions.js';
import {
  buildDeletedFileDiff, buildFileDiff, formatFileMutationReceipt, patchDiffFromDiffs,
  previewComparablePreviousContent, type FileDiff, type LocalToolDiff,
} from './pc-local-tool-diff.js';
import { applyTextEdits, parseTextEditRequest, type TextEditRequest } from './pc-local-tool-edit.js';
import { observationKey, overwriteObservationError, sameReadVersion } from './pc-local-tool-file-observation.js';
import { commitFileChanges, FileMutationConflict, mutationIntegrityToken, type LocalFileChange } from './pc-local-tool-file-transaction.js';
import type { PcLocalFileState } from './pc-local-tool-files.js';
import { applyPatchHunks, parseApplyPatch, type ApplyPatchOperation } from './pc-local-tool-patch.js';
import { formatPath, resolveWritablePath, UnapprovedWritePathError } from './pc-local-tool-paths.js';
import { readValidatedFileBytes, readValidatedFileText } from './pc-local-tool-secure-read.js';
import { errorResult, okResult } from './pc-local-tool-utils.js';

type Arguments = Record<string, unknown>;
type Operation = ApplyPatchOperation
  | { type: 'write' | 'append'; path: string; content: string }
  | { type: 'edit'; path: string; request: TextEditRequest };
type Target = { operation: Operation; filePath: string; moveTo?: string };
type Plan = { targets: Target[]; paths: string[]; root: string; incomplete: boolean };
type FilePreview = {
  diff?: LocalToolDiff | null;
  integrityToken?: string;
  fileBase?: PcLocalFileState['automaticFileBase'];
  fileAccessBase?: PcLocalFileState['fileAccessBase'];
};
type Failure = ReturnType<typeof errorResult>;
type ConflictReason = 'stale' | 'overlap' | 'ambiguous' | 'not_found' | 'target_exists' | 'preview_changed';

function conflict(
  state: PcLocalFileState, target: string | string[], reason: ConflictReason, message: string,
  hash?: string | null, cause?: Record<string, unknown>,
) {
  const approved = reason === 'preview_changed';
  const targets = typeof target === 'string' ? [target] : target;
  const paths = targets.map((filePath) => formatPath(filePath, state.root));
  const failedPath = typeof cause?.path === 'string' ? cause.path : paths.length === 1 ? paths[0] : undefined;
  const detail = {
    code: 'FILE_EDIT_CONFLICT', reason, applied: false,
    ...(typeof cause?.editIndex === 'number' ? { editIndex: cause.editIndex } : {}),
    ...(Array.isArray(cause?.candidateLines) ? { candidateLines: cause.candidateLines } : {}),
    ...(failedPath ? { path: failedPath } : { paths }),
    source: cause?.source ?? fileChangeSource(targets[0], hash, state.threadId),
    recovery: approved ? 'review_and_approve_again' : 'read_file_and_replan',
  };
  return errorResult(`${message}\n${JSON.stringify(detail)}`, {
    ...detail, programData: detail, failure_kind: approved ? 'preview_changed' : 'file_edit_conflict', failure_stage: 'preflight',
  });
}

function resolveTarget(input: string, state: PcLocalFileState, root: string, deleting = false): string {
  const target = resolveWritablePath(input, state, root, deleting);
  // Deleting a symlink removes the link itself, never its referent.
  if (deleting && lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) return target;
  const native = workspaceFileKey(target);
  return path.relative(native, target) === '' || native.normalize('NFC').toLowerCase() === target.normalize('NFC').toLowerCase()
    ? native : target;
}

function planMutation(name: string, args: Arguments, state: PcLocalFileState, preview = false): Plan | Failure {
  let operations: Operation[];
  let root = state.root;
  if (name === 'apply_patch') {
    const parsed = parseApplyPatch(String(args.patch || ''));
    if (!parsed.ok) return errorResult(parsed.error);
    const requested = String(args.environment_id ?? args.environmentId ?? '').trim();
    const environmentId = requested || parsed.environmentId;
    if (requested && parsed.environmentId && requested !== parsed.environmentId) {
      return errorResult(`apply_patch environment_id mismatch: argument ${requested} does not match patch preamble ${parsed.environmentId}.`);
    }
    if (environmentId && environmentId !== state.environmentId) {
      return errorResult(state.environmentId
        ? `apply_patch environment_id ${environmentId} does not match active environment ${state.environmentId}.`
        : `apply_patch environment_id ${environmentId} cannot be used without an active environment.`);
    }
    root = args.workdir ? path.resolve(state.root, String(args.workdir)) : state.root;
    operations = parsed.operations;
  } else {
    const file = String(args.file_path ?? '');
    if (name === 'edit' || name === 'edit_file') {
      const parsed = parseTextEditRequest(args);
      if (!parsed.ok) return errorResult(parsed.error);
      operations = [{ type: 'edit', path: file, request: parsed.request }];
    } else if (name === 'delete_file') {
      operations = [{ type: 'delete', path: file }];
    } else if (name === 'write_file' || name === 'append_file') {
      operations = [{ type: name === 'write_file' ? 'write' : 'append', path: file, content: String(args.content ?? '') }];
    } else {
      return errorResult('Unknown file operation.');
    }
  }
  const paths = new Set<string>();
  const targets: Target[] = [];
  let incomplete = false;
  const resolve = (input: string, deleting = false) => {
    try {
      return resolveTarget(input, state, root, deleting);
    } catch (error) {
      // Keep guards for all reachable paths when another target requires
      // permission before its first read. Never execute a partial plan.
      if (!preview || name !== 'apply_patch' || !(error instanceof UnapprovedWritePathError)) throw error;
      incomplete = true;
      return undefined;
    }
  };
  for (const operation of operations) {
    const filePath = resolve(operation.path, operation.type === 'delete');
    const moveTo = operation.type === 'update' && operation.moveTo
      ? resolve(operation.moveTo) : undefined;
    for (const target of [filePath, moveTo]) {
      if (!target) continue;
      if (paths.has(target)) return errorResult(`同一个补丁中重复修改了文件：${formatPath(target, state.root)}`);
      paths.add(target);
    }
    if (filePath) targets.push({ operation, filePath, moveTo });
  }
  return { targets, paths: [...paths], root, incomplete };
}

async function accessVersion(filePath: string): Promise<string> {
  try {
    const info = await lstat(filePath, { bigint: true });
    return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join('/');
  } catch (error) {
    if (isNodeErrorCode(error, 'ENOENT')) return 'missing';
    throw error;
  }
}

async function inspect(filePath: string) {
  return lstat(filePath).catch((error: unknown) => {
    if (isNodeErrorCode(error, 'ENOENT')) return null;
    throw error;
  });
}

function targetedContent(
  operation: Extract<Operation, { type: 'edit' | 'update' }>,
  filePath: string, current: string, state: PcLocalFileState,
): string | Failure {
  const label = formatPath(filePath, state.root);
  const observed = state.reads.get(filePath);
  const preview = state.automaticFileBase?.get(filePath);
  const bases = new Set([observed?.content, preview]);
  bases.delete(undefined);
  bases.delete(current);
  const hash = fileContentHash(current);
  if (observed?.contentHash && observed.content === undefined && observed.contentHash !== hash) {
    return conflict(state, filePath, 'stale', `${label} 已变化，请重新读取目标区域。`, hash);
  }
  const apply = (text: string): ReturnType<typeof applyTextEdits> => operation.type === 'edit'
    ? applyTextEdits(text, operation.request, label)
    : applyPatchHunks(text, operation.chunks, label, bases.size > 0);
  const updated = apply(current);
  // A stale request must still describe the same exact changes on both
  // versions. A fresh match alone could point at another occurrence.
  for (const base of bases) {
    if (typeof base !== 'string') return conflict(state, filePath, 'target_exists', `文件已存在：${label}`, hash);
    const intended = apply(base);
    if (intended.ok && intended.content === current) return current;
    if (!intended.ok || !updated.ok || mergeFileChange(base, intended.content, current) !== updated.content) {
      return conflict(state, filePath, 'overlap', `${label} 的目标区域已变化或无法唯一匹配，请重新读取后修改。`, hash);
    }
  }
  if (!updated.ok) {
    return conflict(state, filePath, updated.conflict?.reason ?? 'not_found', updated.error, hash, updated.conflict);
  }
  return updated.content;
}

async function calculateChanges(plan: Plan, state: PcLocalFileState): Promise<LocalFileChange[] | Failure> {
  const changes: LocalFileChange[] = [];
  for (const { operation, filePath, moveTo } of plan.targets) {
    const label = formatPath(filePath, state.root);
    // Bind the queued operation to the same canonical targets even if an
    // ancestor or symlink changed while we were waiting.
    if (resolveTarget(operation.path, state, plan.root, operation.type === 'delete') !== filePath
      || (moveTo && operation.type === 'update' && resolveTarget(operation.moveTo, state, plan.root) !== moveTo)) {
      return conflict(state, filePath, 'stale', `File location changed: ${label}`);
    }
    if (moveTo && await inspect(moveTo)) {
      return conflict(state, moveTo, 'target_exists', `目标文件已存在，无法移动到：${formatPath(moveTo, state.root)}`);
    }
    const info = await inspect(filePath);
    const observed = state.reads.get(observationKey(state, filePath, Boolean(info)));
    if (!info) {
      const staleRead = observed && (!observed.missing || (state.samplingStepId && observed.samplingStepId === state.samplingStepId));
      if (staleRead || typeof state.automaticFileBase?.get(filePath) === 'string') {
        return conflict(state, filePath, 'stale', `${label} 在读取后已被删除，不能按旧版本写入。`, null);
      }
      let content: string;
      if (operation.type === 'edit' && operation.request.allowCreate && operation.request.edits[0].old_string === '') {
        content = operation.request.edits[0].new_string;
      } else if ('content' in operation) {
        content = operation.content;
      } else {
        return conflict(state, filePath, 'not_found', `找不到文件，无法${operation.type === 'delete' ? '删除' : '修改'}：${label}`, null);
      }
      changes.push({ action: 'write', filePath, existed: false, previousContent: '', nextContent: content });
      continue;
    }
    if (operation.type === 'add' || observed?.missing) {
      return conflict(state, filePath, 'target_exists', `文件已存在，无法新增：${label}`);
    }
    if (!info.isFile() && !(operation.type === 'delete' && info.isSymbolicLink())) {
      return errorResult(`Path is not a writable file: ${label}`);
    }
    const previousContent = info.isSymbolicLink()
      ? `[symbolic link -> ${await readlink(filePath)}]`
      : operation.type === 'delete'
        ? await readValidatedFileBytes(filePath, state)
        : await readValidatedFileText(filePath, state);
    const previousMode = info.mode & 0o777;
    const source = { filePath, existed: true, previousContent, previousMode };
    if (observed && operation.type !== 'append' && operation.type !== 'write') {
      const changed = observed.contentHash
        ? observed.contentHash !== fileContentHash(previousContent)
        : !sameReadVersion(observed, info);
      if (changed && (operation.type === 'delete' || moveTo || !observed.contentHash)) {
        return conflict(state, filePath, 'stale', `${label} 在上次查看后发生了变化，请重新读取。`, fileContentHash(previousContent));
      }
    }
    if (operation.type === 'delete' || moveTo) {
      changes.push({ ...source, action: 'delete', nextContent: '', symbolicLink: info.isSymbolicLink() });
      if (operation.type === 'delete') continue;
    }
    const current = String(previousContent);
    const nextContent = 'content' in operation
      ? operation.type === 'append' ? current + operation.content : operation.content
      : targetedContent(operation, filePath, current, state);
    if (typeof nextContent !== 'string') return nextContent;
    if (moveTo) {
      changes.push({ action: 'write', filePath: moveTo, existed: false, previousContent: '', nextContent, nextMode: previousMode });
    } else if (nextContent !== current || operation.type === 'write' || operation.type === 'append') {
      changes.push({ ...source, action: 'write', nextContent });
    }
  }
  return changes;
}

function mutationDiffs(
  changes: LocalFileChange[], root: string, name: string, mode: 'applied' | 'preview' | 'partial' = 'applied',
): FileDiff[] {
  return changes.map((change) => {
    const common = { ...change, root, beforeMode: change.previousMode };
    if (change.action === 'delete') return buildDeletedFileDiff(common);
    return buildFileDiff({
      ...common,
      targeted: name !== 'write_file' && mode === 'applied',
      previousContent: mode === 'partial' && name === 'write_file' && change.existed
        ? previewComparablePreviousContent(change.previousContent, change.nextContent) : change.previousContent,
      afterMode: change.nextMode ?? change.previousMode,
    });
  });
}

export async function previewFileMutation(name: string, args: Arguments, state: PcLocalFileState, streaming = false): Promise<FilePreview | null> {
  const partial = streaming && args.complete === false;
  if (partial && (name === 'edit' || name === 'edit_file')) return null;
  const plan = planMutation(name, args, state, !streaming);
  if ('ok' in plan) return null;
  return withWorkspaceFiles(plan.paths, async () => {
    if (plan.incomplete) {
      const fileAccessBase = new Map<string, string>();
      for (const target of plan.paths) fileAccessBase.set(target, await accessVersion(target));
      return { fileAccessBase };
    }
    const changes = await calculateChanges(plan, state);
    if (!Array.isArray(changes) || !changes.length) return null;
    const diff = patchDiffFromDiffs(mutationDiffs(changes, state.root, name, partial ? 'partial' : 'preview'));
    if (streaming) return { diff };
    const integrityToken = await mutationIntegrityToken(changes, state.root);
    const canRebase = name !== 'write_file' && changes.length === plan.paths.length
      && changes.every((change) => change.action === 'write' && (change.existed || name === 'append_file'));
    const fileBase = canRebase
      ? new Map(changes.map((change) => [change.filePath, change.existed ? String(change.previousContent) : null]))
      : undefined;
    return { diff, integrityToken, fileBase };
  }, state.signal);
}

export async function executeFileMutation(name: string, args: Arguments, state: PcLocalFileState) {
  const plan = planMutation(name, args, state);
  if ('ok' in plan) return plan;
  return withWorkspaceFiles(plan.paths, async () => {
    for (const [target, version] of state.fileAccessBase ?? []) {
      if (!plan.paths.includes(target) || await accessVersion(target) !== version) {
        return conflict(state, target, 'preview_changed', 'File changed while waiting for workspace access.');
      }
    }
    const base = state.automaticFileBase;
    if (base && (base.size !== plan.paths.length || plan.paths.some((target) => !base.has(target)))) {
      return conflict(state, plan.paths, 'stale', 'File locations changed after preview.');
    }
    const calculated = await calculateChanges(plan, state);
    const expected = state.expectedMutationIntegrityToken;
    if (expected !== undefined && !base) {
      const actual = Array.isArray(calculated) && calculated.length
        ? await mutationIntegrityToken(calculated, state.root) : null;
      if (actual !== expected) {
        const source = Array.isArray(calculated) && calculated.length === 1 ? calculated[0] : undefined;
        return conflict(state, plan.paths, 'preview_changed',
          'Files changed after the approved preview. Review the updated diff and approve again.',
          source ? fileContentHash(source.previousContent) : undefined, Array.isArray(calculated) ? undefined : calculated);
      }
    }
    if (!Array.isArray(calculated)) return calculated;
    const first = calculated[0];
    if (name === 'write_file' && first?.existed) {
      const error = overwriteObservationError(state, first.filePath, String(first.previousContent));
      if (error) return conflict(state, first.filePath, 'stale', error, fileContentHash(first.previousContent));
    }
    const changes = calculated.filter((change) => !change.existed || change.action === 'delete' || change.previousContent !== change.nextContent);
    if (!changes.length) {
      return okResult('Requested changes already present. No files written.', 'unchanged', { applied: false });
    }
    const diffs = mutationDiffs(changes, state.root, name);
    const diff = patchDiffFromDiffs(diffs);
    try {
      await commitFileChanges(changes, { ...state, expectedMutationIntegrityToken: base ? undefined : expected });
    } catch (error) {
      if (!(error instanceof FileMutationConflict)) throw error;
      return conflict(state, error.filePath, expected && !base ? 'preview_changed' : 'stale', error.message);
    }
    for (const change of changes) {
      state.reads.delete(change.filePath);
      invalidateFileMentionIndex(change.filePath);
    }
    const verb = name === 'apply_patch' ? 'patched' : !first.existed ? 'created'
      : name === 'append_file' ? 'appended' : name === 'delete_file' ? 'deleted' : name === 'write_file' ? 'wrote' : 'edited';
    const display = `${verb} ${diffs.length === 1 ? diffs[0].path : diffs.length + ' files'}`;
    const message = name === 'apply_patch'
      ? `Successfully applied patch to ${changes.length} file${changes.length === 1 ? '' : 's'}.`
      : `Successfully ${display}.`;
    // Whole-file writes already include the entire new content in their arguments.
    const receipt = formatFileMutationReceipt(diffs, name === 'edit' || name === 'edit_file' || name === 'apply_patch');
    return okResult(`${message}\n${receipt}`, display, { diff });
  }, state.signal);
}

export const applyLocalPatch = (args: Arguments, state: PcLocalFileState) => executeFileMutation('apply_patch', args, state);
export const writeLocalFile = (args: Arguments, state: PcLocalFileState) => executeFileMutation('write_file', args, state);
export const appendLocalFile = (args: Arguments, state: PcLocalFileState) => executeFileMutation('append_file', args, state);
export const deleteLocalFile = (args: Arguments, state: PcLocalFileState) => executeFileMutation('delete_file', args, state);
export const editLocalFile = (args: Arguments, state: PcLocalFileState) => executeFileMutation('edit', args, state);
