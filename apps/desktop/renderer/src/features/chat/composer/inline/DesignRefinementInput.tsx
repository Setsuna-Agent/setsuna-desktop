import type { MessagePatch, RuntimeConfiguredModelReference, RuntimeConfigState, RuntimeThread } from '@setsuna-desktop/contracts';
import { Button } from '@setsuna-desktop/renderer-ui';
import { Layers2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { DesignRefinementInputProps } from '../../../../composition/design/DesignFeatureBoundary.js';
import { useI18n } from '../../../../shared/i18n/I18nProvider.js';
import { chatThreadModelSelection } from '../../chatModelSelection.js';
import { ChatModelPicker } from '../ChatModelPicker.js';
import { createChatComposerModelCapabilities, normalizeChatThinkingSelection, type ChatThinkingSelection } from '../chatComposerModeState.js';
import type { ChatComposerSendOptions } from '../chatComposerSendOptions.js';
import { readChatModelThinkingSelection, writeChatThinkingPreference } from '../chatThinkingPreferences.js';
import { ChatSubmitIcon } from '../editor/ChatSubmitIcon.js';
import { InlineChatInput } from './InlineChatInput.js';
import type { InlineChatInputSources } from './useInlineChatInput.js';

type Props = DesignRefinementInputProps & InlineChatInputSources & {
  config: RuntimeConfigState | null;
  currentThread: RuntimeThread | null;
  defaults: ChatComposerSendOptions;
};

export function DesignRefinementInput({ config, currentThread, defaults, busy, allowVariants, onCancel, onSubmit, ...sources }: Props) {
  const { t } = useI18n();
  // The canvas opens a new conversation. Keep its choices local until the turn is accepted.
  const [override, setOverride] = useState<RuntimeConfiguredModelReference>();
  const [thinking, setThinking] = useState<ChatThinkingSelection>();
  const { provider, model, reference, fallbackModelCode } = chatThreadModelSelection(config, currentThread, override ?? defaults.modelSelection);
  const capabilities = useMemo(() => createChatComposerModelCapabilities(provider, model), [provider, model]);
  const initialThinking = useMemo(() => override ? readChatModelThinkingSelection(capabilities)
    : { enabled: defaults.thinking === true, effort: defaults.thinkingEffort ?? '' }, [capabilities, override, defaults]);
  const selection = normalizeChatThinkingSelection(thinking ?? initialThinking, capabilities.thinking);

  function selectModel(providerId: string, modelId: string) {
    if (reference?.providerId === providerId && reference.modelId === modelId) return;
    setOverride({ providerId, modelId });
    setThinking(undefined);
  }

  async function send(patch: MessagePatch, variants: boolean) {
    const accepted = await onSubmit({
      ...patch, modelSelection: reference ?? undefined,
      thinking: selection.enabled, thinkingEffort: selection.enabled && selection.effort ? selection.effort : undefined,
    }, variants);
    // The next composer and message retries both read the model preference. Only commit an explicit choice.
    if (accepted && thinking && capabilities.preferenceKey) writeChatThinkingPreference(capabilities.preferenceKey, selection);
    return accepted;
  }

  const instruction = t('feature.design.review.instruction');
  const apply = t('feature.design.review.apply');
  const variants = t('feature.design.review.variants');
  return <div className="chat-design-refinement">
    <InlineChatInput {...sources} threadId={null} label={instruction} placeholder={instruction} submitLabel={apply}
      submitting={busy} preserveWhitespace cancelOnEscape onCancel={onCancel} onSubmit={patch => send(patch, false)}
      renderActions={({ disabled, canSubmit, submit }) => <>
        {allowVariants && <Button size="small" variant="ghost" className="chat-design-refinement__variants" icon={<Layers2 size={15} />}
          title={variants} aria-label={variants} disabled={disabled} onClick={() => void submit(patch => send(patch, true))}>
          <span>{variants}</span>
        </Button>}
        <ChatModelPicker config={config} provider={provider} model={model} fallbackModelCode={fallbackModelCode} disabled={disabled}
          onSelect={selectModel}
          thinkingControl={{
            ...selection, config: capabilities.thinking, disabled,
            onEffortChange: effort => setThinking(current => ({ ...(current ?? selection), effort })),
            onEnabledChange: enabled => setThinking(current => ({ ...(current ?? selection), enabled })),
          }} />
        <Button variant="primary" className="chat-prompt__submit" aria-label={apply} title={apply} disabled={!canSubmit}
          onClick={() => void submit()}><ChatSubmitIcon action="send" /></Button>
      </>} />
  </div>;
}
