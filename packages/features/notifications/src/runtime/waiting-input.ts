import type { RuntimeEvent, RuntimeThread, StoredThreadEvent } from '@setsuna-desktop/contracts';
import type { NotificationInput } from '../contracts/index.js';
import { notificationPreview } from './turn-completion.js';

type InputRequestEvent = Extract<RuntimeEvent, { type: 'approval.requested' }>;

export function isNotifiableInputRequest(event: StoredThreadEvent): event is InputRequestEvent {
  if (event.type !== 'approval.requested') return false;
  const { approval } = event.payload;
  return approval.status === 'pending' && approval.reviewer !== 'automatic'
    && Boolean(approval.userInput || approval.elicitation);
}

export function waitingInputNotification(event: InputRequestEvent, thread: RuntimeThread | null): NotificationInput | null {
  if (!thread || thread.archived || thread.kind === 'side' || thread.parentThreadId) return null;
  const { approval } = event.payload;
  const body = notificationPreview(approval.userInput?.message ?? approval.elicitation?.message ?? '', 160);
  if (!body) return null;
  return {
    id: `waiting-input:${event.threadId}:${approval.id}`,
    threadId: event.threadId,
    title: notificationPreview(thread.title, 80) || 'Setsuna',
    body,
    onlyWhenBackground: true,
  };
}
