import {
  REQUEST_USER_INPUT_TOOL_NAME,
  type RuntimeStructuredInputField,
  type RuntimeStructuredInputOption,
  type RuntimeStructuredInputValue,
  type RuntimeToolRun,
  type RuntimeUserInputOtherAnswer,
  type RuntimeUserInputRequest,
  type RuntimeUserInputValue,
} from '@setsuna-desktop/contracts';
import { ApprovalCard, Checkbox, RadioGroup, RadioGroupItem, TextField, ToastNotice, Tooltip } from '@setsuna-desktop/renderer-ui';
import { Clock3, Lock } from 'lucide-react';
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import type { AnswerApprovalHandler } from './runtime-tool-run-types.js';
import {
  compactStructuredInputValues,
  RuntimeStructuredInputControl,
  structuredInputChoices,
  structuredInputDefaults,
} from './RuntimeStructuredInputField.js';

export const ChatUserInputTarget = createContext<HTMLElement | null>(null);

export function RuntimeUserInputActions({ approvalId, run, onAnswerApproval }: {
  approvalId: string;
  run: RuntimeToolRun;
  onAnswerApproval: AnswerApprovalHandler;
}) {
  const target = useContext(ChatUserInputTarget);
  if (!run.userInput) return null;
  return <UserInputQuestions key={approvalId} approvalId={approvalId} request={run.userInput}
    allowOther={run.name === REQUEST_USER_INPUT_TOOL_NAME}
    target={run.interruptedUserInput ? null : target} onAnswerApproval={onAnswerApproval} />;
}

function UserInputQuestions({ approvalId, request, allowOther, target, onAnswerApproval }: {
  approvalId: string;
  request: RuntimeUserInputRequest;
  allowOther: boolean;
  target: HTMLElement | null;
  onAnswerApproval: AnswerApprovalHandler;
}) {
  const { t } = useI18n();
  const fieldId = useId();
  const labelId = `${fieldId}-label`;
  const { requestedSchema, expiresAt } = request;
  const fields = Object.entries(requestedSchema.properties);
  const [step, setStep] = useState(0);
  const [values, setValues] = useState(() => questionDefaults(requestedSchema.properties, allowOther));
  const [pendingAction, setPendingAction] = useState<'submitting' | 'skipping' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(() => Boolean(expiresAt && Date.parse(expiresAt) <= Date.now()));
  const status = pendingAction ?? (expiresAt && timedOut ? 'expired' : 'pending');
  const disabled = status !== 'pending';
  const autoAdvance = useRef<number>();

  // 手动翻题、跳过或超时都会撤销当前题尚未执行的自动前进。
  useEffect(() => () => window.clearTimeout(autoAdvance.current), [step, disabled]);

  if (!fields[step]) return null;
  const [name, field] = fields[step];
  const label = field.title || name;
  const required = requestedSchema.required?.includes(name) === true;
  const value = values[name];
  const choices = structuredInputChoices(field);
  const control = { field, name, fieldId, labelId, required, disabled };
  const isBoolean = field.type === 'boolean';
  const title = isBoolean ? request.title || request.message : label;
  const description = [step === 0 && request.message, field.description]
    .filter((line) => line && line !== title && line !== request.title)
    .join('\n');
  const change = (next: RuntimeUserInputValue) => {
    window.clearTimeout(autoAdvance.current);
    setValues((current) => ({ ...current, [name]: next }));
    if (choices?.length && typeof next === 'string' && next && step + 1 < fields.length) {
      autoAdvance.current = window.setTimeout(() => setStep(step + 1), 240);
    }
  };

  const submit = async (action: 'submit' | 'decline') => {
    if (disabled) return;
    setPendingAction(action === 'submit' ? 'submitting' : 'skipping');
    setError(null);
    try {
      await onAnswerApproval(approvalId, {
        decision: action === 'submit' ? 'approve' : 'reject',
        userInputResponse: {
          action,
          ...(action === 'submit' ? { values: compactStructuredInputValues(values) } : {}),
        },
      });
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
      setPendingAction(null);
    }
  };

  const form = (
    <ApprovalCard
      className="chat-tool-run__user-input"
      title={<>
        {step === 0 && request.title && request.title !== title && <span className="text-muted-foreground">{request.title} · </span>}
        <span id={labelId}>{title}</span>
        {required && <span className="ml-1.5 whitespace-nowrap text-xs text-muted-foreground">{t('toolRun.input.required')}</span>}
      </>}
      description={description}
      countdown={expiresAt && <QuestionCountdown expiresAt={expiresAt} onExpiredChange={setTimedOut} />}
      step={step}
      total={fields.length}
      status={status}
      canContinue={canContinue(field, value, required)}
      labels={{
        previousQuestion: t('toolRun.input.previousQuestion'),
        nextQuestion: t('toolRun.input.nextQuestion'),
        submit: t(status === 'submitting' ? 'toolRun.input.submitting' : 'toolRun.input.submit'),
        skip: t(status === 'skipping' ? 'toolRun.input.skipping' : 'toolRun.input.skip'),
      }}
      onStepChange={setStep}
      onSubmit={() => void submit('submit')}
      onSkip={() => void submit('decline')}
    >
      {isBoolean ? (
        <Checkbox name={name} checked={value === true} disabled={disabled} onChange={change}>{label}</Checkbox>
      ) : choices?.length ? (
        <QuestionChoices {...control} choices={choices} allowOther={allowOther} value={value} onChange={change} />
      ) : (
        <RuntimeStructuredInputControl {...control} value={isCustomAnswer(value) ? undefined : value} onChange={change} />
      )}
      {field.type === 'string' && !choices?.length && (
        <div className="chat-tool-run__user-input-note">
          <Lock aria-hidden="true" size={12} />
          {t('toolRun.input.secretWarning')}
        </div>
      )}
    </ApprovalCard>
  );
  // 切换设计面板只移动卡片，答案、题号、倒计时和提交锁都留在同一个请求上。
  return <>
    {target ? createPortal(form, target) : form}
    {error ? <ToastNotice message={error} /> : null}
  </>;
}

function QuestionChoices({ field, name, fieldId, labelId, choices, allowOther, required, disabled, value, onChange }: {
  field: RuntimeStructuredInputField;
  name: string;
  fieldId: string;
  labelId: string;
  choices: RuntimeStructuredInputOption[];
  allowOther: boolean;
  required: boolean;
  disabled: boolean;
  value: RuntimeUserInputValue | undefined;
  onChange(value: RuntimeUserInputValue): void;
}) {
  const { t } = useI18n();
  // 只在控件内部使用这个 ID。和预设选项一起计数，提交时单独传递自填文本。
  const otherId = useId();
  const otherLabel = t('toolRun.input.other');
  const options = allowOther ? choices.filter((choice) => !isOtherOption(choice)) : [...choices];
  if (!required && field.type === 'string') options.push({ const: '', title: t('toolRun.input.notSelected') });
  if (allowOther) options.push({ const: otherId, title: otherLabel });
  const custom = isCustomAnswer(value) ? value : undefined;
  const select = (next: RuntimeStructuredInputValue) => {
    if (allowOther && next === otherId) {
      onChange({ other: custom?.other ?? '' });
    } else if (allowOther && Array.isArray(next) && next.includes(otherId)) {
      onChange({ other: custom?.other ?? '', selected: next.filter((id) => id !== otherId) });
    } else {
      onChange(next);
    }
  };
  return <>
    {field.type === 'array' ? (
      <RuntimeStructuredInputControl field={field} name={name} fieldId={fieldId} labelId={labelId} choices={options}
        required={required} disabled={disabled} onChange={select}
        value={custom ? [...(custom.selected ?? []), otherId] : Array.isArray(value) ? value : []} />
    ) : (
      <RadioGroup aria-labelledby={labelId} className="gap-0.5" onValueChange={select}
        value={custom ? otherId : typeof value === 'string' ? value : ''}>
        {options.map((choice) => <RadioGroupItem key={choice.const} value={choice.const} label={choice.title}
          description={choice.description} disabled={disabled} className="min-h-9 rounded-lg px-1.5 py-1" />)}
      </RadioGroup>
    )}
    {custom && <TextField className="mt-2" aria-label={otherLabel} autoFocus required disabled={disabled}
      value={custom.other} onChange={(event) => onChange({ ...custom, other: event.currentTarget.value })} />}
  </>;
}

function isOtherOption(option: RuntimeStructuredInputOption): boolean {
  // The preset ID "other" can stand for a concrete choice, such as the other recipient.
  return /^(?:其他|其它|other)(?:$|\s*[（(])/iu.test(option.title.trim());
}

function questionDefaults(fields: Record<string, RuntimeStructuredInputField>, allowOther: boolean): Record<string, RuntimeUserInputValue> {
  const values = structuredInputDefaults(fields);
  if (!allowOther) return values;
  // 旧问题可能预选了模型提供的「其他」。没有用户填写的文本时不能提交这个隐藏的选项 ID。
  for (const [name, value] of Object.entries(values)) {
    const otherIds = structuredInputChoices(fields[name])?.filter(isOtherOption).map((option) => option.const);
    if (!otherIds?.length) continue;
    if (Array.isArray(value)) values[name] = value.filter((item) => !otherIds.includes(item));
    else if (typeof value === 'string' && otherIds.includes(value)) delete values[name];
  }
  return values;
}

function isCustomAnswer(value: RuntimeUserInputValue | undefined): value is RuntimeUserInputOtherAnswer {
  return typeof value === 'object' && !Array.isArray(value);
}

function canContinue(field: RuntimeStructuredInputField, value: RuntimeUserInputValue | undefined, required: boolean) {
  if (isCustomAnswer(value)) return Boolean(value.other.trim()) && (value.selected?.length ?? 0) + 1 >= (field.minItems ?? 0);
  if (Array.isArray(value)) return value.length === 0 ? !required : value.length >= (field.minItems ?? 0);
  return !required || (typeof value === 'string' ? value.trim() !== '' : value !== undefined);
}

// 秒数只在这里更新，翻题、切换面板后仍按同一个截止时间计算。
function QuestionCountdown({ expiresAt, onExpiredChange }: { expiresAt: string; onExpiredChange(expired: boolean): void }) {
  const { t } = useI18n();
  const deadline = Date.parse(expiresAt);
  const [seconds, setSeconds] = useState(() => remainingSeconds(deadline));
  useEffect(() => {
    const tick = () => {
      const left = remainingSeconds(deadline);
      setSeconds(left);
      if (left === 0) {
        window.clearInterval(timer);
        onExpiredChange(true);
      }
    };
    const timer = window.setInterval(tick, 1_000);
    tick();
    return () => window.clearInterval(timer);
  }, [deadline, onExpiredChange]);
  const label = seconds === 0 ? t('toolRun.input.autoContinuing') : t('toolRun.input.autoContinueSeconds', { seconds });
  const time = [Math.floor(seconds / 60), seconds % 60].map((part) => String(part).padStart(2, '0')).join(':');
  return (
    <Tooltip title={label}>
      <span role="timer" aria-label={label} className="inline-flex shrink-0 items-center gap-1 text-xs leading-5 tabular-nums text-muted-foreground">
        <Clock3 size={12} aria-hidden="true" />
        {time}
      </span>
    </Tooltip>
  );
}

function remainingSeconds(deadline: number): number {
  return Math.max(0, Math.ceil((deadline - Date.now()) / 1_000));
}
