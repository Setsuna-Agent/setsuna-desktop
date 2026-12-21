import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { CircleAlert, RotateCw } from 'lucide-react';
import type { RuntimeGeneratedMessageAttachment, RuntimeMessage, RuntimeThreadTurnStatus } from '@setsuna-desktop/contracts';
import type { ChatAnswerProps } from '@setsuna-desktop/renderer-contracts/chat';
import { AnswerServiceContext } from './answerService.js';
import { IconButton } from '@setsuna-desktop/renderer-ui';
import { useResolvedThemeMode } from '../../../shared/preferences/useThemeTransition.js';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { ChatMessageImageGallery } from '../conversation/ChatMessageImageGallery.js';

export const AnswerSurface = createContext<{
  threadId?: string; surface: string;
  status(turnId: string): RuntimeThreadTurnStatus | undefined;
  image?(turnId: string, target: string): RuntimeGeneratedMessageAttachment | undefined;
  readOnly?: boolean;
  renderCompose?: ChatAnswerProps['renderCompose'];
  renderSendMessage?: ChatAnswerProps['renderSendMessage'];
} | null>(null);

function AnswerImage({ turnId, target }: { turnId: string; target: string }) {
  const host = useContext(AnswerSurface);
  const image = host?.image?.(turnId, target);
  return host?.threadId && image
    ? <ChatMessageImageGallery attachments={[image]} threadId={host.threadId} variant="assistant" /> : null;
}

export function ProgramUnavailable({ retry }: { retry?: () => void }) {
  const { t } = useI18n();
  const label = t(retry ? 'chat.answer.retry' : 'chat.answer.unavailable');
  return retry
    ? <IconButton label={label} title={label} onClick={retry}><RotateCw size={16} /></IconButton>
    : <span role="img" title={label} aria-label={label}><CircleAlert size={16} /></span>;
}

export function ProgramBlock({ message, id, code, closed }: {
  message: RuntimeMessage; id: string; code: string; closed: boolean;
}) {
  const host = useContext(AnswerSurface);
  const [attempt, setAttempt] = useState(0);
  const { locale } = useI18n();
  const mode = useResolvedThemeMode();
  const service = useContext(AnswerServiceContext);
  const { turnId } = message;
  const status = turnId && host?.status(turnId);
  const renderImage = useCallback((target: string) =>
    turnId ? <AnswerImage turnId={turnId} target={target} /> : null, [turnId]);
  const fallback = useMemo(() => <ProgramUnavailable retry={() => setAttempt(value => value + 1)} />, []);
  if (status === 'cancelled') return null;
  if (!service || status === 'failed' || message.status === 'error' ||
    (!closed && message.status !== 'streaming')) return <ProgramUnavailable />;

  // A valid fence is enough for local UI. Only an authorized final answer can use host capabilities.
  const finished = closed && message.status === 'complete' && message.phase === 'final_answer' &&
    status === 'completed' && message.responseFormats?.includes(service.format) === true;
  const canAct = finished && host && !host.readOnly;
  return <service.View key={attempt} threadId={host?.threadId} turnId={turnId} messageId={message.id}
    blockId={id} surface={host?.surface ?? 'chat'} readOnly={!canAct} locale={locale} mode={mode} code={code} closed={closed}
    finished={finished} renderCompose={canAct ? host.renderCompose : undefined}
    fallback={fallback}
    renderSendMessage={canAct ? host.renderSendMessage : undefined}
    renderImage={renderImage} />;
}
