import { parseDesignMentions } from '@setsuna-desktop/feature-design/contracts';
import { designMentionSlot } from '../mentions/ChatDesignReference.js';
import type { ChatMentionItem } from '../mentions/chatMentionItems.js';
import type { ComposerSlot } from './editor/types.js';
import { browserTabMentionText, parseBrowserTabMentions, type BrowserTabReference } from '@setsuna-desktop/feature-browser/contracts';
import { collaborationAgentMentionText, parseCollaborationAgentMentions } from '@setsuna-desktop/feature-collaboration/contracts';
import { normalizeRuntimeSkillReferences, parsePluginMentions, parseThreadMentions, pluginAppMentionText, pluginMentionText, threadMentionText, type RuntimeMessage, type RuntimePluginAppReference, type RuntimePluginSummary } from '@setsuna-desktop/contracts';
import type {
  RuntimeSkillReference,
  RuntimeSkillSummary,
  RuntimeThreadReference,
  WorkspaceEntrySearchItem,
} from '@setsuna-desktop/contracts';
import { parseDesignSelectionMentions } from '@setsuna-desktop/feature-design/contracts/design-selection-mention';
import { designSelectionSlot } from '../mentions/DesignSelectionReference.js';
import { WorkspaceMentionLabel } from '../mentions/WorkspaceMentionLabel.js';
import { parseWorkspaceMentionText, workspaceLineMention, type WorkspaceLinePosition, type WorkspaceMentionTextPart } from '../mentions/workspaceMentionParser.js';
import { BrowserTabReferenceLabel } from '../mentions/BrowserTabReference.js';
import { CollaborationAgentReferenceLabel } from '../mentions/CollaborationAgentReference.js';
import { ThreadReferenceLabel } from '../mentions/ThreadReference.js';
import { SkillReferenceLabel } from '../skills/SkillReference.js';
import { PluginReferenceLabel } from '../references/PluginReference.js';
import { PluginAppReferenceLabel } from '../references/PluginAppReferenceLabel.js';
import { entryLabel, skillDisplayText } from './chatCommandUtils.js';
import { normalizeWorkspaceDraftReferences, type WorkspaceDraftReference } from '../session/chatDraftReferences.js';

// A generated follow-up is plain text. Structured mentions can grant context or
// select a recipient and must come from the user's own composer selections.
export function hasChatMentions(text: string): boolean {
  return Boolean(parseThreadMentions(text).length || parsePluginMentions(text).length
    || parseCollaborationAgentMentions(text).length || parseBrowserTabMentions(text).length
    || parseDesignMentions(text).length || parseDesignSelectionMentions(text).length
    || parseWorkspaceMentionText(text).some(part => part.type === 'mention' && part.position));
}

const workspaceMentionSlotKeyPrefix = 'workspace:';
const selectedSkillSlotKeyPrefix = 'skill:';

export type ChatComposerSlotReference =
  | { type: 'skill'; skillId: string }
  | { type: 'plugin'; pluginId: string; contributionId?: string }
  | { type: 'design'; value: string }
  | { type: 'design-selection'; value: string }
  | { type: 'browser-tab'; tab: BrowserTabReference }
  | { type: 'agent'; role: string; displayName?: string }
  | { type: 'thread'; thread: RuntimeThreadReference }
  | { type: 'workspace'; entry: WorkspaceEntrySearchItem; position?: WorkspaceLinePosition };

export type ChatComposerReferenceSlot = Extract<ComposerSlot, { type: 'tag' }> & {
  composerReference: ChatComposerSlotReference;
};

export type WorkspaceMentionInsertion = {
  replaceCharacters?: string;
  slots: ComposerSlot[];
};

export function createTextSlot(value: string): ComposerSlot {
  return { type: 'text', value };
}

export function createSelectedSkillSlot(skill: RuntimeSkillSummary): ChatComposerReferenceSlot {
  return createSkillReferenceSlot(skill.id, skillDisplayText(skill), skill);
}

function createSkillReferenceSlot(skillId: string, text: string, skill?: RuntimeSkillSummary): ChatComposerReferenceSlot {
  return {
    type: 'tag',
    key: createReferenceSlotKey(selectedSkillSlotKeyPrefix),
    composerReference: { type: 'skill', skillId },
    props: {
      label: <SkillReferenceLabel skill={skill} skillId={skillId} displayText={text} />,
      value: text,
    },
  };
}

export function createSelectedPluginSlot(plugin: RuntimePluginSummary): ChatComposerReferenceSlot {
  return {
    type: 'tag',
    key: createReferenceSlotKey('plugin:'),
    composerReference: { type: 'plugin', pluginId: plugin.id },
    props: { label: <PluginReferenceLabel plugin={plugin} label={plugin.name} />, value: pluginMentionText(plugin) },
  };
}

export function createPluginAppMentionSlot(app: RuntimePluginAppReference): ChatComposerReferenceSlot {
  return {
    type: 'tag', key: createReferenceSlotKey('plugin:'),
    composerReference: { type: 'plugin', pluginId: app.pluginId, contributionId: app.contributionId },
    props: { label: <PluginAppReferenceLabel app={app} />, value: pluginAppMentionText(app) },
  };
}

export function createChatMentionSlots(item: ChatMentionItem): ComposerSlot[] {
  switch (item.kind) {
    case 'workspace': return createWorkspaceMentionSlots(item.entry);
    case 'agent': return [createCollaborationAgentMentionSlot(item.agent.name, item.label), createTextSlot(' ')];
    case 'app': return [createPluginAppMentionSlot(item.app), createTextSlot(' ')];
    case 'browser-tab': return [createBrowserTabMentionSlot(item.tab), createTextSlot(' ')];
    case 'design': return [designMentionSlot(item.owner), createTextSlot(' ')];
  }
}

export function createCollaborationAgentMentionSlot(role: string, displayName = role): ChatComposerReferenceSlot {
  return {
    type: 'tag',
    key: createReferenceSlotKey('agent:'),
    composerReference: { type: 'agent', role, ...(displayName !== role ? { displayName } : {}) },
    props: {
      label: <CollaborationAgentReferenceLabel role={role} displayName={displayName} />,
      value: collaborationAgentMentionText(role, displayName),
    },
  };
}

export function createBrowserTabMentionSlot(tab: BrowserTabReference): ChatComposerReferenceSlot {
  const value = browserTabMentionText(tab);
  return {
    type: 'tag',
    key: createReferenceSlotKey('browser-tab:'),
    composerReference: { type: 'browser-tab', tab: { id: tab.id, title: tab.title, url: tab.url } },
    props: { label: <BrowserTabReferenceLabel tab={tab} />, value },
  };
}

export function createThreadMentionSlot(thread: RuntimeThreadReference): ChatComposerReferenceSlot {
  const value = threadMentionText(thread);
  return {
    type: 'tag', key: createReferenceSlotKey('thread:'),
    composerReference: { type: 'thread', thread: { id: thread.id, title: thread.title } },
    props: { label: <ThreadReferenceLabel thread={thread} />, value },
  };
}

export function createReferenceDraftSlots(
  value: string,
  plugins: readonly RuntimePluginSummary[],
  skills: readonly RuntimeSkillSummary[] = [],
  skillReferences: RuntimeSkillReference[] = [],
  workspaceReferences: WorkspaceDraftReference[] = [],
): ComposerSlot[] {
  const slots: ComposerSlot[] = [];
  let offset = 0;
  const skillsById = new Map(skills.map((skill) => [skill.id, skill]));
  const references = normalizeRuntimeSkillReferences({
    content: value, references: skillReferences, skillIds: skillReferences.map((reference) => reference.skillId),
  }).map((reference) => ({ ...reference, slot: createSkillReferenceSlot(reference.skillId, value.slice(reference.start, reference.end), skillsById.get(reference.skillId)) }));
  const selectedReferences = [
    ...references,
    ...parseWorkspaceMentionText(value).flatMap((part) => part.type === 'mention' && part.position
      ? [{ start: part.start, end: part.start + part.serializedText.length, slot: workspaceSlotFromMention(part) }] : []),
    ...parseCollaborationAgentMentions(value).map(({ role, displayName, start, end }) => ({
      start, end, slot: createCollaborationAgentMentionSlot(role, displayName),
    })),
    ...parseDesignMentions(value).map(({ owner, start, end }) => ({ start, end, slot: designMentionSlot(owner, value.slice(start, end)) })),
    ...parseDesignSelectionMentions(value).map(({ reference, start, end }) => ({ start, end, slot: designSelectionSlot(reference, value.slice(start, end)) })),
    ...normalizeWorkspaceDraftReferences(value, workspaceReferences)
      .map((reference) => ({ ...reference, slot: createWorkspaceMentionReferenceSlot(reference.entry) })),
  ].sort((first, second) => first.start - second.start);
  for (const reference of selectedReferences) {
    if (reference.start < offset) continue;
    slots.push(...createThreadDraftSlots(value.slice(offset, reference.start), plugins));
    const slot = reference.slot;
    slot.props.value = value.slice(reference.start, reference.end);
    slots.push(slot);
    offset = reference.end;
  }
  slots.push(...createThreadDraftSlots(value.slice(offset), plugins));
  return slots;
}

function createThreadDraftSlots(value: string, plugins: readonly RuntimePluginSummary[]): ComposerSlot[] {
  const slots: ComposerSlot[] = [];
  let offset = 0;
  for (const mention of parseThreadMentions(value)) {
    slots.push(...createBrowserAndPluginDraftSlots(value.slice(offset, mention.start), plugins));
    const slot = createThreadMentionSlot(mention.thread);
    slot.props.value = value.slice(mention.start, mention.end);
    slots.push(slot);
    offset = mention.end;
  }
  slots.push(...createBrowserAndPluginDraftSlots(value.slice(offset), plugins));
  return slots;
}

function createBrowserAndPluginDraftSlots(value: string, plugins: readonly RuntimePluginSummary[]): ComposerSlot[] {
  const slots: ComposerSlot[] = [];
  let offset = 0;
  for (const mention of parseBrowserTabMentions(value)) {
    slots.push(...createPluginDraftSlots(value.slice(offset, mention.start), plugins));
    const slot = createBrowserTabMentionSlot(mention.tab);
    slot.props.value = value.slice(mention.start, mention.end);
    slots.push(slot);
    offset = mention.end;
  }
  slots.push(...createPluginDraftSlots(value.slice(offset), plugins));
  return slots;
}

/** Rehydrate plugin tags when a saved draft or queued message returns to the composer. */
export function createPluginDraftSlots(value: string, plugins: readonly RuntimePluginSummary[]): ComposerSlot[] {
  const slots: ComposerSlot[] = [];
  let offset = 0;
  for (const mention of parsePluginMentions(value)) {
    const plugin = plugins.find((item) => item.id === mention.pluginId);
    if (mention.start > offset) slots.push(createTextSlot(value.slice(offset, mention.start)));
    const slot: ChatComposerReferenceSlot = mention.contributionId
      ? createPluginAppMentionSlot({ pluginId: mention.pluginId, contributionId: mention.contributionId, name: mention.label })
      : { type: 'tag', key: createReferenceSlotKey('plugin:'), composerReference: { type: 'plugin', pluginId: mention.pluginId },
        props: { label: <PluginReferenceLabel plugin={plugin} label={plugin?.name ?? mention.label} />, value: '' } };
    // Keep the exact serialized text so rehydration does not change the draft or other slot offsets.
    slot.props.value = value.slice(mention.start, mention.end);
    slots.push(slot);
    offset = mention.end;
  }
  if (offset < value.length) slots.push(createTextSlot(value.slice(offset)));
  return slots;
}

export function createMessageDraftSlots(
  message: RuntimeMessage,
  skills: RuntimeSkillSummary[],
  plugins: readonly RuntimePluginSummary[],
): ComposerSlot[] {
  const references = normalizeRuntimeSkillReferences({
    content: message.content,
    skillIds: message.skillIds ?? [],
    references: message.skillReferences,
  });
  // Sent messages already interpret @paths as references. Drafts still require explicit
  // selection metadata so reopening an unfinished @query never turns it into a tag.
  return createReferenceDraftSlots(message.content, plugins, skills, references).flatMap((slot) => {
    if (slot.type !== 'text') return [slot];
    return parseWorkspaceMentionText(slot.value ?? '').map((part) => {
      if (part.type === 'text') return createTextSlot(part.value);
      const reference = workspaceSlotFromMention(part);
      reference.props.value = part.serializedText;
      return reference;
    });
  });
}

function workspaceSlotFromMention(part: Extract<WorkspaceMentionTextPart, { type: 'mention' }>) {
  const path = part.path.replace(/[\\/]+$/u, '');
  return createWorkspaceMentionReferenceSlot({
    kind: part.entryType,
    name: path.split(/[\\/]/u).at(-1) || part.path,
    path: part.path,
    parent: path.slice(0, Math.max(0, path.lastIndexOf('/'), path.lastIndexOf('\\'))),
  }, part.position);
}

export function createWorkspaceDraftReferences(slots: ComposerSlot[] = []): WorkspaceDraftReference[] {
  const references: WorkspaceDraftReference[] = [];
  let offset = 0;
  for (const slot of slots) {
    const end = offset + serializedSlotValue(slot).length;
    const reference = getChatComposerSlotReference(slot);
    if (reference?.type === 'workspace' && !reference.position) references.push({ start: offset, end, entry: reference.entry });
    offset = end;
  }
  return references;
}

export function filterSelectedSkillsBySlots(
  skills: RuntimeSkillSummary[],
  slotConfig: ComposerSlot[] | undefined,
): RuntimeSkillSummary[] {
  const selectedSkillIds = new Set(
    (slotConfig ?? [])
      .map(selectedSkillIdForSlot)
      .filter((skillId): skillId is string => Boolean(skillId)),
  );
  const filteredSkills = skills.filter((skill) => selectedSkillIds.has(skill.id));
  return filteredSkills.length === skills.length ? skills : filteredSkills;
}

export function hasSelectedSkillSlot(
  skillId: string,
  slotConfig: ComposerSlot[] | undefined,
): boolean {
  return (slotConfig ?? []).some((slot) => selectedSkillIdForSlot(slot) === skillId);
}

/** Sending trims outer whitespace; retained drafts use offsets into the untrimmed editor value. */
export function createSelectedSkillReferences(
  slotConfig: ComposerSlot[] | undefined,
  { trim = true }: { trim?: boolean } = {},
): RuntimeSkillReference[] {
  const slots = slotConfig ?? [];
  const serializedContent = slots.map(serializedSlotValue).join('');
  const leadingTrim = trim ? serializedContent.length - serializedContent.trimStart().length : 0;
  const trimmedEnd = trim ? serializedContent.trimEnd().length : serializedContent.length;
  const references: RuntimeSkillReference[] = [];
  let offset = 0;

  for (const slot of slots) {
    const value = serializedSlotValue(slot);
    const skillId = selectedSkillIdForSlot(slot);
    const end = offset + value.length;
    if (skillId && value && offset >= leadingTrim && end <= trimmedEnd) {
      references.push({ skillId, start: offset - leadingTrim, end: end - leadingTrim });
    }
    offset = end;
  }
  return references;
}

export function createWorkspaceMentionSlots(entry: WorkspaceEntrySearchItem, leadingText = '', position?: WorkspaceLinePosition): ComposerSlot[] {
  return [
    ...(leadingText ? [createTextSlot(leadingText)] : []),
    createWorkspaceMentionReferenceSlot(entry, position),
    createTextSlot(' '),
  ];
}

export function createWorkspaceMentionReferenceSlot(
  entry: WorkspaceEntrySearchItem,
  position?: WorkspaceLinePosition,
): ChatComposerReferenceSlot {
  const path = entry.absolutePath ?? entry.path;
  return {
    type: 'tag',
    key: createReferenceSlotKey(workspaceMentionSlotKeyPrefix),
    composerReference: { type: 'workspace', entry, ...(position ? { position } : {}) },
    props: {
      label: (
        <WorkspaceMentionLabel
          name={entry.name}
          path={path}
          position={position}
          type={entry.kind}
        />
      ),
      value: workspaceMentionValue(entry, position),
    },
  };
}

export function getChatComposerSlotReference(
  slot: ComposerSlot,
): ChatComposerSlotReference | null {
  return (slot as Partial<ChatComposerReferenceSlot>).composerReference ?? null;
}

export function createWorkspaceMentionInsertion(
  entry: WorkspaceEntrySearchItem,
  currentValue: string,
  currentSlots: ComposerSlot[],
  position?: WorkspaceLinePosition,
): WorkspaceMentionInsertion | null {
  if (hasWorkspaceMentionSlot(currentSlots, workspaceMentionValue(entry, position))) return null;

  const needsLeadingSpace = Boolean(currentValue) && !/\s$/u.test(currentValue);
  return {
    // ChatPromptInput cannot reliably replace a trailing text node after multiple imperative
    // insertions. Preserve existing whitespace and only add a separator when needed.
    slots: createWorkspaceMentionSlots(entry, needsLeadingSpace ? ' ' : '', position),
  };
}

function selectedSkillIdForSlot(slot: ComposerSlot): string | null {
  const reference = getChatComposerSlotReference(slot);
  return reference?.type === 'skill' ? reference.skillId : null;
}

function createReferenceSlotKey(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

function serializedSlotValue(slot: ComposerSlot): string {
  if (slot.type === 'text') return slot.value ?? '';
  if (
    slot.type === 'tag'
    && slot.props
    && 'value' in slot.props
    && typeof slot.props.value === 'string'
  ) return slot.props.value;
  return '';
}

function workspaceMentionValue(entry: WorkspaceEntrySearchItem, position?: WorkspaceLinePosition): string {
  return position ? workspaceLineMention(entry.absolutePath ?? entry.path, position) : `@${entryLabel(entry)}`;
}

function hasWorkspaceMentionSlot(slots: ComposerSlot[], resultText: string): boolean {
  return slots.some((slot) => (
    slot.type === 'tag'
    && slot.key.startsWith(workspaceMentionSlotKeyPrefix)
    && slot.props?.value === resultText
  ));
}
