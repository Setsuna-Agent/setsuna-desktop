import { lazy, Suspense } from 'react';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import type { AppRouteContentProps } from './AppRouteContent.js';

const SettingsPage = lazy(() => import('../../features/settings/SettingsRoute.js'));

type SettingsRouteAdapterProps = Pick<
  AppRouteContentProps,
  'runtime' | 'settingsLocation' | 'onSettingsNavigate' | 'onReturnFromSettings' | 'onChatInWorktree'
>;

export function SettingsRouteAdapter({
  runtime,
  settingsLocation,
  onSettingsNavigate,
  onReturnFromSettings,
  onChatInWorktree,
}: SettingsRouteAdapterProps) {
  const { t } = useI18n();

  return (
    <Suspense fallback={<RouteLoadingState label={t('common.loading')} />}>
      <SettingsPage
        archivedThreads={runtime.archivedThreads}
        config={runtime.config}
        location={settingsLocation}
        worktreeSettings={{ client: runtime.client, projects: runtime.projects, onChatInWorktree }}
        onNavigate={onSettingsNavigate}
        onReturnToApp={onReturnFromSettings}
        onSaveRuntimePreferences={runtime.saveRuntimePreferences}
        onDeleteAllArchivedThreads={runtime.permanentlyDeleteArchivedThreads}
        onDeleteArchivedThread={runtime.permanentlyDeleteArchivedThread}
        onRestoreArchivedThread={runtime.restoreArchivedThread}
      />
    </Suspense>
  );
}

function RouteLoadingState({ label }: Readonly<{ label: string }>) {
  return <main className="app-route-loading" role="status">{label}</main>;
}
