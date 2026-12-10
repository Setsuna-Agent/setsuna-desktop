import type { KeyboardShortcutPlatform } from '@setsuna-desktop/renderer-ui';
import type { MessageKey } from '../i18n/messages.js';

export { KEYBOARD_SHORTCUT_PLATFORMS, type KeyboardShortcutPlatform } from '@setsuna-desktop/renderer-ui';

export const KEYBOARD_SHORTCUT_GROUPS = ['general', 'navigation', 'chat', 'workspace'] as const;

export type KeyboardShortcutGroup = typeof KEYBOARD_SHORTCUT_GROUPS[number];

export const KEYBOARD_SHORTCUT_COMMAND_IDS = [
  'app.newChat',
  'app.searchChats',
  'app.addProject',
  'app.openSettings',
  'app.openCapabilities',
  'app.openChat',
  'app.openPullRequests',
  'app.openAutomation',
  'app.openAssistant',
  'app.openDesign',
  'app.toggleTheme',
  'app.toggleRuntimeActivity',
  'navigation.goBack',
  'navigation.goForward',
  'navigation.previousChat',
  'navigation.nextChat',
  'layout.toggleSidebar',
  'layout.toggleWorkspace',
  'layout.toggleTerminal',
  'chat.focusComposer',
  'chat.screenshot',
  'chat.hideWindowScreenshot',
  'chat.find',
  'chat.cancelTurn',
  'chat.toggleOverview',
  'workspace.openFiles',
  'workspace.openReview',
  'workspace.openChanges',
  'workspace.openTerminal',
  'workspace.openSideChat',
  'workspace.openBrowser',
  'workspace.openConversationDebug',
  'workspace.addPanel',
  'workspace.closeActiveSidePanel',
  'browser.reload',
  'browser.hardReload',
] as const;

export type KeyboardShortcutCommandId = typeof KEYBOARD_SHORTCUT_COMMAND_IDS[number];

export type KeyboardShortcutCommand = {
  id: KeyboardShortcutCommandId;
  group: KeyboardShortcutGroup;
  labelKey: MessageKey;
  descriptionKey: MessageKey;
  defaultBindings: Record<KeyboardShortcutPlatform, readonly string[]>;
};

const primaryBinding = (code: string, shift = false): KeyboardShortcutCommand['defaultBindings'] => ({
  darwin: [`${shift ? 'Shift+' : ''}Meta+${code}`],
  win32: [`Control+${shift ? 'Shift+' : ''}${code}`],
});

export const keyboardShortcutCommands: readonly KeyboardShortcutCommand[] = [
  {
    // Retain saved custom bindings; the focused content now determines the target.
    id: 'chat.find',
    group: 'chat',
    labelKey: 'shortcuts.command.findInChat',
    descriptionKey: 'shortcuts.command.findInChatDescription',
    defaultBindings: primaryBinding('KeyF'),
  },
  {
    id: 'app.newChat',
    group: 'general',
    labelKey: 'shortcuts.command.newChat',
    descriptionKey: 'shortcuts.command.newChatDescription',
    defaultBindings: primaryBinding('KeyN'),
  },
  {
    id: 'app.addProject',
    group: 'general',
    labelKey: 'shortcuts.command.addProject',
    descriptionKey: 'shortcuts.command.addProjectDescription',
    defaultBindings: primaryBinding('KeyO'),
  },
  {
    id: 'app.openSettings',
    group: 'general',
    labelKey: 'shortcuts.command.openSettings',
    descriptionKey: 'shortcuts.command.openSettingsDescription',
    defaultBindings: primaryBinding('Comma'),
  },
  {
    id: 'app.openCapabilities',
    group: 'general',
    labelKey: 'shortcuts.command.openCapabilities',
    descriptionKey: 'shortcuts.command.openCapabilitiesDescription',
    defaultBindings: primaryBinding('KeyX', true),
  },
  {
    id: 'app.openChat',
    group: 'navigation',
    labelKey: 'shortcuts.command.openChat',
    descriptionKey: 'shortcuts.command.openChatDescription',
    defaultBindings: primaryBinding('Digit1'),
  },
  {
    id: 'app.openPullRequests',
    group: 'navigation',
    labelKey: 'shortcuts.command.openPullRequests',
    descriptionKey: 'shortcuts.command.openPullRequestsDescription',
    defaultBindings: primaryBinding('Digit2'),
  },
  {
    id: 'app.openAutomation',
    group: 'navigation',
    labelKey: 'shortcuts.command.openAutomation',
    descriptionKey: 'shortcuts.command.openAutomationDescription',
    defaultBindings: primaryBinding('Digit3'),
  },
  {
    id: 'app.openAssistant',
    group: 'navigation',
    labelKey: 'shortcuts.command.openAssistant',
    descriptionKey: 'shortcuts.command.openAssistantDescription',
    defaultBindings: primaryBinding('Digit4'),
  },
  {
    id: 'app.openDesign',
    group: 'navigation',
    labelKey: 'search.openDesign',
    descriptionKey: 'shortcuts.command.openDesignDescription',
    defaultBindings: primaryBinding('Digit5'),
  },
  {
    id: 'app.toggleTheme',
    group: 'general',
    labelKey: 'shortcuts.command.toggleTheme',
    descriptionKey: 'shortcuts.command.toggleThemeDescription',
    defaultBindings: primaryBinding('KeyM', true),
  },
  {
    id: 'app.toggleRuntimeActivity',
    group: 'general',
    labelKey: 'shortcuts.command.toggleRuntimeActivity',
    descriptionKey: 'shortcuts.command.toggleRuntimeActivityDescription',
    defaultBindings: primaryBinding('KeyA', true),
  },
  {
    id: 'app.searchChats',
    group: 'navigation',
    labelKey: 'shortcuts.command.searchChats',
    descriptionKey: 'shortcuts.command.searchChatsDescription',
    defaultBindings: primaryBinding('KeyK'),
  },
  {
    id: 'navigation.goBack',
    group: 'navigation',
    labelKey: 'shortcuts.command.goBack',
    descriptionKey: 'shortcuts.command.goBackDescription',
    defaultBindings: {
      darwin: ['Meta+BracketLeft'],
      win32: ['Alt+ArrowLeft'],
    },
  },
  {
    id: 'navigation.goForward',
    group: 'navigation',
    labelKey: 'shortcuts.command.goForward',
    descriptionKey: 'shortcuts.command.goForwardDescription',
    defaultBindings: {
      darwin: ['Meta+BracketRight'],
      win32: ['Alt+ArrowRight'],
    },
  },
  {
    id: 'navigation.previousChat',
    group: 'navigation',
    labelKey: 'shortcuts.command.previousChat',
    descriptionKey: 'shortcuts.command.previousChatDescription',
    defaultBindings: {
      darwin: ['Alt+ArrowUp'],
      win32: ['Alt+ArrowUp'],
    },
  },
  {
    id: 'navigation.nextChat',
    group: 'navigation',
    labelKey: 'shortcuts.command.nextChat',
    descriptionKey: 'shortcuts.command.nextChatDescription',
    defaultBindings: {
      darwin: ['Alt+ArrowDown'],
      win32: ['Alt+ArrowDown'],
    },
  },
  {
    id: 'layout.toggleSidebar',
    group: 'navigation',
    labelKey: 'shortcuts.command.toggleSidebar',
    descriptionKey: 'shortcuts.command.toggleSidebarDescription',
    defaultBindings: primaryBinding('KeyB'),
  },
  {
    id: 'layout.toggleWorkspace',
    group: 'navigation',
    labelKey: 'shortcuts.command.toggleWorkspace',
    descriptionKey: 'shortcuts.command.toggleWorkspaceDescription',
    defaultBindings: primaryBinding('KeyB', true),
  },
  {
    id: 'layout.toggleTerminal',
    group: 'navigation',
    labelKey: 'shortcuts.command.toggleTerminal',
    descriptionKey: 'shortcuts.command.toggleTerminalDescription',
    defaultBindings: {
      darwin: ['Control+Backquote'],
      win32: ['Control+Backquote'],
    },
  },
  {
    id: 'chat.focusComposer',
    group: 'chat',
    labelKey: 'shortcuts.command.focusComposer',
    descriptionKey: 'shortcuts.command.focusComposerDescription',
    defaultBindings: primaryBinding('KeyL', true),
  },
  {
    id: 'chat.screenshot',
    group: 'chat',
    labelKey: 'chat.composer.screenshot',
    descriptionKey: 'shortcuts.command.screenshotDescription',
    defaultBindings: { darwin: ['Alt+Meta+KeyS'], win32: ['Control+Alt+KeyS'] },
  },
  {
    id: 'chat.hideWindowScreenshot',
    group: 'chat',
    labelKey: 'chat.composer.hideWindowScreenshot',
    descriptionKey: 'shortcuts.command.hideWindowScreenshotDescription',
    defaultBindings: { darwin: ['Alt+Shift+Meta+KeyS'], win32: ['Control+Alt+Shift+KeyS'] },
  },
  {
    id: 'chat.cancelTurn',
    group: 'chat',
    labelKey: 'shortcuts.command.cancelTurn',
    descriptionKey: 'shortcuts.command.cancelTurnDescription',
    defaultBindings: primaryBinding('Period'),
  },
  {
    id: 'chat.toggleOverview',
    group: 'chat',
    labelKey: 'shortcuts.command.toggleOverview',
    descriptionKey: 'shortcuts.command.toggleOverviewDescription',
    defaultBindings: primaryBinding('KeyO', true),
  },
  {
    id: 'workspace.openFiles',
    group: 'workspace',
    labelKey: 'shortcuts.command.openFiles',
    descriptionKey: 'shortcuts.command.openFilesDescription',
    defaultBindings: primaryBinding('KeyE', true),
  },
  {
    id: 'workspace.openReview',
    group: 'workspace',
    labelKey: 'shortcuts.command.openReview',
    descriptionKey: 'shortcuts.command.openReviewDescription',
    defaultBindings: primaryBinding('KeyG', true),
  },
  {
    id: 'workspace.openChanges',
    group: 'workspace',
    labelKey: 'shortcuts.command.openChanges',
    descriptionKey: 'shortcuts.command.openChangesDescription',
    defaultBindings: primaryBinding('KeyH', true),
  },
  {
    id: 'workspace.openTerminal',
    group: 'workspace',
    labelKey: 'shortcuts.command.openTerminal',
    descriptionKey: 'shortcuts.command.openTerminalDescription',
    defaultBindings: primaryBinding('Backquote', true),
  },
  {
    id: 'workspace.openSideChat',
    group: 'workspace',
    labelKey: 'shortcuts.command.openSideChat',
    descriptionKey: 'shortcuts.command.openSideChatDescription',
    defaultBindings: primaryBinding('KeyS', true),
  },
  {
    id: 'workspace.openBrowser',
    group: 'workspace',
    labelKey: 'shortcuts.command.openBrowser',
    descriptionKey: 'shortcuts.command.openBrowserDescription',
    defaultBindings: primaryBinding('KeyT'),
  },
  {
    id: 'workspace.openConversationDebug',
    group: 'workspace',
    labelKey: 'shortcuts.command.openConversationDebug',
    descriptionKey: 'shortcuts.command.openConversationDebugDescription',
    defaultBindings: primaryBinding('KeyD', true),
  },
  {
    id: 'workspace.addPanel',
    group: 'workspace',
    labelKey: 'shortcuts.command.addPanel',
    descriptionKey: 'shortcuts.command.addPanelDescription',
    defaultBindings: primaryBinding('KeyT', true),
  },
  {
    id: 'workspace.closeActiveSidePanel',
    group: 'workspace',
    labelKey: 'shortcuts.command.closeActiveSidePanel',
    descriptionKey: 'shortcuts.command.closeActiveSidePanelDescription',
    defaultBindings: primaryBinding('KeyW'),
  },
  {
    id: 'browser.reload',
    group: 'workspace',
    labelKey: 'shortcuts.command.reloadBrowser',
    descriptionKey: 'shortcuts.command.reloadBrowserDescription',
    defaultBindings: primaryBinding('KeyR'),
  },
  {
    id: 'browser.hardReload',
    group: 'workspace',
    labelKey: 'shortcuts.command.hardReloadBrowser',
    descriptionKey: 'shortcuts.command.hardReloadBrowserDescription',
    defaultBindings: primaryBinding('KeyR', true),
  },
];

const commandById = new Map(keyboardShortcutCommands.map((command) => [command.id, command]));

export function keyboardShortcutCommand(
  commandId: KeyboardShortcutCommandId,
): KeyboardShortcutCommand {
  return commandById.get(commandId) as KeyboardShortcutCommand;
}

export function isKeyboardShortcutCommandId(value: unknown): value is KeyboardShortcutCommandId {
  return typeof value === 'string' && commandById.has(value as KeyboardShortcutCommandId);
}

export function keyboardShortcutPlatform(value: string | null | undefined): KeyboardShortcutPlatform {
  if (value === 'darwin' || value === 'win32') return value;
  return 'win32';
}
