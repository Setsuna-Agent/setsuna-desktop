import { ATTACH_PULL_REQUEST_TOOL, PULL_REQUEST_CARDS_RESULT, READ_PULL_REQUESTS_TOOL, type PullRequestToolService } from '@setsuna-desktop/feature-pull-requests/contracts';
import type { ToolExecutionContext, ToolHost } from '../../ports/tool-host.js';

export class PullRequestToolHost implements ToolHost {
  private service: PullRequestToolService | null = null;
  bind(service: PullRequestToolService): () => void {
    this.service = service;
    return () => { if (this.service === service) this.service = null; };
  }
  private reader(context: ToolExecutionContext) {
    return context.projectId && context.mainConversation && !context.unattended && !context.readOnly
      ? this.service?.read : undefined;
  }
  async listTools(context: ToolExecutionContext) {
    const tools = this.service?.listTools(context) ?? [];
    if (this.reader(context)) tools.push({
      name: READ_PULL_REQUESTS_TOOL,
      description: 'Read one GitHub PR by number or list up to 20 open PRs in a current project repository. Setsuna shows the results as built-in cards after the reply. Summarize the conclusion without duplicating the cards, file lists or diffs unless explicitly requested.',
      inputSchema: { type: 'object', properties: {
        repository: { type: 'string', description: 'owner/repo' }, number: { type: 'integer', minimum: 1 },
      }, required: ['repository'], additionalProperties: false },
    });
    return tools;
  }
  systemPrompt(context: ToolExecutionContext, request?: Parameters<NonNullable<ToolHost['systemPrompt']>>[1]) {
    if (request && !request.tools.some((tool) => tool.name === ATTACH_PULL_REQUEST_TOOL)) return null;
    return this.service?.systemPrompt(context) ?? null;
  }
  toolRuntimeProfile(name: string) {
    return name === ATTACH_PULL_REQUEST_TOOL || name === READ_PULL_REQUESTS_TOOL ? { supportsParallel: true, approvalMode: 'selfManaged' as const } : null;
  }
  async runTool(name: string, input: unknown, context: ToolExecutionContext) {
    const read = this.reader(context);
    if (name === READ_PULL_REQUESTS_TOOL && read && context.projectId) {
      const payload = await read(input, context.projectId, context.signal);
      return { content: JSON.stringify(payload), data: payload.rows.length
        ? { resultKind: PULL_REQUEST_CARDS_RESULT, resultMajor: 1, payload } : undefined };
    }
    if (name !== ATTACH_PULL_REQUEST_TOOL || !this.service || context.readOnly) throw new Error('Pull request attachment tool is unavailable.');
    return this.service.attach(input);
  }
}
