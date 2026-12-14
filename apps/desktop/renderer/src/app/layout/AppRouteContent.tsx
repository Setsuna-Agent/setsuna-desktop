import type { WorkspaceDraftReference } from '../../features/chat/session/chatDraftReferences.js';
import type {
  CreateThreadWorkspaceInput,
  ForkThreadInput,
  RuntimeConfiguredModelReference,
  RuntimeSkillReference,
  WorkspaceProject,
  WorkspaceWorktree,
} from '@setsuna-desktop/contracts';
import type { ReviewTarget } from '@setsuna-desktop/feature-review/contracts';
import type {
  Dispatch,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  SetStateAction,
} from 'react';
import type { ChatAttachmentStore } from '../../features/chat/composer/chatAttachmentStore.js';
import type { ChatTurnActions } from '../../features/chat/hooks/useChatTurnActions.js';
import type { ChatComposerSendIntent, SetChatComposerDraft } from '../../features/chat/hooks/useChatComposerSession.js';
import type { SettingsPageLocation } from '../../features/settings/settings-types.js';
import type { DesktopWorkspacePanelsState } from '../../features/workspace/hooks/useDesktopWorkspacePanels.js';
import type { ProjectWorkspaceState } from '../../features/workspace/hooks/useProjectWorkspace.js';
import type { RuntimeClientState } from '../../services/runtime-client/useRuntimeClientState.js';
import type {
  ChatCapabilitySelectionRequest,
  ChatFindRequest,
  ConversationOverviewVisibility,
  MainView,
} from '../types.js';
import { CapabilitiesRouteAdapter } from './CapabilitiesRouteAdapter.js';
import { ChatRouteAdapter } from './ChatRouteAdapter.js';
import { SettingsRouteAdapter } from './SettingsRouteAdapter.js';
import { AutomationRouteAdapter } from '../../composition/automation/AutomationFeatureBoundary.js';
import { AssistantConversationAdapter, AssistantWorkConversationAdapter } from '../../composition/assistants/AssistantsFeatureBoundary.js';
import type { ChatStarterLocationDraft, ChatStarterProjectSelection } from '../../features/chat/conversation/ChatStarterWorkspace.js';

export type AppRouteContentProps = Readonly<{
  onSelectConversation?(threadId: string, view: MainView): Promise<boolean>;
  renderAutomationSidebar?(sidebar: ReactNode): ReactNode;
  starterProjectSelection: ChatStarterProjectSelection;
  starterLocationDraft: ChatStarterLocationDraft;
  activeProject?: WorkspaceProject;
  activeWorkspace?: WorkspaceProject;
  fileWorkspace?: WorkspaceProject;
  activeView: Exclude<MainView, 'plugin'>;
  chatActions: ChatTurnActions;
  composerKey: string;
  attachmentStore?: ChatAttachmentStore;
  conversationOverviewVisibility: ConversationOverviewVisibility;
  draft: string;
  draftSkillReferences?: RuntimeSkillReference[];
  draftSendIntent?: ChatComposerSendIntent;
  retrievingQueuedInput?: boolean;
  draftWorkspaceReferences?: WorkspaceDraftReference[];
  focusComposerRequest: number;
  findInChatRequest?: ChatFindRequest;
  onFindInChatRequestConsumed?(requestId: number): void;
  projectWorkspace: ProjectWorkspaceState;
  runtime: RuntimeClientState;
  selectedCapabilitiesPluginId: string | null;
  settingsLocation: SettingsPageLocation;
  onSettingsNavigate(location: SettingsPageLocation): void;
  onReturnFromSettings(): void;
  onChatInWorktree?(projectId: string, worktree: WorkspaceWorktree): Promise<void>;
  setActiveView: Dispatch<SetStateAction<MainView>>;
  setDraft: SetChatComposerDraft;
  capabilitySelectionRequest: ChatCapabilitySelectionRequest | null;
  startCurrentThreadReview: (
    target: ReviewTarget,
    modelSelection?: RuntimeConfiguredModelReference,
    workspace?: CreateThreadWorkspaceInput,
  ) => Promise<unknown>;
  workspacePanels: DesktopWorkspacePanelsState;
  onSelectSkillForChat(skillId: string): void;
  onSelectPluginForChat(pluginId: string): void;
  onConversationOverviewRenderedChange(visible: boolean): void;
  onFocusComposerRequestConsumed(requestId: number): void;
  onOpenPlugin(pluginId: string): void;
  onOpenModelSettings(): void;
  onSearchProjectText(): void;
  onForkThread(input: ForkThreadInput): Promise<void>;
  onSelectedCapabilitiesPluginIdChange(pluginId: string | null): void;
  onCapabilitySelectionRequestConsumed(requestId: number): void;
  onTerminalResizeStep(delta: number): void;
  onTerminalResizeStart(event: ReactPointerEvent<HTMLButtonElement>): void;
  terminalHeight: number;
  terminalMaxHeight: number;
  terminalMinHeight: number;
  onWorkspaceResizeStep(delta: number): void;
  onWorkspaceResizeStart(event: ReactPointerEvent<HTMLButtonElement>): void;
  workspaceMaxWidth: number;
  workspaceMinWidth: number;
  workspaceSinglePane: boolean;
  workspaceWidth: number;
}>;

export function AppRouteContent(props: AppRouteContentProps) {
  if (props.activeView === 'automation') return <AutomationRouteAdapter {...props} />;
  if (props.activeView === 'chat' && props.runtime.currentThread?.featureId === 'assistants') return <AssistantConversationAdapter {...props} />;
  if (props.activeView === 'chat' && props.runtime.currentThread?.origin?.featureId === 'assistants') return <AssistantWorkConversationAdapter {...props} />;
  if (props.activeView === 'settings') return <SettingsRouteAdapter {...props} />;
  if (props.activeView === 'capabilities') return <CapabilitiesRouteAdapter {...props} />;
  return <ChatRouteAdapter {...props} />;
}
