import type { RuntimeConfigState, RuntimeTaskModelId } from '@setsuna-desktop/contracts';
import { useToast } from '@setsuna-desktop/renderer-ui';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { SettingsModelPicker } from '../../../composition/ModelProviderFeatureBoundary.js';
import { SettingsGroup, SettingsRow, SettingsSection } from '../../../shared/ui/SettingsViewUi.js';
import { configuredTaskModelOptions } from './task-model-options.js';
import type { RuntimePreferenceInput } from '../settings-types.js';
import { errorMessage } from '../settings-utils.js';

export function TaskModelSettings({
  config,
  onSave,
}: {
  config: RuntimeConfigState;
  onSave: (input: RuntimePreferenceInput) => Promise<void>;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const options = configuredTaskModelOptions(config);

  const modelRow = (task: RuntimeTaskModelId, label: string, description: string) => (
    <SettingsRow label={label} description={description}>
      <SettingsModelPicker
        aria-label={label}
        models={options}
        value={config.taskModels?.[task] ?? null}
        defaultLabel={t('settings.taskModels.followCurrent')}
        unavailableLabel={t('settings.taskModels.unavailable')}
        onChange={(selection) => {
          void onSave({ taskModels: { [task]: selection } }).catch((error) => {
            toast.error(errorMessage(error, t('settings.runtime.saveError', { label })));
          });
        }}
      />
    </SettingsRow>
  );

  return (
    <SettingsSection>
      <SettingsGroup title={t('settings.taskModels.groupContext')}>
        {modelRow(
          'contextCompaction', t('settings.taskModels.contextCompaction'), t('settings.taskModels.contextCompactionDescription'),
        )}
        {config.features?.promptSuggestions === true && modelRow(
          'promptSuggestions', t('settings.experimental.promptSuggestions'), t('settings.experimental.promptSuggestionsDescription'),
        )}
      </SettingsGroup>
    </SettingsSection>
  );
}
