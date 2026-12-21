import { usageRecordMetadata, usageTurnModelKey } from '../contracts/record-metadata.js';
import type {
  ModelProviderKind,
  RuntimeUsageRecord,
} from '@setsuna-desktop/contracts';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  RuntimeUsageBucket,
  RuntimeUsageQuery,
  RuntimeUsageResponse,
  RuntimeUsageSummary,
  UsageProviderDescriptor,
} from '../contracts/index.js';

const DEFAULT_USAGE_LIMIT = 100;
const MAX_USAGE_LIMIT = 1000;
const LEGACY_PROVIDER_KINDS = new Set<ModelProviderKind>(['openai-compatible', 'openai-responses', 'anthropic']);

type UsageProvider = Pick<UsageProviderDescriptor, 'id' | 'name' | 'provider' | 'models'>;

export class FileUsageStore {
  private readonly usagePath: string;

  constructor(
    dataDir: string,
    private readonly id: (prefix: string) => string,
  ) {
    this.usagePath = path.join(dataDir, 'usage.jsonl');
  }

  async recordUsage(input: Omit<RuntimeUsageRecord, 'id'>): Promise<RuntimeUsageRecord> {
    const record = normalizeRecord({
      id: this.id('usage'),
      // 新写入默认代表一次采样；聚合多次采样的调用方必须提供实际次数。
      requestCount: 1,
      ...input,
    });
    await mkdir(path.dirname(this.usagePath), { recursive: true });
    await appendFile(this.usagePath, `${JSON.stringify(record)}\n`, 'utf8');
    return record;
  }

  async getUsage(
    query: RuntimeUsageQuery = {},
    providers: readonly UsageProvider[] = [],
  ): Promise<RuntimeUsageResponse> {
    const storedRecords = await this.readRecords();
    const allRecords = providers.length ? resolveLegacyProviders(storedRecords, providers) : storedRecords;
    const from = timestampBoundary(query.from);
    const to = timestampBoundary(query.to);
    // 厂商/模型筛选复用分桶 key，保证筛选项与分布卡片口径一致（含旧记录修正后的厂商名）。
    const filtered = allRecords.filter((record) => (
      (!query.threadId || record.threadId === query.threadId)
      && (!query.provider || usageProviderKey(record) === query.provider)
      && (!query.model || usageModelKey(record) === query.model)
      && isWithinTimeRange(record.createdAt, from, to)
    ));
    const limit = clampLimit(query.limit);
    const offset = clampOffset(query.offset);
    return {
      records: filtered.slice(offset, offset + limit),
      summary: {
        ...summarizeUsage(filtered),
        // Reconciliation must use the complete ledger, independently of the details page.
        ...(query.threadId ? { byTurnModel: bucket(
          filtered.filter((record) => !record.source || record.source === 'conversation' || record.source === 'compaction'),
          (record) => usageTurnModelKey(record.turnId, record),
        ) } : {}),
      },
    };
  }

  private async readRecords(): Promise<RuntimeUsageRecord[]> {
    try {
      const text = await readFile(this.usagePath, 'utf8');
      return text
        .split('\n')
        .map((line) => parseJsonLine<RuntimeUsageRecord>(line))
        .filter((record): record is RuntimeUsageRecord => Boolean(record?.id && record.threadId && record.turnId))
        .map(normalizeRecord)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch {
      return [];
    }
  }
}

function parseJsonLine<T>(line: string): T | null {
  if (!line.trim()) return null;
  try {
    return JSON.parse(line) as T;
  } catch {
    return null;
  }
}

/**
 * 早期用量记录会把传输协议保存在 `provider` 中。当模型能够明确对应关系时，
 * 恢复实际配置的供应商。
 */
function resolveLegacyProviders(
  records: RuntimeUsageRecord[],
  providers: readonly UsageProvider[],
): RuntimeUsageRecord[] {
  return records.map((record) => {
    if (record.providerId && !record.provider) {
      const provider = providers.find((item) => item.id === record.providerId);
      return provider ? { ...record, provider: provider.name.trim() || provider.id } : record;
    }
    if (record.providerId || !isLegacyProviderKind(record.provider)) return record;
    const protocolMatches = providers.filter((provider) => provider.provider === record.provider);
    const modelMatches = record.model
      ? protocolMatches.filter((provider) => provider.models.some((model) => model.code === record.model))
      : [];
    const match = modelMatches.length === 1
      ? modelMatches[0]
      : protocolMatches.length === 1
        ? protocolMatches[0]
        : undefined;
    if (!match) return record;
    return {
      ...record,
      providerId: match.id,
      provider: match.name.trim() || match.id,
    };
  });
}

function isLegacyProviderKind(value: string | undefined): value is ModelProviderKind {
  return Boolean(value && LEGACY_PROVIDER_KINDS.has(value as ModelProviderKind));
}

function summarizeUsage(records: RuntimeUsageRecord[]): RuntimeUsageSummary {
  return {
    inputTokens: sum(records, 'inputTokens'),
    cachedInputTokens: sum(records, 'cachedInputTokens'),
    ...(records.some(record => record.cacheWriteTokens !== undefined) ? { cacheWriteTokens: sum(records, 'cacheWriteTokens') } : {}),
    outputTokens: sum(records, 'outputTokens'),
    totalTokens: sum(records, 'totalTokens'),
    recordCount: records.length,
    ...(records.every((record) => record.requestCount !== undefined)
      ? { requestCount: records.reduce((count, record) => count + record.requestCount!, 0) }
      : {}),
    byDay: bucket(records, (record) => localUsageDateKey(record.createdAt)).sort((a, b) => a.key.localeCompare(b.key)),
    byProvider: bucket(records, usageProviderKey),
    byModel: modelBuckets(records),
  };
}

type ProviderContribution = {
  key: string;
  providerId?: string;
  provider?: string;
  totalTokens: number;
  recordCount: number;
  latestCreatedAt: string;
};

function modelBuckets(records: RuntimeUsageRecord[]): RuntimeUsageBucket[] {
  const buckets = bucket(records, usageModelKey);
  const contributionsByModel = new Map<string, Map<string, ProviderContribution>>();

  for (const record of records) {
    const model = usageModelKey(record);
    const contribution = providerContribution(record);
    if (!contribution) continue;
    const contributions = contributionsByModel.get(model) ?? new Map<string, ProviderContribution>();
    const existing = contributions.get(contribution.key);
    contributions.set(contribution.key, existing
      ? {
          ...existing,
          providerId: contribution.latestCreatedAt > existing.latestCreatedAt
            ? contribution.providerId
            : existing.providerId,
          provider: contribution.latestCreatedAt > existing.latestCreatedAt
            ? contribution.provider
            : existing.provider,
          totalTokens: existing.totalTokens + contribution.totalTokens,
          recordCount: existing.recordCount + 1,
          latestCreatedAt: contribution.latestCreatedAt > existing.latestCreatedAt
            ? contribution.latestCreatedAt
            : existing.latestCreatedAt,
        }
      : contribution);
    contributionsByModel.set(model, contributions);
  }

  return buckets.map((usageBucket) => {
    const dominant = dominantProvider(contributionsByModel.get(usageBucket.key));
    if (!dominant) return usageBucket;
    return {
      ...usageBucket,
      ...(dominant.providerId ? { dominantProviderId: dominant.providerId } : {}),
      ...(dominant.provider ? { dominantProvider: dominant.provider } : {}),
    };
  });
}

function usageProviderKey(record: RuntimeUsageRecord): string {
  return nonEmptyString(record.provider)
    ?? nonEmptyString(record.providerId)
    ?? 'unknown';
}

function usageModelKey(record: RuntimeUsageRecord): string {
  return nonEmptyString(record.model) ?? 'unknown';
}

function providerContribution(record: RuntimeUsageRecord): ProviderContribution | undefined {
  const providerId = nonEmptyString(record.providerId);
  const provider = nonEmptyString(record.provider);
  const key = providerId
    ? `id:${providerId}`
    : provider
      ? `name:${provider.toLocaleLowerCase()}`
      : undefined;
  return key
    ? {
        key,
        ...(providerId ? { providerId } : {}),
        ...(provider ? { provider } : {}),
        totalTokens: record.totalTokens ?? 0,
        recordCount: 1,
        latestCreatedAt: record.createdAt,
      }
    : undefined;
}

function dominantProvider(
  contributions: Map<string, ProviderContribution> | undefined,
): ProviderContribution | undefined {
  let dominant: ProviderContribution | undefined;
  for (const contribution of contributions?.values() ?? []) {
    if (
      !dominant
      || contribution.totalTokens > dominant.totalTokens
      || (
        contribution.totalTokens === dominant.totalTokens
        && contribution.recordCount > dominant.recordCount
      )
      || (
        contribution.totalTokens === dominant.totalTokens
        && contribution.recordCount === dominant.recordCount
        && contribution.latestCreatedAt > dominant.latestCreatedAt
      )
    ) {
      dominant = contribution;
    }
  }
  return dominant;
}

function bucket(records: RuntimeUsageRecord[], keyFor: (record: RuntimeUsageRecord) => string | undefined): RuntimeUsageBucket[] {
  type MutableBucket = { -readonly [TKey in keyof RuntimeUsageBucket]: RuntimeUsageBucket[TKey] };
  const buckets = new Map<string, MutableBucket>();
  for (const record of records) {
    const key = keyFor(record);
    if (!key) continue;
    const existing = buckets.get(key) ?? {
      key,
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      recordCount: 0,
    };
    existing.inputTokens += record.inputTokens ?? 0;
    existing.cachedInputTokens += record.cachedInputTokens ?? 0;
    if (record.cacheWriteTokens !== undefined) existing.cacheWriteTokens = (existing.cacheWriteTokens ?? 0) + record.cacheWriteTokens;
    existing.outputTokens += record.outputTokens ?? 0;
    existing.totalTokens += record.totalTokens ?? 0;
    existing.recordCount += 1;
    buckets.set(key, existing);
  }
  return [...buckets.values()].sort((a, b) => b.totalTokens - a.totalTokens || a.key.localeCompare(b.key));
}

function sum(records: RuntimeUsageRecord[], key: 'inputTokens' | 'cachedInputTokens' | 'cacheWriteTokens' | 'outputTokens' | 'totalTokens'): number {
  return records.reduce((total, record) => total + (record[key] ?? 0), 0);
}

function normalizeRecord(record: RuntimeUsageRecord): RuntimeUsageRecord {
  return {
    ...record,
    ...usageRecordMetadata(record),
    inputTokens: numberValue(record.inputTokens),
    cachedInputTokens: numberValue(record.cachedInputTokens),
    cacheWriteTokens: numberValue(record.cacheWriteTokens),
    outputTokens: numberValue(record.outputTokens),
    totalTokens: numberValue(record.totalTokens),
    requestCount: Number.isSafeInteger(record.requestCount) && record.requestCount! >= 0
      ? record.requestCount
      : undefined,
  };
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function localUsageDateKey(value: string): string | undefined {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function clampLimit(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_USAGE_LIMIT;
  return Math.max(1, Math.min(MAX_USAGE_LIMIT, Math.floor(value)));
}

function clampOffset(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

function timestampBoundary(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? undefined : timestamp;
}

function isWithinTimeRange(
  createdAt: string,
  from: number | undefined,
  to: number | undefined,
): boolean {
  if (from === undefined && to === undefined) return true;
  const timestamp = Date.parse(createdAt);
  if (Number.isNaN(timestamp)) return false;
  return (from === undefined || timestamp >= from) && (to === undefined || timestamp < to);
}
