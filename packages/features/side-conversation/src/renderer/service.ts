import type { FeatureScope } from '@setsuna-desktop/feature-core/scope';
import type {
  SideConversationRendererHost,
  SideConversationRendererService,
} from '../contracts/index.js';
import type { SideConversationClient } from './client.js';

export class RendererSideConversationService implements SideConversationRendererService {
  readonly available = true;
  private readonly discarded = new Set<(threadId: string) => void>();

  constructor(private readonly options: Readonly<{
    client: SideConversationClient;
    host: SideConversationRendererHost;
    scope: FeatureScope;
  }>) {}

  create(
    parentThreadId: string,
    isCurrentOwner: () => boolean = () => true,
  ) {
    return this.options.scope.runOperation(async (signal) => {
      const created = await this.options.client.create(parentThreadId, { signal });
      let accepted = false;
      try {
        if (!isCurrentOwner()) throw ownerChangedError();
        const thread = await this.options.host.getThread(created.threadId);
        if (!isCurrentOwner()) throw ownerChangedError();
        accepted = true;
        return thread;
      } finally {
        if (!accepted) {
          await this.discard(created.threadId).catch(() => undefined);
        }
      }
    });
  }

  async discard(threadId: string): Promise<void> {
    await this.options.host.deleteThread(threadId);
    for (const listener of this.discarded) listener(threadId);
  }

  onDiscarded(listener: (threadId: string) => void): () => void {
    this.discarded.add(listener);
    return () => { this.discarded.delete(listener); };
  }
}

function ownerChangedError(): Error {
  return new Error('Side conversation owner changed before creation completed.');
}
