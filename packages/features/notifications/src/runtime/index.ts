import { declareCapabilityProvider, requiredCapability } from '@setsuna-desktop/feature-core/capability';
import { defineRuntimeDependencies, defineRuntimeFeature } from '@setsuna-desktop/feature-core/runtime';
import { notificationsFeature, notificationToolServiceCapability, notificationsRuntimeHostCapability,
  type NotificationInput } from '../contracts/index.js';
import { NativeNotificationClient } from './native-client.js';
import { NotificationTools } from './tools.js';
import { completedTurnNotification, isNotifiableCompletion } from './turn-completion.js';
import { isThreadMessageDelivery, threadMessageNotification } from './thread-message.js';
import { isNotifiableInputRequest, waitingInputNotification } from './waiting-input.js';

const provider = declareCapabilityProvider(notificationToolServiceCapability);
export const notificationsRuntimeFeature = defineRuntimeFeature({
  definition: notificationsFeature,
  dependencies: defineRuntimeDependencies({ host: requiredCapability(notificationsRuntimeHostCapability) }),
  provides: [provider],
  setup(context) {
    const client = NativeNotificationClient.fromEnvironment();
    if (client) context.scope.add(() => client.close());
    context.provide(provider, new NotificationTools(client));
    if (!client) return;
    const host = context.dependencies.host;
    const pendingInputNotifications = new Map<string, AbortController>();
    // Only live persisted events can produce a notification, including when the receiver is inactive.
    context.scope.add(host.subscribe((event) => {
      if (event.type === 'approval.resolved') {
        pendingInputNotifications.get(event.payload.approvalId)?.abort();
        return;
      }
      if (!isNotifiableCompletion(event) && !isThreadMessageDelivery(event) && !isNotifiableInputRequest(event)) return;
      const approvalId = event.type === 'approval.requested' ? event.payload.approval.id : null;
      if (approvalId && pendingInputNotifications.has(approvalId)) return;
      const controller = approvalId ? new AbortController() : undefined;
      if (approvalId && controller) pendingInputNotifications.set(approvalId, controller);

      void context.scope.runOperation(async (signal) => {
        const thread = await host.getThread(event.threadId);
        signal.throwIfAborted();
        let input: NotificationInput | null;
        switch (event.type) {
          case 'approval.requested': input = waitingInputNotification(event, thread); break;
          case 'mailbox.delivered': input = threadMessageNotification(event, thread); break;
          case 'turn.completed': input = completedTurnNotification(event, thread); break;
        }
        if (!input) return;
        // The live approval may already be answered while its resolution event is being persisted.
        if (approvalId && !(await host.isApprovalPending(approvalId))) return;
        signal.throwIfAborted();
        await client.send(input, signal);
        context.health.setCondition('turn-notification', null);
      }, { signal: controller?.signal }).catch((error: unknown) => {
        if (context.scope.signal.aborted || controller?.signal.aborted) return;
        context.health.setCondition('turn-notification', {
          code: 'TURN_NOTIFICATION_FAILED', message: error instanceof Error ? error.message : String(error),
        });
      }).finally(() => {
        if (approvalId) pendingInputNotifications.delete(approvalId);
      });
    }));
  },
});
