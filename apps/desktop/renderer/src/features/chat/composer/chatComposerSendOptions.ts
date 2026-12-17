import {
  isRuntimeStoredMessageAttachment,
  type RuntimeConfiguredModelReference,
  type RuntimeMessageAttachment,
  type RuntimeSkillReference,
  type RuntimeThread,
} from '@setsuna-desktop/contracts';

export type ChatComposerSendOptions = {
  preserveDraft?: boolean;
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

export function createChatComposerSendOptions({
  attachments,
  goalModeEnabled,
  selectedSkillIds,
  selectedSkillReferences = [],
  supportsImageInput,
  thinkingEffort,
  thinkingEnabled,
  thinkingSupported,
}: {
  attachments: RuntimeMessageAttachment[];
  goalModeEnabled: boolean;
  selectedSkillIds: string[];
  selectedSkillReferences?: RuntimeSkillReference[];
  supportsImageInput: boolean;
  thinkingEffort: string;
  thinkingEnabled: boolean;
  thinkingSupported: boolean;
}): ChatComposerSendOptions {
  const thinking = thinkingSupported && thinkingEnabled;
  return {
    // 文档资源由 runtime 工具读取，不需要供应商提供视觉能力。
    attachments: attachments.filter((attachment) => supportsImageInput || isRuntimeStoredMessageAttachment(attachment)),
    skillIds: selectedSkillIds,
    ...(selectedSkillReferences.length ? { skillReferences: selectedSkillReferences } : {}),
    thinking,
    ...(thinking && thinkingEffort ? { thinkingEffort } : {}),
    // active turn 下会由发送动作持久化为独立的 Goal 队列项。
    ...(goalModeEnabled ? { goalMode: true } : {}),
  };
}
