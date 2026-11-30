import { declareCapabilityProvider, requiredCapability } from '@setsuna-desktop/feature-core/capability';
import {
  defineRendererDependencies,
  defineRendererFeature,
  rendererFeatureEventFeedCapability,
  rendererFeatureOperationTransportCapability,
} from '@setsuna-desktop/feature-core/renderer';
import { registerChatToolResult } from '@setsuna-desktop/renderer-contracts/chat';
import { registerSettingsPage } from '@setsuna-desktop/renderer-contracts/settings';
import { BotMessageSquare } from 'lucide-react';
import { CollaborationSettingsView } from './CollaborationSettingsView.js';
import {
  collaborationFeature,
  collaborationLegacySpawnResultCodec,
  collaborationRendererStateCapability,
  collaborationSpawnResultCodec,
  isLegacyCollaborationSpawnResult,
} from '../contracts/index.js';
import { createCollaborationClient } from './client.js';
import { CollaborationSpawnResultView } from './CollaborationSpawnResultView.js';
import { CollaborationSpawnGroupPreview } from './CollaborationSpawnGroupPreview.js';
import { collaborationMessages } from './messages.js';
import { RendererCollaborationStateService } from './service.js';

const dependencies = defineRendererDependencies({
  transport: requiredCapability(rendererFeatureOperationTransportCapability),
  eventFeed: requiredCapability(rendererFeatureEventFeedCapability),
});

export const collaborationRendererFeature = defineRendererFeature({
  definition: collaborationFeature,
  provides: [declareCapabilityProvider(collaborationRendererStateCapability)],
  dependencies,
  messages: [collaborationMessages],
  setup(context) {
    const client = createCollaborationClient(context.dependencies.transport);
    const service = new RendererCollaborationStateService({
      client,
      feed: context.dependencies.eventFeed,
      scope: context.scope,
    });
    context.provide(declareCapabilityProvider(collaborationRendererStateCapability), service);
    registerSettingsPage(context.ui, {
      entryId: 'collaboration.agent-settings',
      sectionId: collaborationFeature.id,
      icon: BotMessageSquare,
      location: 'settings',
      navigationGroupId: 'models-and-usage',
      order: 250,
      pageHeading: 'view',
      titleKey: 'feature.collaboration.settings.role',
      render: ({ translate, ui }) => <CollaborationSettingsView client={service.agentRoles} translate={translate} ui={ui} />,
    });
    registerChatToolResult(context.ui, {
        id: 'collaboration.spawn-result-view',
        resultKind: 'collaboration.spawn-result',
        major: 1,
        payload: collaborationSpawnResultCodec,
        legacy: {
          matches: isLegacyCollaborationSpawnResult,
          payload: collaborationLegacySpawnResultCodec,
        },
        presentation: 'replace',
        groupPreview: CollaborationSpawnGroupPreview,
        render: CollaborationSpawnResultView,
    });
  },
});
