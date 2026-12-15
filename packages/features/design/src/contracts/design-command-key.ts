/** A live editor step can be revoked independently of its session. */
export type DesignCommandKey = Readonly<{ sessionId: string; id: string }>;

// A queued request from a previous renderer must never become a manual file operation.
export function rejectDesignCommand(value: Record<string, unknown>) {
  if (value.command !== undefined || value.sessionId !== undefined || value.commandId !== undefined) {
    throw new Error('Design tasks cannot manage files or fonts.');
  }
}
