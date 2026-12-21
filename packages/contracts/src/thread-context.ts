/** References to confirmed thread events at a compaction boundary, not extra instructions. */
export type RuntimeTaskCheckpoint = {
  inputIds: string[];
  reportedPlan?: { messageId: string; content: string };
  deliverables: { messageId: string; tool: string; receipt: string }[];
  results: { tool: string; resultId: string }[];
};

export type RuntimeContextCompactionNotice = {
  taskCheckpoint?: RuntimeTaskCheckpoint;
  autoCompactTokenLimit?: number;
  compactedMessageCount: number;
  compactedRequestTokens?: number;
  compactedTokens: number;
  forced?: boolean;
  historyTokens?: number;
  keptRecentMessageCount: number;
  maxContextTokens?: number;
  maxContextTokensK: number;
  message?: string;
  originalMessageCount: number;
  originalRequestTokens?: number;
  originalTokens: number;
  scope?: string;
  source?: 'local' | 'remote';
  /** Native-only checkpoint: recover these archived messages before incompatible model replay. */
  nativeSourceMessageIds?: string[];
  /** Archived sources of a portable summary, used only to invalidate dependent history on deletion. */
  summarySourceMessageIds?: string[];
  summaryRole?: string;
  summaryTokens?: number;
  targetContextTokens?: number;
  tokensUntilCompaction?: number;
  transcriptAfterMessageId?: string;
  triggerScopes?: string[];
};

export type RuntimeThreadContextCompactionState = {
  status: 'running' | 'completed';
  /** Sequence of the compaction event that supplied this budget. */
  seq?: number;
  turnId?: string;
  completedAt?: string;
  forced?: boolean;
  maxContextTokens?: number;
  maxContextTokensK?: number;
  notice?: RuntimeContextCompactionNotice;
  percent?: number;
  startedAt?: string;
  tokensUntilCompaction?: number;
  usedTokens?: number;
};

/** Last measured request anchored to an unchanged history prefix; billing totals are separate. */
export type RuntimeContextUsageBaseline = {
  modelKey: string;
  messageIds: string[];
  checkpointIds: string[];
  fingerprint: string;
  adjustment: number;
};
