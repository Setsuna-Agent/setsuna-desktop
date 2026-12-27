import type {
  ProviderModelConfig,
  RuntimeConfiguredModelReference,
  RuntimeConfigState,
  RuntimeProviderMetadataSource,
  RuntimeThread,
  RuntimeThreadModelBinding,
} from '@setsuna-desktop/contracts';

export type RuntimeResolvedTurnModel = {
  binding: RuntimeThreadModelBinding;
  model: ProviderModelConfig;
};

export type TurnModelSelection = {
  binding?: RuntimeThreadModelBinding;
  legacySource?: RuntimeProviderMetadataSource;
};

/** Select from the complete store projection. A steer uses the running model even after a switch. */
export function selectTurnModel(thread: Readonly<RuntimeThread>, scope: 'active' | 'next'): TurnModelSelection {
  const active = scope === 'active' && thread.activeTurnId
    ? thread.turns?.find(turn => turn.id === thread.activeTurnId && turn.status === 'in_progress')
    : undefined;
  const binding = active?.modelBinding ?? thread.modelBinding;
  return binding ? { binding } : { legacySource: legacyModelSource(thread) };
}

/**
 * Returns the model currently selected for a thread. Legacy threads are inferred from their first
 * conversation-model response, so callers must pass the complete thread projection rather than
 * a paginated message window.
 */
export function effectiveRuntimeThreadModelBinding(
  config: RuntimeConfigState | null | undefined,
  thread: RuntimeThread,
): RuntimeThreadModelBinding | undefined {
  const { binding, legacySource } = selectTurnModel(thread, 'next');
  return binding ? { ...binding } : resolveLegacyModel(config, legacySource)?.binding;
}

/**
 * Resolves the conversation model once, before a turn starts. An explicit request selects that
 * new turn, while an already-running turn keeps its own snapshot across every sampling step.
 */
export function resolveRuntimeTurnModel(
  config: RuntimeConfigState | null | undefined,
  thread: RuntimeThread,
  requested?: RuntimeConfiguredModelReference,
): RuntimeResolvedTurnModel | undefined {
  if (requested) return resolveRuntimeModelReference(config, requested);

  return resolveTurnModelSelection(config, selectTurnModel(thread, 'active'));
}

/** Resolves a queued/future turn without inheriting the currently running turn snapshot. */
export function resolveRuntimeNextTurnModel(
  config: RuntimeConfigState | null | undefined,
  thread: RuntimeThread,
  requested?: RuntimeConfiguredModelReference,
): RuntimeResolvedTurnModel | undefined {
  if (requested) return resolveRuntimeModelReference(config, requested);
  return resolveTurnModelSelection(config, selectTurnModel(thread, 'next'));
}

export function resolveTurnModelSelection(
  config: RuntimeConfigState | null | undefined,
  selection: TurnModelSelection,
): RuntimeResolvedTurnModel | undefined {
  if (selection.binding) return resolveBinding(config, selection.binding);

  const inferred = resolveLegacyModel(config, selection.legacySource);
  if (inferred) return inferred;

  const activeProviderId = config?.activeProviderId?.trim();
  // A configured active id is authoritative. Falling through to another provider can accidentally
  // promote a provider that exists only for a background task into the conversation model.
  const provider = activeProviderId
    ? config?.providers.find((item) => item.id === activeProviderId && item.enabled)
    : config?.providers.find((item) => item.enabled);
  const model = provider?.models.find((item) => item.enabled) ?? provider?.models[0];
  return provider && model ? resolved(provider.id, model) : undefined;
}

function resolveBinding(
  config: RuntimeConfigState | null | undefined,
  binding: RuntimeThreadModelBinding,
): RuntimeResolvedTurnModel {
  const provider = config?.providers.find((item) => item.id === binding.providerId && item.enabled);
  const model = provider?.models.find((item) => (
    item.id === binding.modelId && item.code.trim() === binding.modelCode
  ));
  if (!provider || !model) {
    throw new Error(`The model bound to this conversation is no longer available: ${binding.modelCode}`);
  }
  return { binding: { ...binding }, model };
}

export function resolveRuntimeModelReference(
  config: RuntimeConfigState | null | undefined,
  reference: RuntimeConfiguredModelReference,
): RuntimeResolvedTurnModel {
  const provider = config?.providers.find((item) => item.id === reference.providerId && item.enabled);
  const model = provider?.models.find((item) => item.id === reference.modelId);
  if (!provider || !model) throw new Error('The selected model is no longer available.');
  return resolved(provider.id, model);
}

function legacyModelSource(thread: Readonly<RuntimeThread>): RuntimeProviderMetadataSource | undefined {
  const nonConversationTurnIds = new Set(
    (thread.turns ?? [])
      .filter((turn) => turn.taskKind === 'review' || turn.taskKind === 'compact' || turn.taskKind === 'user_shell')
      .map((turn) => turn.id),
  );
  return thread.messages.find((message) => (
    message.role === 'assistant'
    && !message.contextCompaction
    && !message.reviewMode
    && !nonConversationTurnIds.has(message.turnId ?? '')
    && message.providerMetadata?.source
  ))?.providerMetadata?.source;
}

export function resolveLegacyModel(
  config: RuntimeConfigState | null | undefined,
  source: RuntimeProviderMetadataSource | undefined,
): RuntimeResolvedTurnModel | undefined {
  if (!source) return undefined;

  const provider = config?.providers.find((item) => (
    item.id === source.providerId
    && item.provider === source.providerKind
    && item.enabled
  ));
  const model = provider?.models.find((item) => item.code.trim() === source.model.trim());
  return provider && model ? resolved(provider.id, model) : undefined;
}

function resolved(providerId: string, model: ProviderModelConfig): RuntimeResolvedTurnModel {
  return {
    binding: {
      providerId,
      modelId: model.id,
      modelCode: model.code.trim(),
    },
    model,
  };
}
