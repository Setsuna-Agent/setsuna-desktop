import type { RuntimeMcpAuthStatus, RuntimeMcpTransport } from './mcp.js';

export type RuntimeSkillKind = 'builtin' | 'plugin' | 'user';

export type RuntimeSkillMcpDependencyInput = {
  type: 'mcp';
  /** 面向模型的工具名称所引用的稳定 MCP 服务器键。 */
  value: string;
  transport: RuntimeMcpTransport;
  label?: string;
  description?: string;
  url?: string;
  command?: string;
  args?: string[];
  oauthClientId?: string;
  oauthResource?: string;
};

export type RuntimeSkillMcpDependencyStatus =
  | 'unchecked'
  | 'missing'
  | 'disabled'
  | 'ready'
  | 'authRequired'
  | 'conflict'
  | 'error';

export type RuntimeSkillMcpDependency = RuntimeSkillMcpDependencyInput & {
  status: RuntimeSkillMcpDependencyStatus;
  authStatus?: RuntimeMcpAuthStatus;
  error?: string;
};

export type RuntimeSkillSummary = {
  id: string;
  name: string;
  /** Safe presentation token inherited from the owning Plugin when applicable. */
  icon?: string;
  /** Stable digest of the current SKILL.md instruction body when supplied by the runtime. */
  contentVersion?: string;
  /** Lower-priority definitions with the same id, never selectable by read_skill. */
  shadowed?: { kind: RuntimeSkillKind; pluginId?: string; contentVersion: string }[];
  kind: RuntimeSkillKind;
  enabled: boolean;
  description?: string;
  path?: string;
  pluginId?: string;
  mcpDependencies?: RuntimeSkillMcpDependency[];
  dependencyErrors?: string[];
};

export type RuntimeSkillDetail = RuntimeSkillSummary & {
  /** Instruction body used by the editor and model-facing tools. */
  content: string;
  /** Complete file text, including frontmatter, for source viewing and copying. */
  sourceContent: string;
  references: string[];
};

export type RuntimeSkillList = {
  extraRoots: string[];
  skills: RuntimeSkillSummary[];
};

export type RuntimeSkillInput = {
  id?: string;
  name: string;
  description?: string;
  content: string;
  enabled?: boolean;
  mcpDependencies?: RuntimeSkillMcpDependencyInput[];
};

export type RuntimeSkillPatch = {
  enabled?: boolean;
  name?: string;
  description?: string;
  content?: string;
  mcpDependencies?: RuntimeSkillMcpDependencyInput[];
};

export type RuntimeSkillMcpDependencyInstallResult = {
  skill: RuntimeSkillDetail;
  installed: string[];
  enabled: string[];
};
