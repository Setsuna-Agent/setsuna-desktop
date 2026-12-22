import {
  REQUEST_USER_INPUT_TOOL_NAME,
  type RuntimeStructuredInputField,
  type RuntimeToolRun,
  type RuntimeUserInputRequest,
} from '@setsuna-desktop/contracts';
import { MessageBubble } from '@setsuna-desktop/renderer-ui';
import { useI18n, type Translate } from '../../../../shared/i18n/I18nProvider.js';
import { structuredInputChoices } from '../../tool-runs/RuntimeStructuredInputField.js';
import { isRecord } from '../../tool-runs/runtimeToolRunPresentationUtils.js';

type UserInputReplyRun = RuntimeToolRun & { userInput: RuntimeUserInputRequest } & (
  | { status: 'running' }
  | { status: 'success'; data: { action: 'submit'; values: Record<string, unknown> } }
);

export function isUserInputReplyRun(run: RuntimeToolRun): run is UserInputReplyRun {
  if (run.name !== REQUEST_USER_INPUT_TOOL_NAME || !run.userInput) return false;
  // approval.resolved 先于 tool.completed 到达，期间保持原位置，避免临时插入一行工具记录。
  if (run.status === 'running') return true;
  // 超时也会通过审批并带回默认值，只有 submit 才是用户回答。
  return run.status === 'success' && isRecord(run.data) && run.data.action === 'submit' && isRecord(run.data.values);
}

export function ChatUserInputReply({ run }: { run: UserInputReplyRun }) {
  const { t } = useI18n();
  if (run.status === 'running') return null;
  const fields = Object.entries(run.userInput.requestedSchema.properties);
  return (
    <MessageBubble className="chat-user-bubble chat-user-input-reply" align="end" variant="soft" content={
      <dl className="chat-user-message-content">
        {fields.map(([name, field]) => (
          <div key={name} className="chat-user-message-content__text">
            <dt>{field.title || name}</dt>
            <dd>{answerText(field, run.data.values[name], t) || t('toolRun.input.notSelected')}</dd>
          </div>
        ))}
      </dl>
    } />
  );
}

function answerText(field: RuntimeStructuredInputField, value: unknown, t: Translate): string {
  if (typeof value === 'boolean') return t(value ? 'toolRun.input.yes' : 'toolRun.input.no');
  if (typeof value === 'number') return String(value);
  const choices = structuredInputChoices(field);
  const label = (id: string) => choices?.find((choice) => choice.const === id)?.title ?? id;
  if (typeof value === 'string') return label(value);

  const selected = isRecord(value) ? value.selected : value;
  const answers = Array.isArray(selected) ? selected.filter((id) => typeof id === 'string').map(label) : [];
  // 自填内容是原文，即使碰巧与某个选项 ID 相同也不能替换为选项标题。
  if (isRecord(value) && typeof value.other === 'string') answers.push(value.other);
  return answers.join(t('toolRun.joiner'));
}
