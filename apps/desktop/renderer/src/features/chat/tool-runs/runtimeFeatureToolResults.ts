import type { RuntimeToolRun } from '@setsuna-desktop/contracts';
import {
  chatToolResultResolverSlot,
  type ResolvedChatToolResult,
} from '@setsuna-desktop/renderer-contracts/chat';
import { useRendererRootChainResolver } from '../../../kernel/renderer-plugins/RendererKernelProvider.js';
import { useCallback } from 'react';

export type RuntimeFeatureToolResult = Readonly<{
  result: ResolvedChatToolResult;
  runId: string;
  plugin?: RuntimeToolRun['plugin'];
}>;

export function resolveRuntimeFeatureToolResult(
  resolve: RuntimeFeatureToolResultResolver,
  run: RuntimeToolRun,
): ResolvedChatToolResult | null {
  return resolve(run);
}

export type RuntimeFeatureToolResultResolver = (
  run: RuntimeToolRun,
) => ResolvedChatToolResult | null;

export function useRuntimeFeatureToolResultResolver(): RuntimeFeatureToolResultResolver {
  const resolve = useRendererRootChainResolver(chatToolResultResolverSlot);
  return useCallback(
    (run: RuntimeToolRun) => resolve({ plugin: run.plugin, toolName: run.name, value: run.data }),
    [resolve],
  );
}

/** The first preview in a collapsed group receives only successful results from its own contribution. */
export function collapsedFeatureToolGroupPreview(
  resolve: RuntimeFeatureToolResultResolver,
  runs: readonly RuntimeToolRun[],
) {
  let result: ResolvedChatToolResult | null = null;
  const payloads: unknown[] = [];
  for (const run of runs) {
    if (run.status !== 'success') continue;
    const next = resolveRuntimeFeatureToolResult(resolve, run);
    if (!next?.contribution.groupPreview) continue;
    result ??= next;
    if (next.contribution === result.contribution) payloads.push(next.payload);
  }

  const View = result?.contribution.groupPreview;
  return result && View ? { featureId: result.featureId, View, payloads } : null;
}

/** Keeps the latest position and payload when a persistent result republishes the same identity. */
export function assistantTailFeatureToolResults(
  resolve: RuntimeFeatureToolResultResolver,
  runs: readonly RuntimeToolRun[],
): RuntimeFeatureToolResult[] {
  const seenIdentities = new Set<string>();
  const results = [...runs].reverse().flatMap((run) => {
    if (run.status !== 'success') return [];
    const result = resolveRuntimeFeatureToolResult(resolve, run);
    if (result?.contribution.placement !== 'assistant-tail') return [];
    const identity = result.contribution.identity?.(result.payload);
    if (identity) {
      const key = `${result.featureId}\u0000${result.contribution.id}\u0000${identity}`;
      if (seenIdentities.has(key)) return [];
      seenIdentities.add(key);
    }
    return [{ result, runId: run.id, ...(run.plugin ? { plugin: run.plugin } : {}) }];
  });
  return results.reverse();
}
