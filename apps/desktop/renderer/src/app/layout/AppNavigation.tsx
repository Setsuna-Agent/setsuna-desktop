import { rendererPluginViewKey, shellSidebarAvatarSlot, shellSidebarPluginEntrySlot, type ShellSidebarPluginEntrySlotProps } from '@setsuna-desktop/renderer-contracts/shell';
import { Popover } from '@setsuna-desktop/renderer-ui';
import { Gauge, Info, Keyboard, Moon, Pin, Plus, Search, Sun } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type Ref, type RefObject } from 'react';
import appIcon from '../../../../../../assets/build/icon.png';
import { usePluginManagementFeatureSnapshot } from '../../composition/PluginManagementFeatureBoundary.js';
import { usePluginAppCatalog } from '../../kernel/declarative-plugin-ui/app-appearance/usePluginAppCatalog.js';
import { PluginAppOrderProvider } from '../../kernel/declarative-plugin-ui/app-order/PluginAppOrderProvider.js';
import { rendererPluginSidebarEntryId } from '../../kernel/declarative-plugin-ui/plugin-identity.js';
import { RendererOwnedListSlot, RendererOwnedSingleSlot, useRendererOwnedSlots } from '../../kernel/renderer-plugins/RendererKernelProvider.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { useResolvedThemeMode } from '../../shared/preferences/useThemeTransition.js';
import type { KeyboardShortcutCommandId } from '../../shared/shortcuts/keyboardShortcutCommands.js';
import { ShortcutHint, ShortcutTooltip } from '../../shared/ui/ShortcutTooltip.js';
import { AppSidebarPortal } from '../../shared/ui/AppSidebar.js';
import { AppTooltip, Button, IconButton } from '../../shared/ui/primitives.js';
import { PresetAvatar } from '../../shared/ui/icon-avatars/PresetAvatar.js';
import { CreatePluginAppDialog } from '../app-creation/CreatePluginAppDialog.js';
import { usePluginAppCreation, type CreatePluginAppChat } from '../app-creation/usePluginAppCreation.js';
import { SidebarNavigationFooter } from '../sidebar/SidebarNavigationFooter.js';
import { SidebarOrderProvider } from '../sidebar/SidebarOrderProvider.js';
import { SidebarUserDialog, type SidebarUserDialogName } from '../sidebar/SidebarUserDialog.js';
import { readStoredSidebarIds, useStoredSidebarIds } from '../sidebar/useStoredSidebarIds.js';
import type { MainView } from '../types.js';
import { AppNavigationIcon, type AppNavigationIconName } from './AppNavigationIcon.js';

const NO_PLUGINS = [] as const;

function readLegacyNavigationPins(): string[] {
  // The previous footer always included these three routes outside the saved pins.
  return ['pull-requests', 'capabilities', 'automation', ...readStoredSidebarIds('setsuna-pinned-navigation-entries', () => ['settings'])];
}

export function AppNavigation({
  footer,
  sidebarDocked = Boolean(footer),
  activeView,
  designCanvasOpen = activeView === 'design',
  activeProjectId,
  activeThreadId,
  selectedPluginViewKey,
  searchOpen,
  searchTriggerRef,
  runtimeActivityTriggerRef,
  onToggleTheme,
  onToggleSearch,
  onOpenChat,
  onOpenCapabilities,
  onOpenPullRequests,
  onOpenAutomation,
  onOpenPluginView,
  onRefreshPluginView,
  onViewPlugin,
  onCreateApp,
  onFocusComposer,
  onOpenRuntimeActivity,
  onOpenSettings,
}: {
  footer: HTMLDivElement | null;
  sidebarDocked?: boolean;
  activeView: MainView;
  designCanvasOpen?: boolean;
  activeProjectId: string | null;
  activeThreadId?: string;
  selectedPluginViewKey: string | null;
  searchOpen: boolean;
  searchTriggerRef: Ref<HTMLButtonElement>;
  runtimeActivityTriggerRef: RefObject<HTMLButtonElement>;
  onToggleTheme(event: { currentTarget: HTMLElement }): void;
  onToggleSearch(): void;
  onOpenChat(): void;
  onOpenCapabilities(): void;
  onOpenPullRequests(): void;
  onOpenAutomation(): void;
  onOpenPluginView(viewKey: string): void;
  onRefreshPluginView(viewKey: string): void;
  onViewPlugin(pluginId: string): void;
  onCreateApp: CreatePluginAppChat;
  onFocusComposer(): void;
  onOpenRuntimeActivity(): void;
  onOpenSettings(): void;
}) {
  const { t } = useI18n();
  const creation = usePluginAppCreation(onCreateApp, onFocusComposer);
  const { ids: pinnedEntries, toggle: togglePin } = useStoredSidebarIds(
    'setsuna-pinned-navigation-entries-v2', 'sidebar.navigationSaveFailed', readLegacyNavigationPins,
  );
  const { plugins } = usePluginManagementFeatureSnapshot();
  const slots = useRendererOwnedSlots();
  const pinnedAppIds = footer ? slots.listEntryIds(shellSidebarPluginEntrySlot).filter((id) => pinnedEntries.has(id)) : [];
  const pluginApps = usePluginAppCatalog(pinnedAppIds.length ? plugins : NO_PLUGINS, pinnedEntries);
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<SidebarUserDialogName | null>(null);
  const handingOffFocus = useRef(false);
  const dark = useResolvedThemeMode() === 'dark';
  useEffect(() => setOpen(false), [footer, designCanvasOpen]);
  const label = t('sidebar.moreActions');
  const launch = (action: () => void) => {
    setOpen(false);
    action();
  };
  const openDialog = (action: () => void) => {
    if (open) {
      // Let the destination take focus instead of restoring focus to the menu trigger.
      handingOffFocus.current = true;
      runtimeActivityTriggerRef.current?.focus();
    }
    launch(action);
  };
  const route = (id: AppNavigationIconName, label: string, commandId: KeyboardShortcutCommandId, onSelect: () => void) => ({
    id, label, commandId, onSelect, current: activeView === id,
    icon: <AppNavigationIcon name={id} />,
  });
  const home = route('chat', t('sidebar.chats'), 'app.openChat', onOpenChat);
  const titlebarHome = { ...home, label: t('shortcuts.command.openChat') };
  const searchLabel = t('sidebar.search');
  const renderTitlebarButton = ({ icon, label, commandId, onSelect }: typeof home) => (
    <ShortcutTooltip placement="bottom" commandId={commandId} label={label}>
      <IconButton label={label} title="" className="app-shell-icon-control" onClick={() => launch(onSelect)}>{icon}</IconButton>
    </ShortcutTooltip>
  );
  const titlebarSearch = (
    <ShortcutTooltip placement="bottom" commandId="app.searchChats" label={searchLabel}>
      <IconButton
        ref={searchTriggerRef}
        label={searchLabel}
        title=""
        className="app-shell-icon-control"
        aria-haspopup="dialog"
        aria-expanded={searchOpen}
        onClick={() => launch(onToggleSearch)}
      >
        <Search size={16} aria-hidden="true" />
      </IconButton>
    </ShortcutTooltip>
  );
  const routes = [
    home,
    route('pull-requests', 'PR', 'app.openPullRequests', onOpenPullRequests),
    route('capabilities', t('sidebar.plugins'), 'app.openCapabilities', onOpenCapabilities),
    route('automation', t('feature.automation.title'), 'app.openAutomation', onOpenAutomation),
  ];
  const createApp: NavigationEntry = { id: 'create-app', label: t('appCreation.title'), icon: <Plus size={16} />, dialog: true, onSelect: creation.show };
  const about: NavigationEntry = {
    id: 'about', label: t('shell.menu.about'), menuLabel: t('settings.section.about'), icon: <Info size={16} aria-hidden="true" />,
    dialog: true, onSelect: () => setDialog('about'),
  };
  const systemEntries: NavigationEntry[] = [
    {
      id: 'theme', label: t(dark ? 'sidebar.switchToLightTheme' : 'sidebar.switchToDarkTheme'), commandId: 'app.toggleTheme',
      icon: dark ? <Sun size={16} /> : <Moon size={16} />, onSelect: onToggleTheme,
    },
    { ...route('settings', t('sidebar.openSettings'), 'app.openSettings', onOpenSettings), menuLabel: t('settings.title') },
    { id: 'runtime-activity', label: t('feature.runtimeActivity.title'), commandId: 'app.toggleRuntimeActivity', icon: <Gauge size={16} />, dialog: true, onSelect: onOpenRuntimeActivity },
    { id: 'keyboard-shortcuts', label: t('settings.section.shortcuts'), icon: <Keyboard size={16} />, dialog: true, onSelect: () => setDialog('shortcuts') },
  ];
  const appsById = new Map(pluginApps.map((app) => [rendererPluginSidebarEntryId(app.pluginId, app.contributionId), app]));
  const pinnedApps = pinnedAppIds.flatMap<NavigationEntry>((id) => {
    const app = appsById.get(id);
    if (!app) return [];
    const viewKey = rendererPluginViewKey(app.pluginId, app.contributionId);
    return [{ id, label: app.name, current: activeView === 'plugin' && selectedPluginViewKey === viewKey,
      icon: <PresetAvatar avatar={app.avatar} color={app.avatarColor} />, onSelect: () => onOpenPluginView(viewKey) }];
  });
  const pinnedShortcuts = [
    ...[...routes, ...systemEntries].filter(({ id }) => id === home.id || pinnedEntries.has(id)),
    ...pinnedApps,
  ];
  const select = (entry: NavigationEntry, event: MouseEvent<HTMLButtonElement>) => {
    const run = () => entry.onSelect(event);
    if (entry.dialog) openDialog(run);
    else launch(run);
  };
  const renderPin = (id: string, name: string) => {
    const pinned = pinnedEntries.has(id);
    const pinLabel = t('sidebar.pinNavigationEntry', { name });
    return <AppTooltip title={pinned ? t('sidebar.unpinNavigationEntry', { name }) : pinLabel} placement="right">
      <IconButton label={pinLabel} title="" aria-pressed={pinned} className="app-navigation__pin" onClick={() => togglePin(id)}>
        <Pin size={14} fill={pinned ? 'currentColor' : 'none'} aria-hidden="true" />
      </IconButton>
    </AppTooltip>;
  };
  const renderMenuRow = (entry: NavigationEntry, { pinnable, keepOpen }: { pinnable?: boolean; keepOpen?: boolean } = {}) => (
    <div className="app-navigation__menu-row" key={entry.id}>
      <NavigationButton entry={entry} onClick={keepOpen ? entry.onSelect : (event) => select(entry, event)} />
      {pinnable ? renderPin(entry.id, entry.label) : null}
    </div>
  );
  const pluginNavigation: ShellSidebarPluginEntrySlotProps = {
    activeViewKey: activeView === 'plugin' ? selectedPluginViewKey : null,
    ...(activeProjectId ? { projectId: activeProjectId } : {}),
    ...(activeThreadId ? { threadId: activeThreadId } : {}),
    onOpen: (key) => launch(() => onOpenPluginView(key)),
    onRefresh: onRefreshPluginView,
    onViewPlugin: (pluginId) => launch(() => onViewPlugin(pluginId)),
    onModifyApp: (app) => openDialog(() => { void creation.modify(app); }),
  };
  const menu = (
    <>
      <div className="app-navigation__section" role="group" aria-label={t('sidebar.menu.navigation')}>
        {routes.map((entry) => renderMenuRow(entry, { pinnable: entry.id !== home.id, keepOpen: true }))}
      </div>
      <div className="sd-menu__separator" role="separator" />
      <div className="app-navigation__section" role="group" aria-label={t('sidebar.menu.apps')}>
        <PluginAppOrderProvider>
          <RendererOwnedListSlot slot={shellSidebarPluginEntrySlot} props={{ ...pluginNavigation, renderPin }} />
        </PluginAppOrderProvider>
        {renderMenuRow(createApp)}
      </div>
      <div className="sd-menu__separator" role="separator" />
      <div className="app-navigation__section" role="group" aria-label={t('settings.group.system')}>
        {systemEntries.map((entry) => renderMenuRow(entry, { pinnable: true }))}
        {renderMenuRow(about)}
      </div>
    </>
  );
  // 菜单与触发按钮左侧对齐，在按钮上方向右展开。
  const trigger = (
    <AppTooltip title={label} placement="top" disabled={open}>
      <Popover content={menu} contentLabel={label} className="app-navigation-popover sd-menu-surface"
        placement="topLeft" sideOffset={4} open={open} onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          if (!handingOffFocus.current) return;
          handingOffFocus.current = false;
          event.preventDefault();
        }}>
        <Button ref={runtimeActivityTriggerRef} variant="ghost" className="app-shell-icon-control app-navigation__trigger"
          type="button" aria-label={label}>
          <span className="app-navigation__avatar app-shortcut-avatar" aria-hidden="true">
            <RendererOwnedSingleSlot slot={shellSidebarAvatarSlot} props={{
              renderDefault: () => <img className="app-navigation__logo" src={appIcon} alt="" width={18} height={18} draggable={false} />,
            }} />
          </span>
        </Button>
      </Popover>
    </AppTooltip>
  );
  // 设计画布、设置和内置应用页需要明确的返回入口；快捷栏收起时也不能把 home 去掉。
  const showTitlebarHome = activeView === 'settings' || designCanvasOpen
    || (!sidebarDocked && (activeView === 'design' || activeView === 'plugin'));

  return <>
    {showTitlebarHome ? renderTitlebarButton(titlebarHome) : null}
    {!designCanvasOpen ? titlebarSearch : null}
    {footer ? <AppSidebarPortal container={footer}>
      <SidebarOrderProvider>
        <SidebarNavigationFooter menu={trigger} items={pinnedShortcuts.map((entry) => ({
          id: entry.id, fixed: entry.id === home.id, current: entry.current,
          button: <NavigationButton entry={entry} iconOnly onClick={(event) => select(entry, event)} />,
        }))} />
      </SidebarOrderProvider>
    </AppSidebarPortal> : null}
    <CreatePluginAppDialog creation={creation} />
    <SidebarUserDialog name={dialog} onClose={() => setDialog(null)} />
  </>;
}

type NavigationEntry = {
  id: string;
  icon: ReactNode;
  label: string;
  menuLabel?: string;
  commandId?: KeyboardShortcutCommandId;
  current?: boolean;
  dialog?: boolean;
  onSelect(event: MouseEvent<HTMLButtonElement>): void;
};

function NavigationButton({ entry: { icon, label, menuLabel, commandId, current, dialog }, iconOnly = false, onClick }: {
  entry: NavigationEntry;
  iconOnly?: boolean;
  onClick(event: MouseEvent<HTMLButtonElement>): void;
}) {
  const button = (
    <Button variant="ghost" className={`app-navigation__button${iconOnly ? '' : ' sd-menu__item'}${current ? ' is-active' : ''}`}
      aria-label={label} aria-current={current ? 'page' : undefined} aria-haspopup={dialog ? 'dialog' : undefined} onClick={onClick}>
      {icon}
      {iconOnly ? null : <span className="app-navigation__entry-label">{menuLabel ?? label}</span>}
      {!iconOnly && commandId ? <ShortcutHint className="app-navigation__shortcut" commandId={commandId} /> : null}
    </Button>
  );
  if (!iconOnly) return button;
  return commandId
    ? <ShortcutTooltip commandId={commandId} label={label} placement="top">{button}</ShortcutTooltip>
    : <AppTooltip title={label} placement="top">{button}</AppTooltip>;
}
