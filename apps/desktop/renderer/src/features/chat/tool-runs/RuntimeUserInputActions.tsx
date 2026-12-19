import { ToastNotice } from '@setsuna-desktop/renderer-ui';
import type {
  AnswerRuntimeApprovalInput,
  RuntimeStructuredInputValue,
  RuntimeToolRun,
} from '@setsuna-desktop/contracts';
import { Lock } from 'lucide-react';
import { createContext, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { Button } from '../../../shared/ui/primitives.js';
import {
  compactStructuredInputValues,
  RuntimeStructuredInputField,
  structuredInputDefaults,
} from './RuntimeStructuredInputField.js';

export const ChatUserInputTarget = createContext<HTMLElement | null>(null);

export function RuntimeUserInputActions({
  approvalId,
  run,
  onAnswerApproval,
}: {
  approvalId: string;
  run: RuntimeToolRun;
  onAnswerApproval: (approvalId: string, input: AnswerRuntimeApprovalInput) => void | Promise<void>;
}) {
  const { t } = useI18n();
  const target = useContext(ChatUserInputTarget);
  const request = run.userInput;
  const expiresAt = request?.expiresAt;
  const [values, setValues] = useState<Record<string, RuntimeStructuredInputValue>>(() =>
    request ? structuredInputDefaults(request.requestedSchema.properties) : {},
  );
  const [submittingAction, setSubmittingAction] = useState<'submit' | 'decline' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(() => remainingSecondsUntil(expiresAt));

  useEffect(() => {
    if (!expiresAt) return undefined;
    const update = () => setRemainingSeconds(remainingSecondsUntil(expiresAt));
    update();
    const timer = window.setInterval(update, 1_000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  if (!request) return null;
  const timedOut = remainingSeconds === 0;
  const submit = async (action: 'submit' | 'decline') => {
    if (submittingAction || timedOut) return;
    setSubmittingAction(action);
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
      setSubmittingAction(null);
    }
  };

  const form = (
    <form
      className="chat-tool-run__elicitation chat-tool-run__user-input"
      onSubmit={(event) => {
        event.preventDefault();
        void submit('submit');
      }}
    >
      <div className="chat-tool-run__user-input-intro">
        <div className="chat-tool-run__elicitation-header">
          <strong>{request.title || t('toolRun.input.title')}</strong>
          {request.autoResolutionMs ? (
            <span>{timedOut
              ? t('toolRun.input.autoContinuing')
              : t('toolRun.input.autoContinueSeconds', { seconds: remainingSeconds ?? Math.ceil(request.autoResolutionMs / 1_000) })}</span>
          ) : <span>{t('toolRun.input.awaiting')}</span>}
        </div>
        <p className="chat-tool-run__elicitation-message">{request.message}</p>
      </div>
      <div className="chat-tool-run__elicitation-fields">
        {Object.entries(request.requestedSchema.properties).map(([name, field]) => (
          <RuntimeStructuredInputField
            field={field}
            key={name}
            name={name}
            required={request.requestedSchema.required?.includes(name) === true}
            value={values[name]}
            onChange={(value) => setValues((current) => ({ ...current, [name]: value }))}
          />
        ))}
      </div>
      <div className="chat-tool-run__user-input-footer">
        <span className="chat-tool-run__user-input-note">
          <Lock aria-hidden="true" size={12} />
          {t('toolRun.input.secretWarning')}
        </span>
        {/* Dialog convention: secondary action first, primary submit at the trailing edge. */}
        <div className="chat-tool-run__actions">
          <Button
            type="button"
            variant="secondary"
            disabled={Boolean(submittingAction) || timedOut}
            onClick={() => void submit('decline')}
          >
            {t(submittingAction === 'decline' ? 'toolRun.input.skipping' : 'toolRun.input.skip')}
          </Button>
          <Button type="submit" variant="primary" disabled={Boolean(submittingAction) || timedOut}>
            {t(submittingAction === 'submit' ? 'toolRun.input.submitting' : 'toolRun.input.submit')}
          </Button>
        </div>
      </div>
      {error ? <ToastNotice message={error} /> : null}
    </form>
  );
  // Move only the live form. Its answers, timeout and submission lock stay with this request.
  return target && !run.interruptedUserInput ? createPortal(form, target) : form;
}

function remainingSecondsUntil(expiresAt: string | undefined): number | null {
  if (!expiresAt) return null;
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1_000));
}
