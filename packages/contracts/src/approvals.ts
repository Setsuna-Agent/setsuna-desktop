import type { RuntimeApprovalReviewer } from './config.js';

export const REQUEST_USER_INPUT_TOOL_NAME = 'request_user_input';

export type RuntimeApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export type RuntimeApprovalResolutionSource = 'user' | 'automatic' | 'system';

export type RuntimeApprovalReviewRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type RuntimeApprovalUserAuthorization = 'unknown' | 'low' | 'medium' | 'high';

export type RuntimeApprovalReviewStatus = 'allowed' | 'denied' | 'failed' | 'timed_out';

/** Persisted, audit-safe result. Exact tool arguments are deliberately omitted. */
export type RuntimeApprovalReviewAssessment = {
  status: RuntimeApprovalReviewStatus;
  rationale: string;
  /** Reviewer-authored summary for display. Must not include raw secrets or full arguments. */
  riskSummary?: string;
  /** Material side effects the user should consider before manually approving. */
  potentialImpact?: string;
  riskLevel?: RuntimeApprovalReviewRiskLevel;
  userAuthorization?: RuntimeApprovalUserAuthorization;
  providerId?: string;
  model?: string;
};

export type RuntimeApprovalRetryKind = 'sandbox_readable_root' | 'sandbox_bypass';

export type RuntimeApprovalDecision =
  | 'approve'
  | 'approve_for_turn_with_strict_auto_review'
  | 'approve_for_session'
  | 'approve_persistently'
  | 'approve_exec_policy_amendment'
  | 'approve_network_policy_amendment'
  | 'reject'
  | 'cancel';

export type RuntimeNetworkApprovalProtocol = 'http' | 'https' | 'socks5-tcp' | 'socks5-udp' | 'tcp' | 'unknown';

export type RuntimeNetworkApprovalContext = {
  host: string;
  protocol: RuntimeNetworkApprovalProtocol;
  port: number;
  target: string;
};

export type RuntimeNetworkPolicyRuleAction = 'allow' | 'deny';

export type RuntimeNetworkPolicyAmendment = {
  host: string;
  action: RuntimeNetworkPolicyRuleAction;
};

export type RuntimeExecPolicyAmendment = string[];

export type RuntimeApprovalAvailableDecision =
  | { type: 'approve' }
  | { type: 'approve_for_turn_with_strict_auto_review' }
  | { type: 'approve_for_session' }
  | { type: 'approve_persistently' }
  | { type: 'approve_exec_policy_amendment'; proposedExecPolicyAmendment: RuntimeExecPolicyAmendment }
  | { type: 'approve_network_policy_amendment'; networkPolicyAmendment: RuntimeNetworkPolicyAmendment }
  | { type: 'reject' }
  | { type: 'cancel' };

export type RuntimePermissionGrantScope = 'turn' | 'session';

export type RuntimePermissionGrantResponse = {
  permissions?: unknown;
  scope?: RuntimePermissionGrantScope;
  strictAutoReview?: boolean;
  strict_auto_review?: boolean;
};

export type RuntimePermissionApprovalContext = {
  environmentId: string;
  cwd?: string;
  reason?: string;
  requestedPermissions: unknown;
  grantedPermissions: unknown;
  availableScopes: RuntimePermissionGrantScope[];
};

export type RuntimeStructuredInputValue = string | number | boolean | string[];

export type RuntimeStructuredInputOption = {
  const: string;
  title: string;
  description?: string;
};

export type RuntimeStructuredInputField = {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array';
  title?: string;
  description?: string;
  placeholder?: string;
  multiline?: boolean;
  default?: RuntimeStructuredInputValue;
  enum?: string[];
  enumNames?: string[];
  oneOf?: RuntimeStructuredInputOption[];
  items?: {
    enum?: string[];
    anyOf?: RuntimeStructuredInputOption[];
  };
  format?: 'date' | 'date-time' | 'email' | 'uri';
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
};

export type RuntimeStructuredInputSchema = {
  type: 'object';
  properties: Record<string, RuntimeStructuredInputField>;
  required?: string[];
};

export type RuntimeMcpElicitationValue = RuntimeStructuredInputValue;
export type RuntimeMcpElicitationOption = RuntimeStructuredInputOption;
export type RuntimeMcpElicitationField = RuntimeStructuredInputField;
export type RuntimeMcpElicitationSchema = RuntimeStructuredInputSchema;

export type RuntimeUserInputRequest = {
  title?: string;
  message: string;
  requestedSchema: RuntimeStructuredInputSchema;
  autoResolutionMs?: number;
  expiresAt?: string;
};

/** 自填内容与选项 ID 分开传递。多选时 selected 只包含勾选的预设选项。 */
export type RuntimeUserInputOtherAnswer = { other: string; selected?: string[] };
export type RuntimeUserInputValue = RuntimeStructuredInputValue | RuntimeUserInputOtherAnswer;

export type RuntimeUserInputResponse = {
  action: 'submit' | 'decline' | 'cancel' | 'timeout';
  values?: Record<string, RuntimeUserInputValue>;
};

/**
 * MCP 信息征询的安全可持久化投影。有意省略 URL 的查询参数和片段数据；
 * 连接管理器只会在请求等待期间保留可操作的 URL。
 */
export type RuntimeMcpElicitation =
  | {
      mode: 'form';
      serverKey: string;
      message: string;
      requestedSchema: RuntimeMcpElicitationSchema;
    }
  | {
      mode: 'url';
      serverKey: string;
      message: string;
      displayUrl: string;
      elicitationId: string;
    };

export type RuntimeMcpElicitationResponse = {
  action: 'accept' | 'decline' | 'cancel';
  content?: Record<string, RuntimeMcpElicitationValue>;
};

export type RuntimeApprovalRequest = {
  id: string;
  threadId: string;
  turnId: string;
  toolCallId: string;
  toolName: string;
  reason: string;
  argumentsPreview: string;
  reviewer?: RuntimeApprovalReviewer;
  retryKind?: RuntimeApprovalRetryKind;
  proposedExecPolicyAmendment?: RuntimeExecPolicyAmendment;
  networkApprovalContext?: RuntimeNetworkApprovalContext;
  proposedNetworkPolicyAmendments?: RuntimeNetworkPolicyAmendment[];
  environmentId?: string;
  additionalPermissions?: unknown;
  permissionApprovalContext?: RuntimePermissionApprovalContext;
  elicitation?: RuntimeMcpElicitation;
  userInput?: RuntimeUserInputRequest;
  availableDecisions?: RuntimeApprovalAvailableDecision[];
  status: RuntimeApprovalStatus;
  createdAt: string;
  resolvedAt?: string;
  decision?: RuntimeApprovalDecision;
  message?: string;
};

export type RuntimeApprovalList = {
  approvals: RuntimeApprovalRequest[];
};

export type AnswerRuntimeApprovalInput = {
  decision: RuntimeApprovalDecision;
  proposedExecPolicyAmendment?: RuntimeExecPolicyAmendment;
  networkPolicyAmendment?: RuntimeNetworkPolicyAmendment;
  permissionGrant?: RuntimePermissionGrantResponse;
  elicitationResponse?: RuntimeMcpElicitationResponse;
  userInputResponse?: RuntimeUserInputResponse;
  message?: string;
};
