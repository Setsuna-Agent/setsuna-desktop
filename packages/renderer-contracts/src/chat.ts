import type { RuntimeCodec } from '@setsuna-desktop/feature-core/codec';
import type { RuntimePluginReference } from '@setsuna-desktop/contracts';
import {
  defineChainRendererSlot,
  defineListRendererSlot,
  defineSingleRendererSlot,
} from '@setsuna-desktop/feature-core/renderer';
import type {
  RendererTranslate,
  RendererUiRegistrar,
} from '@setsuna-desktop/feature-core/renderer';
import type { Disposer } from '@setsuna-desktop/feature-core/scope';
import type { ComponentType } from 'react';
import type { ReactNode } from 'react';

export type ChatAnswerSource = { threadId: string; turnId?: string; messageId: string };
export type ChatAnswerService = {
  format: string;
  View: ComponentType<ChatAnswerProps>;
  snapshot(source: ChatAnswerSource | undefined, code: string): Promise<{ content: ReactNode; styles: string } | null>;
};

export type ChatAnswerProps = {
  threadId?: string; turnId?: string; messageId: string; surface: string;
  blockId: string; code: string; closed: boolean; finished: boolean; locale: string; mode: 'light' | 'dark';
  fallback: ReactNode;
  readOnly?: boolean;
  renderCompose?(label: string, text: string, disabled: boolean): ReactNode;
  renderSendMessage?(label: string, text: string, disabled: boolean): ReactNode;
  renderImage(...ids: string[]): ReactNode;
};

/** Thinking defaults supplied by the conversation's owning feature. */
export type ChatThinkingSelection = { effort: string; enabled: boolean };

/** A committed navigation request can revisit a turn even when its thread is already open. */
export type ChatTurnNavigationRequest = Readonly<{
  requestId: number;
  threadId: string;
  turnId: string;
}>;

export type ChatSurfaceSlotProps = Readonly<{
  /** Distinguishes the primary conversation from side/subagent surfaces. */
  surfaceInstanceId: string;
  renderDefault(): ReactNode;
}>;

export const chatConversationSlot = defineSingleRendererSlot<ChatSurfaceSlotProps>({
  id: 'renderer.chat.conversation',
  scope: 'thread',
  userConfigurable: true,
});

export const chatComposerSlot = defineSingleRendererSlot<ChatSurfaceSlotProps>({
  id: 'renderer.chat.composer',
  scope: 'thread',
  userConfigurable: true,
});

export const chatDetailsSlot = defineSingleRendererSlot<ChatSurfaceSlotProps>({
  id: 'renderer.chat.details',
  scope: 'thread',
  userConfigurable: true,
});

export type ChatComposerActiveTurn = Readonly<{
  startedAt?: string;
  taskKind?: string;
}>;

export type ChatComposerStatusSlotProps = Readonly<{
  activeTurn?: ChatComposerActiveTurn;
  threadId: string;
  translate: RendererTranslate;
}>;

export const chatComposerStatusSlot = defineListRendererSlot<ChatComposerStatusSlotProps>({
  id: 'renderer.chat.composer.status',
  scope: 'thread',
  userConfigurable: true,
});

export type ChatToolResultViewProps<TPayload> = Readonly<{
  payload: TPayload;
  plugin?: RuntimePluginReference;
  threadId: string | null;
  translate: RendererTranslate;
}>;

export type ChatToolResultGroupPreviewProps<TPayload> = Readonly<{
  payloads: readonly TPayload[];
}>;

export type ChatToolResultPlacement =
  /** Keep the result inside its ordinary tool-run surface. */
  | 'inline'
  /** Render the result at its persisted tool-run position between assistant text segments. */
  | 'assistant-timeline'
  /** Collect the result after the assistant turn has completed and render it at the end. */
  | 'assistant-tail';

export type ChatToolResultRegistration<TPayload> = Readonly<{
  id: string;
  resultKind: `${string}.${string}`;
  major: number;
  payload: RuntimeCodec<TPayload>;
  sourceToolNames?: readonly string[];
  /** Reject matching data that was not emitted by a verified Plugin tool run. */
  pluginSource?: 'required';
  legacy?: Readonly<{
    matches(value: unknown): boolean;
    payload: RuntimeCodec<TPayload>;
  }>;
  identity?: (payload: TPayload) => string | null;
  presentation?: 'details' | 'replace';
  placement?: ChatToolResultPlacement;
  workHistoryPresentation?: 'persistent';
  /** Leading preview for a collapsed group of results from this contribution. */
  groupPreview?: ComponentType<ChatToolResultGroupPreviewProps<TPayload>>;
  render: ComponentType<ChatToolResultViewProps<TPayload>>;
}>;

export type ErasedChatToolResultRegistration = Readonly<{
  id: string;
  resultKind: `${string}.${string}`;
  major: number;
  payload: RuntimeCodec<unknown>;
  sourceToolNames?: readonly string[];
  pluginSource?: 'required';
  legacy?: Readonly<{
    matches(value: unknown): boolean;
    payload: RuntimeCodec<unknown>;
  }>;
  identity?: (payload: unknown) => string | null;
  presentation?: 'details' | 'replace';
  placement?: ChatToolResultPlacement;
  workHistoryPresentation?: 'persistent';
  groupPreview?: ComponentType<ChatToolResultGroupPreviewProps<unknown>>;
  render: ComponentType<ChatToolResultViewProps<unknown>>;
}>;

export type ChatToolResultResolverInput = Readonly<{
  toolName?: string;
  plugin?: RuntimePluginReference;
  value: unknown;
}>;

export type ResolvedChatToolResult = Readonly<{
  contribution: ErasedChatToolResultRegistration;
  featureId: string;
  payload: unknown;
}>;

export const chatToolResultResolverSlot = defineChainRendererSlot<
  ChatToolResultResolverInput,
  ResolvedChatToolResult | null
>({
  id: 'renderer.chat.tool-result.resolve',
  scope: 'thread',
});

export function registerChatToolResult<TPayload>(
  ui: RendererUiRegistrar,
  contribution: ChatToolResultRegistration<TPayload>,
): Disposer {
  validateToolResultContribution(contribution);
  const erased = eraseToolResultContribution(contribution);
  const featureId = ui.owner.featureId ?? ui.owner.pluginId;
  return ui.chain(chatToolResultResolverSlot, {
    id: `tool-result.${contribution.resultKind}.v${contribution.major}`,
    select: ({ plugin, toolName, value }) => {
      const envelope = toolResultEnvelope(value);
      if (envelope) {
        if (
          envelope.resultKind !== erased.resultKind
          || envelope.resultMajor !== erased.major
          || !matchesToolResultSource(erased, toolName, plugin)
        ) return null;
        try {
          return resolvedToolResult(featureId, erased, erased.payload.parse(envelope.payload));
        } catch {
          console.warn(`[feature-tool-result] Invalid payload for ${erased.resultKind}@${erased.major}.`);
          return null;
        }
      }
      if (!matchesToolResultSource(erased, toolName, plugin)) return null;
      const legacy = erased.legacy;
      if (!legacy || !legacy.matches(value)) return null;
      try {
        return resolvedToolResult(featureId, erased, legacy.payload.parse(value));
      } catch {
        console.warn(`[feature-tool-result] Invalid legacy payload for ${erased.id}.`);
        return null;
      }
    },
  });
}

function validateToolResultContribution<TPayload>(
  contribution: ChatToolResultRegistration<TPayload>,
): void {
  const identityPattern = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)+$/u;
  if (!identityPattern.test(contribution.id) || !identityPattern.test(contribution.resultKind)) {
    throw new Error('Tool result contribution identifiers must be stable dotted identifiers.');
  }
  if (!Number.isSafeInteger(contribution.major) || contribution.major < 1) {
    throw new Error('Tool result contribution major must be a positive integer.');
  }
  if (contribution.sourceToolNames && (
    contribution.sourceToolNames.length === 0
    || contribution.sourceToolNames.some((name) => typeof name !== 'string' || !name.trim())
  )) {
    throw new Error('Tool result source tool names must be non-empty strings.');
  }
}

function eraseToolResultContribution<TPayload>(
  contribution: ChatToolResultRegistration<TPayload>,
): ErasedChatToolResultRegistration {
  const { groupPreview, identity, legacy, sourceToolNames, ...base } = contribution;
  return Object.freeze({
    ...base,
    ...(sourceToolNames ? { sourceToolNames: Object.freeze([...sourceToolNames]) } : {}),
    payload: Object.freeze({ parse: (value: unknown) => contribution.payload.parse(value) as unknown }),
    ...(identity ? { identity: (payload: unknown) => identity(payload as TPayload) } : {}),
    ...(groupPreview ? { groupPreview: groupPreview as ComponentType<ChatToolResultGroupPreviewProps<unknown>> } : {}),
    ...(legacy ? {
      legacy: Object.freeze({
        matches: legacy.matches,
        payload: Object.freeze({ parse: (value: unknown) => legacy.payload.parse(value) as unknown }),
      }),
    } : {}),
    render: contribution.render as ComponentType<ChatToolResultViewProps<unknown>>,
  });
}

function matchesToolResultSource(
  contribution: ErasedChatToolResultRegistration,
  toolName: string | undefined,
  plugin: RuntimePluginReference | undefined,
): boolean {
  if (contribution.pluginSource === 'required' && !plugin) return false;
  return !contribution.sourceToolNames || Boolean(toolName && contribution.sourceToolNames.includes(toolName));
}

function resolvedToolResult(
  featureId: string,
  contribution: ErasedChatToolResultRegistration,
  payload: unknown,
): ResolvedChatToolResult {
  return Object.freeze({ contribution, featureId, payload });
}

function toolResultEnvelope(value: unknown): Readonly<{
  resultKind: `${string}.${string}`;
  resultMajor: number;
  payload: unknown;
}> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.resultKind !== 'string'
    || !/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)+$/u.test(record.resultKind)
    || !Number.isSafeInteger(record.resultMajor)
    || (record.resultMajor as number) < 1
    || !('payload' in record)
  ) return null;
  return {
    resultKind: record.resultKind as `${string}.${string}`,
    resultMajor: record.resultMajor as number,
    payload: record.payload,
  };
}
