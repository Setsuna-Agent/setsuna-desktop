import { rendererPluginViewKey, shellSidebarPluginEntrySlot, type ShellSidebarPluginEntrySlotProps } from '@setsuna-desktop/renderer-contracts/shell';
import { Popover, Switch } from '@setsuna-desktop/renderer-ui';
import { Gauge, Keyboard, Moon, MoreHorizontal, Pin, Plus, Search, Sun } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type Ref, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { usePluginManagementFeatureSnapshot } from '../../composition/PluginManagementFeatureBoundary.js';
import { usePluginAppCatalog } from '../../kernel/declarative-plugin-ui/app-appearance/usePluginAppCatalog.js';
import { PluginAppOrderProvider } from '../../kernel/declarative-plugin-ui/app-order/PluginAppOrderProvider.js';
import { rendererPluginSidebarEntryId } from '../../kernel/declarative-plugin-ui/plugin-identity.js';
import { RendererOwnedListSlot, useRendererOwnedSlots } from '../../kernel/renderer-plugins/RendererKernelProvider.js';
import { useI18n } from '../../shared/i18n/I18nProvider.js';
import { useResolvedThemeMode } from '../../shared/preferences/useThemeTransition.js';
import type { KeyboardShortcutCommandId } from '../../shared/shortcuts/keyboardShortcutCommands.js';
import { ShortcutTooltip } from '../../shared/ui/ShortcutTooltip.js';
import { AppTooltip, Button, IconButton } from '../../shared/ui/primitives.js';
import { PresetAvatar } from '../../shared/ui/icon-avatars/PresetAvatar.js';
import { CreatePluginAppDialog } from '../app-creation/CreatePluginAppDialog.js';
import { usePluginAppCreation, type CreatePluginAppChat } from '../app-creation/usePluginAppCreation.js';
import { FloatingSidebarNavigation, useFloatingSidebarNavigation } from '../sidebar/FloatingSidebarNavigation.js';
import { SidebarNavigationFooter } from '../sidebar/SidebarNavigationFooter.js';
import { SidebarOrderProvider } from '../sidebar/SidebarOrderProvider.js';
import { SidebarAboutIcon, SidebarUserDialog, type SidebarUserDialogName } from '../sidebar/SidebarUserDialog.js';
import { readStoredSidebarIds, useStoredSidebarIds } from '../sidebar/useStoredSidebarIds.js';
import type { MainView } from '../types.js';
import { AppNavigationIcon, type AppNavigationIconName } from './AppNavigationIcon.js';

const ALWAYS_PINNED_ENTRY_ID = 'chat';
const DEFAULT_PINNED_ENTRIES = [ALWAYS_PINNED_ENTRY_ID, 'pull-requests', 'capabilities', 'automation'];
const NO_PLUGINS = [] as const;

function shortcutBarRect(trigger: HTMLElement): DOMRect {
  return (trigger.closest('.app-navigation__shortcuts') ?? trigger).getBoundingClientRect();
}

export function AppNavigation({
  footer,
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
  const floating = useFloatingSidebarNavigation();
  const toolbarTarget = floating.enabled && typeof document !== 'undefined' ? document.body : footer;
  // 快捷入口只跟随侧栏底栏或浮动面板，侧栏收起后不再占用窗口标题栏。
  const showNavigation = Boolean(toolbarTarget);
  const [defaultPins] = useState(() => {
    const hiddenEntries = readStoredSidebarIds('setsuna-hidden-navigation-entries');
    return DEFAULT_PINNED_ENTRIES.filter((id) => id === ALWAYS_PINNED_ENTRY_ID || !hiddenEntries.has(id));
  });
  const { ids: pinnedEntries, toggle: togglePin } = useStoredSidebarIds('setsuna-pinned-navigation-entries', 'sidebar.navigationSaveFailed', defaultPins);
  const { plugins } = usePluginManagementFeatureSnapshot();
  const slots = useRendererOwnedSlots();
  const pinnedAppIds = showNavigation ? slots.listEntryIds(shellSidebarPluginEntrySlot).filter((id) => pinnedEntries.has(id)) : [];
  const pluginApps = usePluginAppCatalog(pinnedAppIds.length ? plugins : NO_PLUGINS, pinnedEntries);
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<SidebarUserDialogName | null>(null);
  const handingOffFocus = useRef(false);
  const focusMovedToolbar = useRef(false);
  const dark = useResolvedThemeMode() === 'dark';
  useEffect(() => setOpen(false), [toolbarTarget, designCanvasOpen]);
  useLayoutEffect(() => {
    if (!focusMovedToolbar.current) return;
    focusMovedToolbar.current = false;
    runtimeActivityTriggerRef.current?.focus();
  }, [floating.enabled, runtimeActivityTriggerRef]);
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
    route('pull-requests', 'Pull Request', 'app.openPullRequests', onOpenPullRequests),
    route('capabilities', t('sidebar.plugins'), 'app.openCapabilities', onOpenCapabilities),
    route('automation', t('feature.automation.title'), 'app.openAutomation', onOpenAutomation),
  ];
  const actions: NavigationEntry[] = [
    { id: 'create-app', label: t('appCreation.title'), icon: <Plus size={16} />, dialog: true, onSelect: creation.show },
    { id: 'theme', label: t(dark ? 'sidebar.switchToLightTheme' : 'sidebar.switchToDarkTheme'), commandId: 'app.toggleTheme',
      icon: dark ? <Sun size={16} /> : <Moon size={16} />, onSelect: onToggleTheme },
    route('settings', t('sidebar.openSettings'), 'app.openSettings', onOpenSettings),
    { id: 'runtime-activity', label: t('feature.runtimeActivity.title'), icon: <Gauge size={16} />, dialog: true, onSelect: onOpenRuntimeActivity },
    { id: 'keyboard-shortcuts', label: t('settings.section.shortcuts'), icon: <Keyboard size={16} />, dialog: true, onSelect: () => setDialog('shortcuts') },
    { id: 'about', label: t('shell.menu.about'), icon: <SidebarAboutIcon />, dialog: true, onSelect: () => setDialog('about') },
  ];
  const appsById = new Map(pluginApps.map((app) => [rendererPluginSidebarEntryId(app.pluginId, app.contributionId), app]));
  const pinnedApps = pinnedAppIds.flatMap<NavigationEntry>((id) => {
    const app = appsById.get(id);
    if (!app) return [];
    const viewKey = rendererPluginViewKey(app.pluginId, app.contributionId);
    return [{ id, label: app.name, current: activeView === 'plugin' && selectedPluginViewKey === viewKey,
      icon: <PresetAvatar avatar={app.avatar} color={app.avatarColor} />, onSelect: () => onOpenPluginView(viewKey) }];
  });
  const pinnedShortcuts = [...routes, ...actions]
    .filter(({ id }) => id === ALWAYS_PINNED_ENTRY_ID || pinnedEntries.has(id))
    .concat(pinnedApps);
  const select = (entry: NavigationEntry, event: MouseEvent<HTMLButtonElement>) => {
    const run = () => entry.onSelect(event);
    if (entry.dialog) openDialog(run);
    else launch(run);
  };
  const renderPin = (id: string, name: string) => {
    if (id === ALWAYS_PINNED_ENTRY_ID) return null;
    const pinned = pinnedEntries.has(id);
    const pinLabel = t('sidebar.pinNavigationEntry', { name });
    return <AppTooltip title={pinned ? t('sidebar.unpinNavigationEntry', { name }) : pinLabel} placement="right">
      <IconButton label={pinLabel} title="" aria-pressed={pinned} className="app-navigation__pin" onClick={() => togglePin(id)}>
        <Pin size={14} fill={pinned ? 'currentColor' : 'none'} aria-hidden="true" />
      </IconButton>
    </AppTooltip>;
  };
  const renderMenuEntry = (entry: NavigationEntry) => (
    <div className="app-navigation__menu-row" key={entry.id}>
      <NavigationButton entry={entry} onClick={(event) => select(entry, event)} />
      {renderPin(entry.id, entry.label)}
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
    <div className="app-navigation__menu">
      <div className="app-navigation__floating-setting">
        <span>{t('sidebar.floatingNavigation')}</span>
        <Switch label={t('sidebar.floatingNavigation')} checked={floating.enabled} onCheckedChange={(enabled) => {
          if (!floating.update({ enabled })) return;
          focusMovedToolbar.current = true;
          setOpen(false);
        }} />
      </div>
      <div className="app-navigation__menu-actions">{routes.map(renderMenuEntry)}</div>
      <div className="app-navigation__plugins" role="group" aria-label={t('sidebar.pluginFeatures')}>
        <PluginAppOrderProvider>
          <RendererOwnedListSlot slot={shellSidebarPluginEntrySlot} props={{ ...pluginNavigation, renderPin }} />
        </PluginAppOrderProvider>
      </div>
      <div className="app-navigation__menu-actions">{actions.map(renderMenuEntry)}</div>
    </div>
  );
  const trigger = (
    <AppTooltip title={label} placement="top" disabled={open}>
      <Popover content={menu} contentLabel={label} className="app-navigation-popover"
        placement={floating.enabled ? 'topRight' : 'topLeft'}
        getAnchorRect={floating.enabled ? undefined : shortcutBarRect} open={open} onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          if (!handingOffFocus.current) return;
          handingOffFocus.current = false;
          event.preventDefault();
        }}>
        <Button ref={runtimeActivityTriggerRef} variant="ghost" className="app-shell-icon-control app-navigation__trigger"
          type="button" aria-label={label}>
          <MoreHorizontal size={16} />
        </Button>
      </Popover>
    </AppTooltip>
  );
  const toolbarProps = { menu: trigger, items: pinnedShortcuts.map((entry) => ({
    id: entry.id,
    fixed: entry.id === ALWAYS_PINNED_ENTRY_ID,
    button: <NavigationButton entry={entry} iconOnly tooltipPlacement="top" onClick={(event) => select(entry, event)} />,
  })) };
  const toolbar = showNavigation ? (
    <SidebarOrderProvider>
      {floating.enabled && toolbarTarget ? <FloatingSidebarNavigation {...toolbarProps} position={floating.position}
        onMove={(position) => { floating.update({ position }); }} /> : <SidebarNavigationFooter {...toolbarProps} />}
    </SidebarOrderProvider>
  ) : null;

  // 设计画布、设置和侧栏应用页需要明确的返回入口；快捷栏收起时也不能把 home 去掉。
  const showTitlebarHome = activeView === 'settings' || designCanvasOpen
    || (!showNavigation && (activeView === 'design' || activeView === 'plugin'));

  return <>
    {showTitlebarHome ? renderTitlebarButton(titlebarHome) : null}
    {!designCanvasOpen ? titlebarSearch : null}
    {toolbarTarget ? createPortal(toolbar, toolbarTarget) : null}
    <CreatePluginAppDialog creation={creation} />
    <SidebarUserDialog name={dialog} onClose={() => setDialog(null)} />
  </>;
}

type NavigationEntry = {
  id: string;
  icon: ReactNode;
  label: string;
  commandId?: KeyboardShortcutCommandId;
  current?: boolean;
  dialog?: boolean;
  onSelect(event: MouseEvent<HTMLButtonElement>): void;
};

function NavigationButton({ entry: { icon, label, commandId, current, dialog }, iconOnly = false, tooltipPlacement = 'top', onClick }: {
  entry: NavigationEntry;
  iconOnly?: boolean;
  tooltipPlacement?: 'top' | 'bottom';
  onClick(event: MouseEvent<HTMLButtonElement>): void;
}) {
  const button = (
    <Button variant="ghost" className={`app-navigation__button${current ? ' is-active' : ''}`}
      aria-label={label} aria-current={current ? 'page' : undefined} aria-haspopup={dialog ? 'dialog' : undefined} onClick={onClick}>
      {icon}
      {iconOnly ? null : <span className="app-navigation__entry-label">{label}</span>}
    </Button>
  );
  if (!iconOnly) return button;
  return commandId
    ? <ShortcutTooltip commandId={commandId} label={label} placement={tooltipPlacement}>{button}</ShortcutTooltip>
    : <AppTooltip title={label} placement={tooltipPlacement}>{button}</AppTooltip>;
}
