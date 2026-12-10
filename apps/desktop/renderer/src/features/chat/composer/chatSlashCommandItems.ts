import type {
  RuntimeSkillSummary,
  RuntimePluginSummary,
} from '@setsuna-desktop/contracts';
import type { Translate } from '../../../shared/i18n/I18nProvider.js';
import { chatZhCN } from '../../../shared/i18n/chatMessages.js';
import type { SlashCommandMenuItem } from './ChatSlashCommandMenu.js';
import type { ChatPresentation } from '../conversation/chat-workspace-types.js';

type SlashQuickAction = Extract<SlashCommandMenuItem, { kind: 'action' | 'model' }>;

const MAX_VISIBLE_SKILLS = 8;

export type ChatSlashCommandItemsOptions = {
  activeModelName: string | null;
  activeProjectSelected: boolean;
  activeTurnId: string | null;
  attachmentDisabled: boolean;
  canClearContext: boolean;
  contextCompactPercent: number;
  contextCompacting: boolean;
  goalModeEnabled: boolean;
  hasReviewIncompatibleContent: boolean;
  query: string;
  plugins?: readonly RuntimePluginSummary[];
  presentation?: ChatPresentation;
  selectedPluginIds?: readonly string[];
  selectedSkills: RuntimeSkillSummary[];
  sideChatAvailable: boolean;
  sideConversation?: boolean;
  skills: RuntimeSkillSummary[];
  t: Translate;
};

export function createChatSlashCommandItems({
  activeModelName,
  activeProjectSelected,
  activeTurnId,
  attachmentDisabled,
  canClearContext,
  contextCompactPercent,
  contextCompacting,
  goalModeEnabled,
  hasReviewIncompatibleContent,
  query,
  plugins = [],
  presentation = 'workspace',
  selectedPluginIds = [],
  selectedSkills,
  sideChatAvailable,
  sideConversation = false,
  skills,
  t,
}: ChatSlashCommandItemsOptions): SlashCommandMenuItem[] {
  const actions: SlashQuickAction[] = [
    {
      key: 'model',
      kind: 'model',
      title: t('chat.composer.model'),
      description: activeModelName ?? t('chat.composer.selectConfiguredModel'),
    },
    {
      key: 'goal',
      kind: 'action',
      type: 'goal',
      title: t('chat.composer.goalMode'),
      description: activeTurnId
          ? goalModeEnabled
            ? t('chat.composer.goalEnabledNext')
            : t('chat.composer.goalEnableNext')
          : goalModeEnabled
            ? t('chat.composer.goalEnabled')
            : t('chat.composer.goalDescription'),
    },
    {
      key: 'side-chat',
      kind: 'action',
      type: 'side-chat',
      title: t('feature.sideConversation.composer.title'),
      description: t('feature.sideConversation.composer.description'),
      disabled: !sideChatAvailable,
    },
    {
      key: 'review',
      kind: 'action',
      type: 'review',
      title: t('chat.composer.reviewChanges'),
      description: activeTurnId
        ? t('chat.composer.reviewWait')
        : hasReviewIncompatibleContent
          ? t('chat.composer.reviewClearExtras')
        : activeProjectSelected
          ? t('chat.composer.reviewDescription')
          : t('chat.composer.selectProjectFirst'),
      disabled: Boolean(activeTurnId) || !activeProjectSelected || hasReviewIncompatibleContent,
    },
    {
      key: 'compact-context',
      kind: 'action',
      type: 'compact-context',
      title: t('chat.composer.compactContext'),
      description: activeTurnId
        ? t('chat.composer.compactWait')
        : contextCompacting
          ? t('chat.composer.compacting')
          : canClearContext
            ? contextCompactPercent > 0
              ? t('chat.composer.compactDescriptionUsed', { percent: contextCompactPercent })
              : t('chat.composer.compactDescription')
            : t('chat.composer.nothingToCompact'),
      disabled: Boolean(activeTurnId) || !canClearContext || contextCompacting,
      loading: contextCompacting,
      progressPercent: contextCompactPercent,
    },
    {
      key: 'clear-context',
      kind: 'action',
      type: 'clear-context',
      title: t('chat.composer.clearContext'),
      description: activeTurnId
        ? t('chat.composer.clearWait')
        : canClearContext
          ? t('chat.composer.clearDescription')
          : t('chat.composer.noContext'),
      disabled: Boolean(activeTurnId) || !canClearContext,
    },
  ];
  const visibleActions = presentation === 'messenger' ? [] : actions
    .filter((action) => !sideConversation || !SIDE_CONVERSATION_HIDDEN_ACTIONS.has(action.key))
    .filter((action) => matchesActionQuery(action, query));
  return [
    ...createChatAttachmentCommandItems({ attachmentDisabled, query, t }),
    ...visibleActions,
    ...createChatCapabilityCommandItems({ query, plugins, selectedPluginIds, selectedSkills, skills }),
  ];
}

export function createChatAttachmentCommandItems({ attachmentDisabled, query, t }: Pick<
  ChatSlashCommandItemsOptions, 'attachmentDisabled' | 'query' | 't'
>): SlashQuickAction[] {
  const actions: SlashQuickAction[] = [
    {
      key: 'attachment', kind: 'action', type: 'attachment', disabled: attachmentDisabled,
      title: t('chat.composer.uploadAttachment'), description: t('chat.composer.uploadAttachmentHint'),
    },
    {
      key: 'screenshot', kind: 'action', type: 'screenshot', hideWindow: false,
      title: t('chat.composer.screenshot'), disabled: attachmentDisabled,
    },
    {
      key: 'hide-window-screenshot', kind: 'action', type: 'screenshot', hideWindow: true,
      title: t('chat.composer.hideWindowScreenshot'), disabled: attachmentDisabled,
    },
  ];
  return actions.filter((action) => matchesActionQuery(action, query));
}

function matchesActionQuery(action: SlashQuickAction, query: string): boolean {
  const command = action.kind === 'action' && action.type === 'screenshot'
    ? chatZhCN[action.hideWindow ? 'chat.composer.hideWindowScreenshot' : 'chat.composer.screenshot'] : '';
  return `${action.key} ${command} ${action.title} ${action.description ?? ''}`.toLowerCase().includes(query.trim().toLowerCase());
}

export function createChatCapabilityCommandItems({ query, plugins = [], selectedPluginIds = [], selectedSkills, skills }: Pick<
  ChatSlashCommandItemsOptions, 'query' | 'plugins' | 'selectedPluginIds' | 'selectedSkills' | 'skills'
>): SlashCommandMenuItem[] {
  const normalizedQuery = query.trim().toLowerCase();
  const selectedPlugins = new Set(selectedPluginIds);
  const visiblePlugins = plugins
    .filter((plugin) => !selectedPlugins.has(plugin.id))
    .filter((plugin) => !normalizedQuery || `${plugin.id} ${plugin.name} ${plugin.description ?? ''} ${(plugin.tags ?? []).join(' ')}`.toLowerCase().includes(normalizedQuery))
    .map<SlashCommandMenuItem>((plugin) => ({ key: `plugin:${plugin.id}`, kind: 'plugin', plugin }));

  return [...visiblePlugins, ...createChatSkillCommandItems({ query, selectedSkills, skills, plugins })];
}

export function createChatSkillCommandItems({ query, selectedSkills, skills, plugins = [] }: Pick<
  ChatSlashCommandItemsOptions, 'query' | 'selectedSkills' | 'skills' | 'plugins'
>): SlashCommandMenuItem[] {
  const normalizedQuery = query.trim().toLowerCase();
  const selectedSkillIds = new Set(selectedSkills.map((skill) => skill.id));
  return skills
    .filter((skill) => skill.enabled && !selectedSkillIds.has(skill.id))
    .filter((skill) => (
      !normalizedQuery
      || `${skill.name} ${skill.id} ${skill.description ?? ''}`
        .toLowerCase()
        .includes(normalizedQuery)
    ))
    .slice(0, MAX_VISIBLE_SKILLS)
    .map<SlashCommandMenuItem>((skill) => ({
      key: `skill:${skill.id}`,
      kind: 'skill',
      skill,
      pluginName: skill.pluginId ? plugins.find(plugin => plugin.id === skill.pluginId)?.name : undefined,
    }));
}

const SIDE_CONVERSATION_HIDDEN_ACTIONS = new Set([
  'goal',
  'side-chat',
  'review',
  'compact-context',
  'clear-context',
]);
