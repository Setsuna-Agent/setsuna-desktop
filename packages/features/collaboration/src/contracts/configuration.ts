import type { RuntimeConfigState } from '@setsuna-desktop/contracts';
import type { CollaborationDispatchTool } from './dispatch-approval.js';

/** Whether dispatch is automatic. The canonical preference takes precedence over the legacy alias. */
export function collaborationEnabledForConfig(config: Pick<RuntimeConfigState, 'features'> | null | undefined): boolean {
  return config?.features?.multi_agent ?? config?.features?.multi_agent_v2 ?? true;
}

export function isCollaborationDispatchTool(name: string): name is CollaborationDispatchTool {
  return name === 'spawn_agent' || name === 'resume_agent';
}
