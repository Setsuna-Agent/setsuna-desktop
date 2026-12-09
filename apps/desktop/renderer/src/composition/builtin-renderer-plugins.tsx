import {
  declareRendererChildSlot,
  defineRendererPlugin,
  type RendererPluginDefinition,
  type RendererSingleSlot,
} from '@setsuna-desktop/feature-core/renderer';
import type { Disposer } from '@setsuna-desktop/feature-core/scope';
import { capabilitiesSidebarSlot } from '@setsuna-desktop/renderer-contracts/capabilities';
import {
  chatComposerSlot,
  chatComposerStatusSlot,
  chatConversationSlot,
  chatDetailsSlot,
} from '@setsuna-desktop/renderer-contracts/chat';
import {
  registerSettingsPage,
  registerSettingsPageExtension,
  settingsPageKey,
  settingsPageExtensionSlot,
  settingsPageSlot,
} from '@setsuna-desktop/renderer-contracts/settings';
import {
  Archive,
  FlaskConical,
  GitFork,
  HardDrive,
  Info,
  Keyboard,
  SlidersHorizontal,
  Sparkles,
  Workflow,
  Wrench,
} from 'lucide-react';
import {
  appReadySlot,
  shellOverlaySlot,
  shellPluginPageSlot,
  shellRouteSlot,
  shellSidebarAvatarSlot,
  shellSidebarPluginEntrySlot,
  shellSidebarSlot,
  shellTopbarActionsSlot,
  shellTopbarActionSlot,
  shellTopbarTitleSlot,
  shellWorkspaceToolbarSlot,
  type RendererAppRouteId,
} from '@setsuna-desktop/renderer-contracts/shell';
import {
  RENDERER_WORKSPACE_PANEL_TYPES,
  workspacePanelSlot,
} from '@setsuna-desktop/renderer-contracts/workspace';
import { RendererOwnedSlotsProvider } from '../kernel/renderer-plugins/RendererKernelProvider.js';
import type { RendererPluginRuntime } from '../kernel/renderer-plugins/runtime.js';
import type { ReactNode } from 'react';
import { RendererPluginInspectorSettings } from './renderer-plugins/RendererPluginInspectorSettings.js';
import { FeatureRecoveryShell } from './FeatureRecoveryShell.js';

const REQUIRED_APP_ROUTE_IDS: readonly RendererAppRouteId[] = Object.freeze([
  'chat',
  'design',
  'settings',
  'capabilities',
  'plugin',
  'automation',
]);

const CORE_SETTINGS_PAGES = Object.freeze([
  ['general', 'preferences', 100, 'settings.section.general', SlidersHorizontal],
  ['shortcuts', 'preferences', 200, 'settings.section.shortcuts', Keyboard, 'settings.section.shortcutsDescription'],
  ['personalization', 'preferences', 300, 'settings.section.personalization', Sparkles],
  ['taskModels', 'models-and-usage', 200, 'settings.section.taskModels', Workflow, 'settings.section.taskModelsDescription'],
  ['worktrees', 'workspace', 200, 'settings.section.worktrees', GitFork],
  ['archives', 'data-management', 200, 'settings.section.archives', Archive],
  ['storage', 'data-management', 300, 'storage.title', HardDrive],
  ['runtime', 'system', 100, 'settings.section.runtime', Wrench],
  ['experimental', 'system', 150, 'settings.section.experimental', FlaskConical],
  ['about', 'system', 200, 'settings.section.about', Info],
] as const);

const REQUIRED_SETTINGS_PAGE_KEYS = Object.freeze(
  CORE_SETTINGS_PAGES.map(([sectionId]) => settingsPageKey('settings', sectionId)),
);

const REQUIRED_CAPABILITIES_PAGE_KEYS = Object.freeze([
  settingsPageKey('capabilities', 'plugins'),
  settingsPageKey('capabilities', 'skills'),
  settingsPageKey('capabilities', 'mcp'),
]);

const CAPABILITIES_FEATURE_ID_BY_SECTION: Readonly<Record<string, string>> = Object.freeze({
  mcp: 'mcp',
  plugins: 'plugin-management',
  skills: 'skills',
});

const HOST_WORKSPACE_PANEL_TYPES = RENDERER_WORKSPACE_PANEL_TYPES.filter((panelType) => (
  panelType !== 'browser' && panelType !== 'terminal'
));

const accountAvatarSlot = declareRendererChildSlot(shellSidebarAvatarSlot, {
  fallback: { render: ({ renderDefault }) => renderDefault() },
});

const appShellPlugin = defineRendererPlugin({
  id: 'core.app-shell',
  activate({ ui }) {
    ui.single(appReadySlot, {
      id: 'app-shell.default',
      priority: 0,
      children: [
        declareRendererChildSlot(shellSidebarSlot, { required: true }),
        accountAvatarSlot,
        declareRendererChildSlot(shellSidebarPluginEntrySlot),
        declareRendererChildSlot(shellTopbarTitleSlot, { required: true }),
        declareRendererChildSlot(shellTopbarActionsSlot, { required: true }),
        declareRendererChildSlot(shellWorkspaceToolbarSlot, { required: true }),
        declareRendererChildSlot(shellRouteSlot, { requiredKeys: REQUIRED_APP_ROUTE_IDS }),
        declareRendererChildSlot(workspacePanelSlot, { requiredKeys: ['browser'] }),
        declareRendererChildSlot(shellOverlaySlot, { required: true }),
      ],
      render: ({ renderDefault }, slots) => (
        <RendererOwnedSlotsProvider slots={slots}>
          {renderDefault()}
        </RendererOwnedSlotsProvider>
      ),
    });
  },
});

const routePlugin = defineRendererPlugin({
  id: 'core.routes',
  activate({ ui }) {
    ui.keyed(shellRouteSlot, {
      id: 'routes.pull-requests', key: 'pull-requests', priority: 0,
      render: () => <FeatureRecoveryShell candidateFeatureIds={['pull-requests']} reason="view-missing" />,
    });
    const chatSurfaceSlots = [
      declareRendererChildSlot(chatConversationSlot, { required: true }),
      declareRendererChildSlot(chatComposerSlot, { required: true }),
      declareRendererChildSlot(chatDetailsSlot, { required: true }),
    ];
    const chatWorkspaceSlots = [
      ...chatSurfaceSlots,
      accountAvatarSlot,
      declareRendererChildSlot(workspacePanelSlot, { requiredKeys: RENDERER_WORKSPACE_PANEL_TYPES }),
    ];
    registerRoute(ui, 'chat', chatWorkspaceSlots);
    registerRoute(ui, 'design', chatSurfaceSlots);
    registerRoute(ui, 'settings', [
      declareRendererChildSlot(settingsPageSlot, { requiredKeys: REQUIRED_SETTINGS_PAGE_KEYS }),
      declareRendererChildSlot(settingsPageExtensionSlot),
    ]);
    registerRoute(ui, 'automation', chatWorkspaceSlots);
    registerRoute(ui, 'capabilities', [
      declareRendererChildSlot(capabilitiesSidebarSlot),
      declareRendererChildSlot(settingsPageSlot, {
        fallback: {
          render: ({ sectionId }) => (
            <FeatureRecoveryShell
              candidateFeatureIds={[CAPABILITIES_FEATURE_ID_BY_SECTION[sectionId] ?? sectionId]}
              reason="view-missing"
            />
          ),
        },
        requiredKeys: REQUIRED_CAPABILITIES_PAGE_KEYS,
      }),
    ]);
    registerRoute(ui, 'plugin', [
      declareRendererChildSlot(shellPluginPageSlot, {
        fallback: { render: ({ renderUnavailable }) => renderUnavailable() },
      }),
    ]);
  },
});

const shellRegionsPlugin = defineRendererPlugin({
  id: 'core.shell-regions',
  activate({ ui }) {
    ui.single(shellSidebarSlot, {
      id: 'shell.sidebar.default',
      priority: 0,
      render: ({ renderDefault }, slots) => (
        <RendererOwnedSlotsProvider slots={slots}>
          {renderDefault()}
        </RendererOwnedSlotsProvider>
      ),
    });
    registerDefaultSingle(ui, shellTopbarTitleSlot, 'shell.topbar-title.default');
    ui.single(shellTopbarActionsSlot, {
      id: 'shell.topbar-actions.default',
      priority: 0,
      children: [declareRendererChildSlot(shellTopbarActionSlot)],
      render: ({ renderDefault }, slots) => (
        <RendererOwnedSlotsProvider slots={slots}>
          {renderDefault()}
        </RendererOwnedSlotsProvider>
      ),
    });
    registerDefaultSingle(ui, shellWorkspaceToolbarSlot, 'shell.workspace-toolbar.default');
    ui.single(shellOverlaySlot, {
      id: 'shell.overlay.default',
      priority: 0,
      // Global search reads navigation metadata from the same contributions as the routes.
      children: [
        declareRendererChildSlot(settingsPageSlot),
        declareRendererChildSlot(shellPluginPageSlot),
      ],
      render: ({ renderDefault }, slots) => (
        <RendererOwnedSlotsProvider slots={slots}>
          {renderDefault()}
        </RendererOwnedSlotsProvider>
      ),
    });
  },
});

const chatHostPlugin = defineRendererPlugin({
  id: 'core.chat-host',
  activate({ ui }) {
    registerDefaultSingle(ui, chatConversationSlot, 'chat.conversation.default');
    ui.single(chatComposerSlot, {
      id: 'chat.composer.default',
      priority: 0,
      children: [declareRendererChildSlot(chatComposerStatusSlot)],
      render: ({ renderDefault }, slots) => (
        <RendererOwnedSlotsProvider slots={slots}>
          {renderDefault()}
        </RendererOwnedSlotsProvider>
      ),
    });
    registerDefaultSingle(ui, chatDetailsSlot, 'chat.details.default');
  },
});

const workspaceHostPlugin = defineRendererPlugin({
  id: 'core.workspace-host',
  activate({ ui }) {
    for (const panelType of HOST_WORKSPACE_PANEL_TYPES) {
      ui.keyed(workspacePanelSlot, {
        id: `workspace.${panelType}.default`,
        key: panelType,
        priority: 0,
        render: ({ renderDefault }) => renderDefault(),
      });
    }
  },
});

const coreSettingsPlugin = defineRendererPlugin({
  id: 'core.settings',
  activate({ ui }) {
    for (const [sectionId, navigationGroupId, order, titleKey, icon, descriptionKey] of CORE_SETTINGS_PAGES) {
      registerSettingsPage(ui, {
        entryId: `settings.${sectionId.toLowerCase()}`,
        descriptionKey,
        icon,
        location: 'settings',
        navigationGroupId,
        order,
        pageHeading: sectionId === 'worktrees' ? 'view' : undefined,
        sectionId,
        titleKey,
        render: ({ renderDefault }) => renderDefault?.() ?? null,
      });
    }
  },
});

const rendererDiagnosticsPlugin = defineRendererPlugin({
  id: 'core.renderer-diagnostics',
  activate({ ui }) {
    if (!import.meta.env.DEV) return;
    registerSettingsPageExtension(ui, {
      entryId: 'settings.renderer-inspector',
      id: 'renderer-inspector',
      order: 950,
      targetSectionId: 'runtime',
      render: (props) => <RendererPluginInspectorSettings {...props} />,
    });
  },
});

const builtinRendererPlugins: readonly RendererPluginDefinition[] = Object.freeze([
  appShellPlugin,
  routePlugin,
  shellRegionsPlugin,
  chatHostPlugin,
  workspaceHostPlugin,
  coreSettingsPlugin,
  rendererDiagnosticsPlugin,
]);

export async function activateBuiltinRendererPlugins(
  runtime: RendererPluginRuntime,
): Promise<Disposer> {
  const activated: Array<readonly Disposer[]> = [];
  try {
    for (const plugin of builtinRendererPlugins) {
      const disposers: Disposer[] = [];
      const ui = runtime.createRegistrar(
        Object.freeze({ pluginId: plugin.id, scopeId: `host:${plugin.id}` }),
        (disposer) => disposers.push(disposer),
      );
      await plugin.activate(Object.freeze({ ui }));
      activated.push(Object.freeze(disposers));
    }
  } catch (error) {
    await disposePluginRegistrations(activated);
    throw error;
  }
  let disposed = false;
  return async () => {
    if (disposed) return;
    disposed = true;
    await disposePluginRegistrations(activated);
  };
}

function registerRoute(
  ui: Parameters<RendererPluginDefinition['activate']>[0]['ui'],
  routeId: RendererAppRouteId,
  children: Parameters<typeof ui.keyed>[1]['children'],
): void {
  ui.keyed(shellRouteSlot, {
    id: `routes.${routeId}`,
    key: routeId,
    priority: 0,
    children,
    render: ({ renderDefault }, slots) => (
      <RendererOwnedSlotsProvider slots={slots}>
        {renderDefault()}
      </RendererOwnedSlotsProvider>
    ),
  });
}

function registerDefaultSingle<TProps extends Readonly<{ renderDefault(): ReactNode }>>(
  ui: Parameters<RendererPluginDefinition['activate']>[0]['ui'],
  slot: RendererSingleSlot<TProps>,
  id: string,
): void {
  ui.single(slot, {
    id,
    priority: 0,
    render: ({ renderDefault }) => renderDefault(),
  });
}

async function disposePluginRegistrations(groups: readonly (readonly Disposer[])[]): Promise<void> {
  const errors: unknown[] = [];
  for (const group of [...groups].reverse()) {
    for (const dispose of [...group].reverse()) {
      try {
        await dispose();
      } catch (error) {
        errors.push(error);
      }
    }
  }
  if (errors.length) throw new AggregateError(errors, 'Failed to dispose Renderer Plugin registrations.');
}
