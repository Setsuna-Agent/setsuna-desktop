import type { RuntimeMessageAttachment, WorkspaceEntrySearchItem } from '@setsuna-desktop/contracts';
import type { RendererAppRouteId } from '@setsuna-desktop/renderer-contracts/shell';
import type { SourceLineRange } from '../shared/code/fileLineSelection.js';

export type MainView = RendererAppRouteId;

export type ConversationOverviewVisibility = 'auto' | 'hidden' | 'shown';

export type ChatSearchMatch = {
  query: string;
  messageId?: string;
};

export type ChatFindRequest = {
  threadId: string;
  requestId: number;
  match?: ChatSearchMatch;
};

export type ChatCapabilitySelectionRequest = {
  kind: 'skill' | 'plugin';
  id: string;
  requestId: number;
};

export type ChatWorkspaceMentionRequest = {
  entry: WorkspaceEntrySearchItem;
  position?: SourceLineRange;
  requestId: number;
};

export type ChatImageAttachmentRequest = {
  attachment: RuntimeMessageAttachment;
  requestId: number;
};

export type ChatImageAttachmentOutcome =
  | 'added'
  | 'limit-reached'
  | 'unavailable'
  | 'unsupported';
