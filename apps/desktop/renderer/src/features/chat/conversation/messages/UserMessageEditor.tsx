import type { MessagePatch, RuntimeMessage } from '@setsuna-desktop/contracts';
import { useI18n } from '../../../../shared/i18n/I18nProvider.js';
import { InlineChatInput } from '../../composer/inline/InlineChatInput.js';
import type { InlineChatInputSources } from '../../composer/inline/useInlineChatInput.js';
import { useChatThreadId } from '../ChatThreadProvider.js';

export type UserMessageEditorStateProps = {
  message: RuntimeMessage;
  disabled: boolean;
  submitting: boolean;
  onCancel(): void;
  onSubmit(input: MessagePatch): Promise<boolean>;
};

export type UserMessageEditorProps = UserMessageEditorStateProps & InlineChatInputSources;

export function UserMessageEditor(props: UserMessageEditorProps) {
  const { t } = useI18n();
  const threadId = useChatThreadId();
  return (
    <article className="chat-bubble-item chat-bubble-item--user" data-message-id={props.message.id}>
      <InlineChatInput {...props} label={t('chat.message.edit')} submitLabel={t('chat.composer.send')} threadId={threadId} />
    </article>
  );
}
