import type {
  ModelRequest,
  RuntimeConfigState,
  RuntimeTaskModelId,
} from '@setsuna-desktop/contracts';

export type RuntimeTaskModelRequest = Pick<ModelRequest, 'model' | 'providerId'>;

export function configuredTaskModel(config: RuntimeConfigState | null | undefined, taskId: RuntimeTaskModelId) {
  const reference = config?.taskModels?.[taskId];
  if (!reference) return undefined;
  const provider = config?.providers.find((item) => item.enabled && item.id === reference.providerId);
  const model = provider?.models.find((item) => item.id === reference.modelId && item.code.trim());
  if (!provider || !model) return undefined;
  return {
    providerId: provider.id, model: model.code.trim(),
    contextWindowTokens: model.contextWindowTokens, maxOutputTokens: model.maxOutputTokens,
  };
}

export function runtimeTaskModelRequest(
  config: RuntimeConfigState | null | undefined,
  taskId: RuntimeTaskModelId,
  fallbackModel: string,
  fallbackRequest?: RuntimeTaskModelRequest,
): RuntimeTaskModelRequest {
  const selected = configuredTaskModel(config, taskId);
  return selected ? { model: selected.model, providerId: selected.providerId } : fallbackRequest ?? { model: fallbackModel };
}
