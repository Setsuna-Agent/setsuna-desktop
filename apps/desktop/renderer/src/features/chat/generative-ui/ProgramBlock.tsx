import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { LayoutGrid, RotateCw } from 'lucide-react';
import type { RuntimeGeneratedMessageAttachment, RuntimeMessage, RuntimeThreadTurnStatus } from '@setsuna-desktop/contracts';
import type { ChatAnswerProps } from '@setsuna-desktop/renderer-contracts/chat';
import { AnswerServiceContext } from './answerService.js';
import { Button, Card } from '@setsuna-desktop/renderer-ui';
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

function AnswerImages({ turnId, targets }: { turnId: string; targets: string[] }) {
  const host = useContext(AnswerSurface);
  if (!host?.threadId || !host.image) return null;
  const attachments = targets.flatMap(target => host.image?.(turnId, target) ?? []);
  return <ChatMessageImageGallery attachments={attachments} threadId={host.threadId} variant="assistant" />;
}

export function ProgramUnavailable({ retry }: { retry?: () => void }) {
  const { t } = useI18n();
  return <Card size="compact" className="my-3 flex-row items-center gap-3 px-4">
    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground">
      <LayoutGrid size={18} />
    </span>
    <span role="status" className="min-w-0 flex-1 text-sm font-medium">{t('chat.answer.unavailable')}</span>
    {retry && <Button size="small" icon={<RotateCw aria-hidden="true" size={14} />} onClick={retry}>
      {t('chat.answer.retry')}
    </Button>}
  </Card>;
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
  const renderImage = useCallback((...targets: string[]) =>
    turnId ? <AnswerImages turnId={turnId} targets={targets} /> : null, [turnId]);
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
