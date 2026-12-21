import { Button, useToast } from '@setsuna-desktop/renderer-ui';
import { useMemo, useRef, useState } from 'react';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { hasChatMentions } from '../composer/chatComposerSlots.js';
import { ChatSubmitIcon } from '../composer/editor/ChatSubmitIcon.js';

export function AnswerSendButton({ label, text, queued, disabled, onSend }: {
  label: string;
  text: string;
  queued: boolean;
  disabled: boolean;
  onSend(text: string): Promise<boolean>;
}) {
  const toast = useToast();
  const { t } = useI18n();
  const sending = useRef(false);
  const [pending, setPending] = useState(false);
  const hasMentions = useMemo(() => hasChatMentions(text), [text]);
  const action = queued ? t('chat.composer.queue') : t('chat.composer.send');
  return <Button loading={pending} icon={<ChatSubmitIcon action={queued ? 'queue' : 'send'} />}
    title={`${action} · ${text}`} disabled={disabled || hasMentions} onClick={async event => {
      // Lock immediately, before the conversation's pending state reaches the button.
      if (sending.current || event.detail > 1) return;
      sending.current = true;
      setPending(true);
      try {
        await onSend(text);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t('common.unknownError'));
      } finally {
        sending.current = false;
        setPending(false);
      }
    }}>{label}</Button>;
}
