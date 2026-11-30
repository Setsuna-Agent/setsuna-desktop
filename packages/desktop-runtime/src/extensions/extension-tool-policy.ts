import { OPENAI_VISION_RECOGNITION_PLUGIN_ID } from '@setsuna-desktop/contracts';
import type { InstalledPluginRecord } from '../ports/plugin-bundle-store.js';
import type { ToolExecutionContext } from '../ports/tool-host.js';

/** Native-vision turns use the separate vision service only after an explicit selection. */
export function allowsExtensionToolsForTurn(plugin: InstalledPluginRecord, context: ToolExecutionContext): boolean {
  if (plugin.id !== OPENAI_VISION_RECOGNITION_PLUGIN_ID || context.modelCapabilities?.supportsImages !== true) return true;
  const selection = context.userSelections;
  return selection !== undefined && (selection.pluginIds.includes(plugin.id)
    || plugin.skillEntries.some(({ id }) => selection.skillIds.includes(id)));
}
