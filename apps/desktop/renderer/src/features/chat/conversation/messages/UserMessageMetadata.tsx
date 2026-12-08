import type { RuntimeMessage } from '@setsuna-desktop/contracts';
import { Clock3, Goal, MessageSquare, Users } from 'lucide-react';
import { useI18n } from '../../../../shared/i18n/I18nProvider.js';

export function UserMessageMetadata({ message }: { message: Pick<RuntimeMessage, 'automationTask' | 'inputKind' | 'threadMessage'> }) {
  const { t } = useI18n();
  const source = message.threadMessage?.from;
  const automationTask = message.automationTask;
  const kind = message.inputKind;
  if (!source && !automationTask && kind !== 'goal' && kind !== 'subagent_task') return null;

  const goal = !source && !automationTask && kind === 'goal';
  const Icon = source ? MessageSquare : automationTask ? Clock3 : goal ? Goal : Users;
  const label = source
    ? t('chat.message.fromThread', { title: source.title || source.id })
    : automationTask
      ? t('chat.message.fromAutomation', { title: automationTask.title || automationTask.id })
      : t(goal ? 'chat.message.kind.goal' : 'chat.message.kind.subagentTask');
  const showTooltip = Boolean(source || automationTask);
  return (
    <span className={`chat-user-message-kind${goal ? ' chat-user-message-kind--goal' : ''}`}>
      <Icon size={13} strokeWidth={1.9} aria-hidden="true" />
      <span title={showTooltip ? label : undefined}>{label}</span>
    </span>
  );
}
