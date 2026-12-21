import { createHash } from 'node:crypto';
import type { ModelDiagnostic, ModelRequest } from '@setsuna-desktop/contracts';
import type { ModelProviderRuntimeConfig } from '../contracts/index.js';

type Prefix = {
  model: string;
  tools: string;
  system: string;
  items: string[];
  fragments: Array<{ source: string; hash: string }>;
};

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value ?? null)).digest('base64url');
}

// Pi moves the breakpoint to the newest block and wraps a plain string in a text
// block to do so. Compare the underlying content without touching nested tool inputs.
function anthropicItemDigest(item: Record<string, unknown>): string {
  if (!Array.isArray(item?.content)) return digest(item);
  const blocks = item.content.map(({ cache_control: _marker, ...block }) => block);
  const [only] = blocks;
  const plain = blocks.length === 1 && only.type === 'text' && Object.keys(only).length === 2;
  return digest({ ...item, content: plain ? only.text : blocks });
}

/** Compare actual provider inputs. Keep only bounded digests, never prompt contents or image bytes.
 * Shared item counts are a structural signal, not a provider token/cache estimate. */
export class ModelPrefixDiagnostics {
  private readonly recent = new Map<string, Prefix>();

  compare(request: ModelRequest, provider: ModelProviderRuntimeConfig, payload: unknown): Partial<ModelDiagnostic> | undefined {
    const snapshot = request.stepSnapshot;
    if (!snapshot || !payload || typeof payload !== 'object') return;
    const body = payload as Record<string, unknown>;
    const input = body.input ?? body.messages;
    if (!Array.isArray(input)) return;
    const first = input[0];
    const embedded = first?.role === 'system' || first?.role === 'developer';
    const current: Prefix = {
      model: digest([provider.id, provider.provider, body.model, body.prompt_cache_key, body.reasoning, body.thinking, body.reasoning_effort]),
      tools: digest([body.tools, body.tool_choice]),
      system: digest([body.system, body.instructions, embedded ? first : undefined]),
      items: input.slice(embedded ? 1 : 0).map(provider.provider === 'anthropic' ? anthropicItemDigest : digest),
      fragments: (snapshot.promptManifest ?? []).map(({ source, contentHash }) => ({ source, hash: contentHash })),
    };
    const key = snapshot.threadId;
    const previous = this.recent.get(key);
    this.recent.delete(key);
    if (this.recent.size >= 64) this.recent.delete(this.recent.keys().next().value!);
    this.recent.set(key, current);
    if (!previous) return { prefixChange: 'initial' };

    let shared = 0;
    while (shared < previous.items.length && current.items[shared] === previous.items[shared]) shared++;
    const toolsChanged = previous.tools !== current.tools;
    const sources = new Set([...previous.fragments, ...current.fragments].map(fragment => fragment.source));
    const changes = [...sources].filter(source => {
      const hashes = (prefix: Prefix) => prefix.fragments.filter(item => item.source === source).map(item => item.hash).join(',');
      return hashes(previous) !== hashes(current);
    });
    return {
      toolsChanged, sharedInputItems: shared, previousInputItems: previous.items.length,
      changedPromptSources: changes,
      prefixChange: previous.model !== current.model ? 'model'
        : toolsChanged ? 'tools'
          : previous.system !== current.system ? 'system'
            : shared < previous.items.length ? 'history'
              : shared < current.items.length ? 'append' : 'unchanged',
    };
  }
}
