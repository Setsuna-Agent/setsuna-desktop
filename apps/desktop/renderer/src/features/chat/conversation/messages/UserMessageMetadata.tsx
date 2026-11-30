import type { RuntimeMessage } from '@setsuna-desktop/contracts';
import { Goal, MessageSquare, Users } from 'lucide-react';
import { useI18n } from '../../../../shared/i18n/I18nProvider.js';

export function UserMessageMetadata({ message }: { message: Pick<RuntimeMessage, 'inputKind' | 'threadMessage'> }) {
  const { t } = useI18n();
  const source = message.threadMessage?.from;
  const kind = message.inputKind;
  if (!source && kind !== 'goal' && kind !== 'subagent_task') return null;

  const goal = !source && kind === 'goal';
  const Icon = source ? MessageSquare : goal ? Goal : Users;
  const label = source
    ? t('chat.message.fromThread', { title: source.title || source.id })
    : t(goal ? 'chat.message.kind.goal' : 'chat.message.kind.subagentTask');
  return (
    <span className={`chat-user-message-kind${goal ? ' chat-user-message-kind--goal' : ''}`}>
      <Icon size={13} strokeWidth={1.9} aria-hidden="true" />
      <span title={source ? label : undefined}>{label}</span>
    </span>
  );
}
