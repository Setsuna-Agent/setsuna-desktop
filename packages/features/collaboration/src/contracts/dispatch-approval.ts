export type CollaborationDispatchTool = 'spawn_agent' | 'resume_agent';
export type CollaborationDispatchTarget = { role: string; name?: string } | { thread_id: string };
export type CollaborationDispatchDetails = Readonly<{ task: string; target: CollaborationDispatchTarget }>;
export type CollaborationDispatchMember = CollaborationDispatchDetails & Readonly<{
  toolCallId: string;
  toolName: CollaborationDispatchTool;
}>;

/** Desktop and App Server must describe the same scope, including approvals saved before batching. */
export function readCollaborationDispatchMembers(
  toolCallId: string, toolName: CollaborationDispatchTool, preview?: string, reason?: string,
): CollaborationDispatchMember[] {
  let args: Record<string, unknown> = {};
  if (preview) {
    try {
      const parsed: unknown = JSON.parse(preview);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
    } catch { /* A legacy preview can be truncated. Its recorded reason is still available. */ }
  }
  const members = args.dispatches;
  if (Array.isArray(members) && members.length >= 2 && members.every(isDispatchMember)
    && members[0].toolCallId === toolCallId && members[0].toolName === toolName) return members;
  const target = toolName === 'spawn_agent'
    ? { role: Object.keys(args).length ? text(args.role) || 'default' : '', name: text(args.name) }
    : { thread_id: text(args.thread_id ?? args.threadId ?? args.receiver_thread_id ?? args.receiverThreadId) };
  return [{ toolCallId, toolName, task: text(reason) || text(args.prompt ?? args.content ?? args.task ?? args.input), target }];
}

function text(value: unknown): string { return typeof value === 'string' ? value.trim() : ''; }

function isDispatchMember(value: unknown): value is CollaborationDispatchMember {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<CollaborationDispatchMember>;
  if (typeof entry.toolCallId !== 'string' || typeof entry.task !== 'string' || !entry.target || typeof entry.target !== 'object') return false;
  if (entry.toolName === 'resume_agent') return 'thread_id' in entry.target && typeof entry.target.thread_id === 'string';
  return entry.toolName === 'spawn_agent' && 'role' in entry.target && typeof entry.target.role === 'string'
    && (entry.target.name === undefined || typeof entry.target.name === 'string');
}
