import {
  isRuntimeStoredMessageAttachment,
  type RuntimeConfiguredModelReference,
  type RuntimeEditorContext,
  type RuntimeMessageAttachment,
  type RuntimeSkillReference,
  type RuntimeThread,
} from '@setsuna-desktop/contracts';

export type ChatComposerSendOptions = {
  editorContext?: RuntimeEditorContext;
  preserveDraft?: boolean;
  /** Start an independent conversation for this external input without moving the current draft. */
  newThread?: boolean;
  clientId?: string;
  /** Renderer-only notification of the thread that will receive this submission. */
  onThreadResolved?(thread: RuntimeThread): void;
  attachments?: RuntimeMessageAttachment[];
  goalMode?: boolean;
  modelSelection?: RuntimeConfiguredModelReference;
  skillIds?: string[];
  skillReferences?: RuntimeSkillReference[];
  thinking?: boolean;
  thinkingEffort?: string;
};

export type ChatComposerSubmission = { preserveDraft: true } | {
  attachments: RuntimeMessageAttachment[];
  selectedSkillIds: string[];
  selectedSkillReferences?: RuntimeSkillReference[];
};

export function createChatComposerSendOptions({
  thinkingEffort,
  thinkingEnabled,
  thinkingSupported,
  ...submission
}: ChatComposerSubmission & {
  goalModeEnabled: boolean;
  supportsImageInput: boolean;
  thinkingEffort: string;
  thinkingEnabled: boolean;
  thinkingSupported: boolean;
}): ChatComposerSendOptions {
  const thinking = thinkingSupported && thinkingEnabled;
  const thinkingOptions = { thinking, ...(thinking && thinkingEffort ? { thinkingEffort } : {}) };
  // 来自画布和回答卡片的消息沿用思考设置，附件、Skill 和 Goal 只属于输入框草稿。
  if ('preserveDraft' in submission) return { ...thinkingOptions, preserveDraft: true };
  const { attachments, goalModeEnabled, selectedSkillIds, selectedSkillReferences = [], supportsImageInput } = submission;
  return {
    // 文档资源由 runtime 工具读取，不需要供应商提供视觉能力。
    attachments: attachments.filter((attachment) => supportsImageInput || isRuntimeStoredMessageAttachment(attachment)),
    skillIds: selectedSkillIds,
    ...(selectedSkillReferences.length ? { skillReferences: selectedSkillReferences } : {}),
    ...thinkingOptions,
    // active turn 下会由发送动作持久化为独立的 Goal 队列项。
    ...(goalModeEnabled ? { goalMode: true } : {}),
  };
}
