import type { RuntimeMessage, RuntimePromptManifestEntry } from '@setsuna-desktop/contracts';
import { createHash } from 'node:crypto';
import { estimateTextTokens } from './context-compaction.js';

export type RuntimePromptFragment = {
  id: string;
  role: RuntimePromptManifestEntry['role'];
  source: RuntimePromptManifestEntry['source'];
  trust: RuntimePromptManifestEntry['trust'];
  lifecycle: RuntimePromptManifestEntry['lifecycle'];
  content: string;
  sourcePath?: string;
  turnId?: string;
};

type CompileRuntimePromptInput = {
  fragments: RuntimePromptFragment[];
  conversationMessages: RuntimeMessage[];
  placements?: ReadonlyMap<string, string>;
  createdAt: string;
};

export type CompiledRuntimePrompt = {
  messages: RuntimeMessage[];
  manifest: RuntimePromptManifestEntry[];
};

const ROLE_ORDER: Record<RuntimePromptFragment['role'], number> = {
  system: 0,
  developer: 1,
  user: 2,
  assistant: 3,
};

function isVisibleInput(item: RuntimeMessage) {
  return item.role === 'user' && !item.contextCompaction && item.visibility !== 'transcript';
}

/** Anchor transient user context to its first request, never ahead of unrelated history.
 * Only placement metadata survives. Removed memories and revoked Skills disappear immediately. */
export class PromptPlacements {
  private readonly threads = new Map<string, Map<string, string>>();

  resolve(threadId: string, fragments: RuntimePromptFragment[], history: RuntimeMessage[]) {
    const inputs = history.filter(isVisibleInput);
    const latest = inputs.at(-1);
    const placements = new Map<string, string>();
    if (!latest) return placements;
    const previous = this.threads.get(threadId);
    const current = new Map<string, string>();
    const valid = new Set(inputs.map(item => item.id));
    for (const fragment of fragments) {
      if (fragment.role !== 'user' || fragment.lifecycle !== 'turn') continue;
      const key = createHash('sha256').update(fragment.id).update('\0').update(fragment.content).digest('hex');
      const anchor = previous?.get(key);
      const target = anchor && valid.has(anchor) ? anchor : latest.id;
      current.set(key, target);
      placements.set(fragment.id, target);
    }
    this.threads.delete(threadId);
    if (this.threads.size >= 64) this.threads.delete(this.threads.keys().next().value!);
    this.threads.set(threadId, current);
    return placements;
  }
}

/** Keep privileged instructions first and never split a tool call from its results. */
export function compileRuntimePrompt({ fragments, conversationMessages, createdAt, placements }: CompileRuntimePromptInput): CompiledRuntimePrompt {
  const normalized = fragments
    .map((fragment, index) => ({ ...fragment, content: fragment.content.trim(), index }))
    .filter((fragment) => Boolean(fragment.content))
    .sort((left, right) => ROLE_ORDER[left.role] - ROLE_ORDER[right.role] || left.index - right.index);

  const messages: RuntimeMessage[] = [];
  const before = new Map<string, RuntimeMessage[]>();
  const inputs = conversationMessages.filter(isVisibleInput);
  const userIds = new Set(inputs.map(item => item.id));
  for (const fragment of normalized) {
    const item: RuntimeMessage = {
      id: fragment.id, ...(fragment.turnId ? { turnId: fragment.turnId } : {}),
      role: fragment.role, content: fragment.content, createdAt, status: 'complete', visibility: 'model',
    };
    // Compaction may have removed the original anchor since the placement was resolved.
    const preferred = fragment.role === 'user' && placements?.get(fragment.id);
    const anchor = preferred && !userIds.has(preferred) ? inputs.at(-1)?.id : preferred;
    if (anchor) {
      const items = before.get(anchor) ?? [];
      items.push(item);
      before.set(anchor, items);
    } else messages.push(item);
  }
  for (const item of conversationMessages) {
    const context = before.get(item.id);
    if (context) messages.push(...context);
    messages.push(item);
  }
  return {
    messages,
    manifest: normalized.map((fragment) => ({
      id: fragment.id,
      role: fragment.role,
      source: fragment.source,
      trust: fragment.trust,
      lifecycle: fragment.lifecycle,
      estimatedTokens: estimateTextTokens(`${fragment.role}\n${fragment.content}`),
      contentHash: `sha256:${createHash('sha256').update(fragment.content).digest('hex')}`,
      ...(fragment.sourcePath ? { sourcePath: fragment.sourcePath } : {}),
    })),
  };
}
