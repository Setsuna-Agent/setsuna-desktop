import { Button, SettingsPageNavigationProvider, type SettingsPageNavigation } from '@setsuna-desktop/renderer-ui';
import type {
  RuntimeConfigState,
  RuntimeThread,
  RuntimeThreadSummary,
} from '@setsuna-desktop/contracts';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import {
  settingsPageSlot,
  type SettingsPageEntryDescriptor,
} from '@setsuna-desktop/renderer-contracts/settings';
import { ArrowLeft, Box } from 'lucide-react';
import { startTransition, Suspense, useCallback, useMemo, useState } from 'react';
import {
  RendererOwnedKeyedSlot,
  useRendererOwnedKeyedEntries,
} from '../../kernel/renderer-plugins/RendererKernelProvider.js';
import { EmptyState } from '../../shared/ui/primitives.js';
import { AppSidebar } from '../../shared/ui/AppSidebar.js';
import { SettingsPageHeading, settingsViewUi } from '../../shared/ui/SettingsViewUi.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import type { MessageKey } from '../../shared/i18n/messages.js';
import { ArchivedThreadsSettings } from './sections/ArchivedThreadsSettings.js';
import { GeneralSettings } from './sections/GeneralSettings.js';
import { BrowserLinkSettings } from './sections/BrowserLinkSettings.js';
import { ExperimentalSettings } from './sections/ExperimentalSettings.js';
import { PersonalizationSettings } from './sections/PersonalizationSettings.js';
import { RuntimeAdvancedSettings, RuntimePolicySettings } from './sections/RuntimeSettings.js';
import { TaskModelSettings } from './sections/TaskModelSettings.js';
import { StorageSettings } from './storage/StorageSettings.js';
import type {
  RuntimePreferenceInput,
  SettingsPageLocation,
  SettingsSectionId,
} from './settings-types.js';
import { KeyboardShortcutsSettings } from './shortcuts/KeyboardShortcutsSettings.js';
import { SettingsSectionExtensionOutlet } from './SettingsSectionExtensionOutlet.js';
import { WorktreeSettings, type WorktreeSettingsProps } from './worktrees/WorktreeSettings.js';

export { ArchivedThreadsSettings } from './sections/ArchivedThreadsSettings.js';

type SettingsSidebarGroup = {
  id: string;
  labelKey: MessageKey;
};

const settingsSectionGroups = [
  {
    id: 'preferences',
    labelKey: 'settings.group.preferences',
  },
  {
    id: 'models-and-usage',
    labelKey: 'settings.group.modelsAndUsage',
  },
  {
    id: 'workspace',
    labelKey: 'settings.group.workspace',
  },
  {
    id: 'data-management',
    labelKey: 'settings.group.dataManagement',
  },
  {
    id: 'system',
    labelKey: 'settings.group.system',
  },
  {
    id: 'features',
    labelKey: 'settings.group.features',
  },
] satisfies readonly SettingsSidebarGroup[];

export function SettingsPage({
  archivedThreads,
  config,
  location,
  worktreeSettings,
  onNavigate,
  onReturnToApp,
  onSaveRuntimePreferences,
  onDeleteAllArchivedThreads,
  onDeleteArchivedThread,
  onRestoreArchivedThread,
}: {
  archivedThreads: RuntimeThreadSummary[];
  config: RuntimeConfigState | null;
  location: SettingsPageLocation;
  worktreeSettings: WorktreeSettingsProps;
  onNavigate(location: SettingsPageLocation): void;
  onReturnToApp(): void;
  onSaveRuntimePreferences: (input: RuntimePreferenceInput) => Promise<void>;
  onDeleteAllArchivedThreads: (threadIds: string[]) => Promise<void>;
  onDeleteArchivedThread: (threadId: string) => Promise<void>;
  onRestoreArchivedThread: (threadId: string) => Promise<RuntimeThread>;
}) {
  const { t } = useI18n();
  const pages = useRendererOwnedKeyedEntries(settingsPageSlot)
    .filter((entry) => entry.metadata.location === 'settings')
    .sort(compareSettingsPages);
  // Feature 分区多为 lazy chunk；用 transition 切换，首次加载期间保留当前分区，
  // 而不是让路由级 Suspense 把整页替换成加载态。
  const selectSection = useCallback((section: SettingsSectionId) => {
    startTransition(() => onNavigate({ sectionId: section, path: [] }));
  }, [onNavigate]);
  const selectedPage = pages.find((entry) => entry.metadata.sectionId === location.sectionId)
    ?? pages.find((entry) => entry.metadata.sectionId === 'general');
  const resolvedSection = selectedPage?.metadata.sectionId ?? 'general';
  const pageNavigation = useMemo<SettingsPageNavigation>(() => ({
    path: location.sectionId === resolvedSection ? location.path : [],
    navigate: (path) => startTransition(() => onNavigate({ sectionId: resolvedSection, path })),
  }), [location, onNavigate, resolvedSection]);
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  // Descendant layout effects run before an ancestor ref attaches. Publishing
  // the viewport node ensures restoration also subscribes on the first visit.
  const scrollContainer = useMemo(() => ({ current: scrollElement }), [scrollElement]);
  const translateFeature: RendererTranslate = t;

  const defaultContent = resolvedSection === 'general' ? (
      <GeneralSettings config={config} onSave={onSaveRuntimePreferences} />
    ) : resolvedSection === 'browser' ? (
      <BrowserLinkSettings config={config} onSave={onSaveRuntimePreferences} />
    ) : resolvedSection === 'shortcuts' ? (
      <KeyboardShortcutsSettings />
    ) : resolvedSection === 'taskModels' ? (
      config ? (
        <TaskModelSettings config={config} onSave={onSaveRuntimePreferences} />
      ) : (
        <EmptyState title={t('settings.configUnavailable')} />
      )
    ) : resolvedSection === 'archives' ? (
      <ArchivedThreadsSettings
        threads={archivedThreads}
        onDeleteAll={onDeleteAllArchivedThreads}
        onDelete={onDeleteArchivedThread}
        onRestore={onRestoreArchivedThread}
      />
    ) : resolvedSection === 'storage' ? (
      <StorageSettings />
    ) : resolvedSection === 'worktrees' ? (
      <WorktreeSettings {...worktreeSettings} />
    ) : resolvedSection === 'personalization' ? (
      config ? (
        <PersonalizationSettings config={config} onSavePreferences={onSaveRuntimePreferences} />
      ) : (
        <EmptyState title={t('settings.configUnavailable')} />
      )
    ) : resolvedSection === 'experimental' ? (
      config ? (
        <ExperimentalSettings config={config} onSave={onSaveRuntimePreferences} />
      ) : (
        <EmptyState title={t('settings.configUnavailable')} />
      )
    ) : resolvedSection === 'about' ? (
      null
    ) : resolvedSection === 'runtime' && config ? (
      <RuntimePolicySettings
        config={config}
        onSave={onSaveRuntimePreferences}
      />
    ) : resolvedSection === 'runtime' ? (
      <EmptyState title={t('settings.configUnavailable')} />
    ) : (
      <EmptyState title={t('settings.configUnavailable')} />
    );

  const trailingContent = resolvedSection === 'runtime' && config ? (
    <RuntimeAdvancedSettings
      config={config}
      onSave={onSaveRuntimePreferences}
    />
  ) : null;

  const title = selectedPage
    ? translateSettingsKey(t, selectedPage.metadata.titleKey)
    : t('settings.configUnavailable');
  const description = selectedPage?.metadata.descriptionKey
    ? translateSettingsKey(t, selectedPage.metadata.descriptionKey)
    : undefined;

  return (
    <SettingsPageNavigationProvider value={pageNavigation}>
      <SettingsSidebar
        activeSection={resolvedSection}
        pages={pages}
        onSelectSection={selectSection}
        onReturnToApp={onReturnToApp}
      />
      <main className="desktop-settings-panel">
        <section
          ref={setScrollElement}
          data-settings-scroll-container=""
          className={`chat-user-settings__content ${
            selectedPage?.metadata.layout === 'wide' ? 'chat-user-settings__content--wide' : ''
          }`}
          data-settings-feature={selectedPage?.owner.featureId}
          data-settings-section={resolvedSection}
        >
          {/* 常驻于分区之外：首次进入时 lazy 分区只留空内容区，不冒泡到路由级兜底；
              页内切换时配合 transition 保留旧分区直到 chunk 就绪。 */}
          <Suspense fallback={null}>
            <SettingsSectionExtensionOutlet
              key={resolvedSection}
              sectionId={resolvedSection}
              scrollContainer={scrollContainer}
              trailingContent={trailingContent}
              translate={translateFeature}
              ui={settingsViewUi}
            >
              {selectedPage?.metadata.pageHeading !== 'view' ? (
                <SettingsPageHeading description={description} title={title} />
              ) : null}
              {selectedPage ? (
                <RendererOwnedKeyedSlot
                  entryKey={selectedPage.key}
                  slot={settingsPageSlot}
                  props={{
                    renderDefault: () => defaultContent,
                    sectionId: resolvedSection,
                    translate: translateFeature,
                    ui: settingsViewUi,
                  }}
                />
              ) : defaultContent}
            </SettingsSectionExtensionOutlet>
          </Suspense>
        </section>
      </main>
    </SettingsPageNavigationProvider>
  );
}

export function SettingsSidebar({
  activeSection,
  pages,
  onSelectSection,
  onReturnToApp,
}: {
  activeSection: SettingsSectionId;
  pages: readonly SettingsPageEntryDescriptor[];
  onSelectSection: (section: SettingsSectionId) => void;
  onReturnToApp(): void;
}) {
  const { t } = useI18n();
  const byGroup = partitionSettingsPages(pages);
  return (
    <AppSidebar as="nav" className="app-sidebar--list desktop-settings-sidebar chat-user-settings__nav">
      <Button variant="ghost" className="app-sidebar__item" onClick={onReturnToApp}>
        <ArrowLeft className="app-sidebar__item-icon" size={16} aria-hidden="true" />
        <span className="app-sidebar__item-label">{t('settings.backToApp')}</span>
      </Button>
      <div className="chat-user-settings__tabs">
        {settingsSectionGroups.map((group) => {
          const groupPages = byGroup.get(group.id);
          if (!groupPages?.length) return null;
          const titleId = `settings-sidebar-group-${group.id}`;
          return (
            <div
              key={group.id}
              aria-labelledby={titleId}
              className="chat-user-settings__tab-group"
              role="group"
            >
              <div id={titleId} className="app-sidebar__group-heading">
                {t(group.labelKey)}
              </div>
              <div className="app-sidebar__list">
                {groupPages.map((page) => (
                  <SettingsPageButton
                    key={page.entryId}
                    active={activeSection === page.metadata.sectionId}
                    page={page}
                    translate={t}
                    onSelect={() => onSelectSection(page.metadata.sectionId)}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </AppSidebar>
  );
}

function SettingsPageButton({
  active,
  onSelect,
  page,
  translate,
}: Readonly<{
  active: boolean;
  onSelect(): void;
  page: SettingsPageEntryDescriptor;
  translate: ReturnType<typeof useI18n>['t'];
}>) {
  const Icon = page.metadata.icon ?? Box;
  return (
    <Button variant="ghost" className={`app-sidebar__item${active ? ' is-active' : ''}`} type="button"
      aria-current={active ? 'page' : undefined} onClick={onSelect}>
      <Icon className="app-sidebar__item-icon" size={16} aria-hidden="true" />
      <span className="app-sidebar__item-label">{translateSettingsKey(translate, page.metadata.titleKey)}</span>
    </Button>
  );
}

function partitionSettingsPages(pages: readonly SettingsPageEntryDescriptor[]) {
  const knownGroups = new Set(settingsSectionGroups.map((group) => group.id));
  const byGroup = new Map<string, SettingsPageEntryDescriptor[]>();
  for (const page of pages) {
    const requested = page.metadata.navigationGroupId;
    const groupId = requested && knownGroups.has(requested) ? requested : 'features';
    const group = byGroup.get(groupId) ?? [];
    group.push(page);
    byGroup.set(groupId, group);
  }
  for (const group of byGroup.values()) group.sort(compareSettingsPages);
  return byGroup;
}

function compareSettingsPages(left: SettingsPageEntryDescriptor, right: SettingsPageEntryDescriptor): number {
  return left.metadata.order - right.metadata.order || left.entryId.localeCompare(right.entryId);
}

function translateSettingsKey(translate: ReturnType<typeof useI18n>['t'], key: string): string {
  return key.startsWith('feature.')
    ? (translate as RendererTranslate)(key as `feature.${string}`)
    : translate(key as MessageKey);
}
