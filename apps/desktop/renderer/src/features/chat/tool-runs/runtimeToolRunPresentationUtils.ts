import type { RuntimeToolRun } from '@setsuna-desktop/contracts';
import { translate, type Translate } from '../../../shared/i18n/I18nProvider.js';
import { builtinToolNameKey } from '../../../shared/i18n/toolNameMessages.js';
import { isAutomaticApprovalReviewPending } from './runtimeToolRunState.js';

const defaultTranslate: Translate = (key, params) => translate('zh-CN', key, params);

export function recordFromJson(
  value: string | undefined,
): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function stringField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function designRunAction(run: RuntimeToolRun) {
  if (run.plugin || !['design_edit', 'design_inspect', 'design_preview'].includes(run.name)) return;
  const args = recordFromJson(run.argumentsPreview);
  if (run.name !== 'design_edit') {
    if (args.trialId) return run.name === 'design_preview' ? 'toolRun.action.previewTrial' : 'toolRun.action.inspectTrial';
    return;
  }
  if (args.action === 'restoreTrial') return 'toolRun.action.restoreTrial';
  if (args.action === 'discardTrial') return 'toolRun.action.discardTrial';
  if (args.action === 'commitTrial') return 'toolRun.action.commitTrial';
  if (args.dryRun === true || (isRecord(run.data) && run.data.dryRun === true)) return 'toolRun.action.designTrial';
  // Started calls carry the mode in their preview. Older calls can have only a validation receipt.
  if (args.action === undefined) {
    const result = recordFromJson(run.resultPreview);
    if (result.dryRun === true || typeof result.validated === 'boolean') return 'toolRun.action.designTrial';
  }
}

export function readSkillReference(run: RuntimeToolRun) {
  if (run.name !== 'read_skill' || run.plugin) return;
  const data = isRecord(run.data) ? run.data : {};
  // Older completed reads stored the display name only in the result preview.
  const preview = recordFromJson(run.resultPreview);
  const args = recordFromJson(run.argumentsPreview);
  const id = stringField(data.skillId) || stringField(preview.skillId) || stringField(args.skill_id ?? args.skillId);
  if (id) return { id, name: stringField(data.name) || stringField(preview.name) };
}

export function optionalNumber(value: unknown): number | null {
  const numberValue = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim()
      ? Number(value)
      : Number.NaN;
  return Number.isFinite(numberValue) ? Math.max(0, numberValue) : null;
}

export function countTextLines(value: string): number {
  if (!value) return 0;
  const lines = value.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines.length;
}

export function formatPreview(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return trimmed.length > 4000 ? `${trimmed.slice(0, 4000)}\n...` : trimmed;
  }
}

export function compactUrlTarget(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    const path = `${url.pathname}${url.search}`.replace(/\/$/u, '') || '/';
    return `${url.hostname}${path}`;
  } catch {
    return trimmed.replace(/^https?:\/\//iu, '').replace(/\/$/u, '');
  }
}

export function toolRunTarget(run: RuntimeToolRun): string {
  const args = recordFromJson(run.argumentsPreview);
  const url = stringField(args.url ?? args.uri ?? args.href);
  if (url) return compactUrlTarget(url);
  return stringField(
    args.command
      ?? args.cmd
      ?? args.query
      ?? args.path
      ?? args.file_path
      ?? args.target_path
      ?? args.file,
  );
}

export function isWebContentRun(
  run: RuntimeToolRun,
  url = stringField(recordFromJson(run.argumentsPreview).url),
): boolean {
  if (!url) return false;
  return /(^|\s|_|-)fetch(web)?content($|\s|_|-)/iu.test(run.name)
    || ((run.plugin || !builtinToolNameKey(run.name)) && /^https?:\/\//iu.test(url));
}

export function genericToolRunDiagnostic(run: RuntimeToolRun): string {
  if (
    run.status !== 'error'
    && run.status !== 'rejected'
    && run.status !== 'cancelled'
  ) {
    return '';
  }
  return concisePreview(
    run.approvalMessage || run.resultPreview || run.approvalReason || '',
  );
}

export function isPreparingToolRun(run: RuntimeToolRun): boolean {
  return run.status === 'running' && run.phase === 'preparing';
}

export function concisePreview(value: string): string {
  const normalized = formatPreview(value).replace(/\s+/gu, ' ').trim();
  return normalized.length > 600 ? `${normalized.slice(0, 600)}...` : normalized;
}

export function toolDisplayName(name: string, t: Translate = defaultTranslate): string {
  const key = builtinToolNameKey(name);
  if (key) return t(key);
  return name.replace(/^mcp\s+\S+\s+/iu, '').replace(/_/g, ' ').trim() || t('toolRun.tool');
}

export function automaticApprovalReviewTitle(
  run: RuntimeToolRun,
  action: string,
  t: Translate,
): string | null {
  return isAutomaticApprovalReviewPending(run)
    ? t('toolRun.approvalReview.pendingAction', { action })
    : null;
}
