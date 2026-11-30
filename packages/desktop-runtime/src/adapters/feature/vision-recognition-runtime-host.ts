import { OPENAI_VISION_RECOGNITION_PLUGIN_ID } from '@setsuna-desktop/contracts';
import type {
  VisionRecognitionLegacySettingsAdapter,
  VisionRecognitionResolvedImage,
  VisionRecognitionRuntimeHost,
  VisionRecognitionTextRequest,
  VisionRecognitionTextResult,
} from '@setsuna-desktop/feature-vision-recognition/contracts';
import type { Clock } from '../../ports/clock.js';
import type { ConfigStore } from '../../ports/config-store.js';
import type { ModelClient } from '../../ports/model-client.js';
import type { PluginBundleStore } from '../../ports/plugin-bundle-store.js';
import { createModelStreamTextCollector } from '../../utils/model-stream-text-collector.js';
import { readThreadAttachmentImage, type ThreadAttachmentImageSource } from '../../utils/thread-attachment-image.js';

type HostDependencies = ThreadAttachmentImageSource & Readonly<{
  clock: Pick<Clock, 'now'>;
  config: Pick<ConfigStore, 'getConfig'>;
  legacySettings: VisionRecognitionLegacySettingsAdapter;
  models: Pick<ModelClient, 'stream'>;
  plugins: Pick<PluginBundleStore, 'listInstalledRecords'>;
}>;

/**
 * Adapts host-owned stores and model streaming to the narrow Vision Feature
 * port. Attachment ownership and safe file reads remain on the runtime side.
 */
export class DesktopVisionRecognitionRuntimeHost implements VisionRecognitionRuntimeHost {
  constructor(private readonly dependencies: HostDependencies) {}

  async listProviders() {
    return (await this.dependencies.config.getConfig()).providers;
  }

  now(): Date {
    return this.dependencies.clock.now();
  }

  async isMarketplacePluginInstalled(): Promise<boolean> {
    return (await this.dependencies.plugins.listInstalledRecords()).some((plugin) => (
      plugin.id === OPENAI_VISION_RECOGNITION_PLUGIN_ID
      && plugin.installationSource === 'marketplace'
    ));
  }

  readLegacySelection() {
    return this.dependencies.legacySettings.read();
  }

  retireLegacySelection() {
    return this.dependencies.legacySettings.retire();
  }

  async generateText(input: VisionRecognitionTextRequest): Promise<VisionRecognitionTextResult> {
    const collector = createModelStreamTextCollector();
    let usage: VisionRecognitionTextResult['usage'];
    let protocolUsage: VisionRecognitionTextResult['usage'];
    const { maxResultChars, ...request } = input;
    for await (const event of this.dependencies.models.stream(request)) {
      collector.consume(event);
      if (event.type === 'usage') usage = event.usage;
      if (event.type === 'token_count') protocolUsage = event.usage;
      if (collector.text().length > maxResultChars) {
        throw new Error(`Vision recognition result exceeds ${maxResultChars.toLocaleString('en-US')} characters.`);
      }
    }
    const reportedUsage = usage ?? protocolUsage;
    return Object.freeze({
      content: collector.text(),
      ...(reportedUsage ? { usage: reportedUsage } : {}),
    });
  }

  resolveImage(threadId: string, requestedId: string): Promise<VisionRecognitionResolvedImage> {
    return readThreadAttachmentImage(this.dependencies, threadId, requestedId);
  }
}
