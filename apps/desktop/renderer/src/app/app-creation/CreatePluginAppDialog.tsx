import { PluginAppCreationDialog } from './PluginAppCreationDialog.js';
import type { usePluginAppCreation } from './usePluginAppCreation.js';

export function CreatePluginAppDialog({ creation }: {
  creation: ReturnType<typeof usePluginAppCreation>;
}) {
  return creation.open ? <PluginAppCreationDialog pending={creation.pending} error={creation.error}
      onClose={creation.close} onCloseAutoFocus={creation.onCloseAutoFocus}
      onSelect={(prompt) => void creation.create(prompt)} /> : null;
}
