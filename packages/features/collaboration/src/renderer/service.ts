import type { RendererFeatureEventFeed } from '@setsuna-desktop/feature-core/renderer';
import type { FeatureScope } from '@setsuna-desktop/feature-core/scope';
import type { CollaborationRendererStateService, CollaborationUserAction } from '../contracts/index.js';
import { createCollaborationAgentRoleStore } from './agent-role-store.js';
import type { CollaborationClient } from './client.js';
import { CollaborationRendererController } from './controller.js';

export class RendererCollaborationStateService implements CollaborationRendererStateService {
  readonly available = true;
  readonly agentRoles: ReturnType<typeof createCollaborationAgentRoleStore>;
  private readonly controllers = new Map<string, CollaborationRendererController>();

  constructor(private readonly options: Readonly<{
    client: CollaborationClient;
    feed: RendererFeatureEventFeed;
    scope: FeatureScope;
  }>) {
    this.agentRoles = createCollaborationAgentRoleStore(options.client, options.scope);
    options.scope.add(() => this.dispose());
  }

  controller(threadId: string): CollaborationRendererController {
    const existing = this.controllers.get(threadId);
    if (existing) return existing;
    const controller = new CollaborationRendererController({ ...this.options, threadId });
    this.controllers.set(threadId, controller);
    return controller;
  }

  async act(input: CollaborationUserAction) {
    const result = await this.options.client.act(input);
    this.controllers.get(input.threadId)?.retry();
    return result;
  }

  private dispose(): void {
    for (const controller of this.controllers.values()) controller.dispose();
    this.controllers.clear();
  }
}
