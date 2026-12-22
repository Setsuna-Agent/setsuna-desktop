import type { RuntimePluginReference } from '@setsuna-desktop/contracts';
import type { RuntimeToolHookRunner, RuntimeToolPostHookInput } from '../../hooks/runtime-hooks.js';
import type { ExtensionRuntime } from '../../ports/extension-runtime.js';
import { appendHookAdditionalContexts } from './tool-orchestrator-policy.js';

/** Both live and recovered tool results cross this boundary before entering model history or range storage. */
export async function filterToolResult(input: RuntimeToolPostHookInput, options: {
  hookRunner?: RuntimeToolHookRunner | null;
  extensions?: Pick<ExtensionRuntime, 'dispatch'>;
  plugin?: RuntimePluginReference;
  additionalContexts?: string[];
}) {
  const { context, environment, parsedArguments, result, toolCall } = input;
  let content = result.content;
  const postHookOutcome = await options.hookRunner?.runPostToolUse(input);
  const modelVisibleHookFeedback = postHookOutcome?.feedbackMessage
    || (postHookOutcome?.shouldBlock ? 'PostToolUse hook blocked the tool result.' : undefined);
  if (modelVisibleHookFeedback) content = modelVisibleHookFeedback;
  const postExtensionOutcome = await options.extensions?.dispatch('tool.after', {
    ...(context.unattended ? { unattended: true } : {}),
    threadId: context.threadId,
    turnId: context.turnId,
    projectId: context.projectId,
    toolCallId: toolCall.id,
    cwd: environment.cwd,
    ...(context.features ? { features: context.features } : {}),
    signal: context.signal,
    payload: {
      tool: { id: toolCall.id, name: toolCall.name },
      input: parsedArguments,
      result: {
        content: result.content,
        ...(result.preview ? { preview: result.preview } : {}),
        ...(result.data !== undefined ? { data: result.data } : {}),
      },
      ...(options.plugin ? { plugin: options.plugin } : {}),
    },
  });
  const extensionFeedback = postExtensionOutcome?.feedback
    || (postExtensionOutcome?.block ? postExtensionOutcome.reason || 'Extension blocked the tool result.' : undefined);
  if (extensionFeedback) content = extensionFeedback;
  const hookAdditionalContexts = [
    ...(options.additionalContexts ?? []),
    ...(postHookOutcome?.additionalContexts ?? []),
    ...(postExtensionOutcome?.context ?? []),
  ];
  if (hookAdditionalContexts.length) {
    content = appendHookAdditionalContexts(content, hookAdditionalContexts);
  }
  const resultBlocked = Boolean(postHookOutcome?.shouldBlock || postExtensionOutcome?.block);
  if (resultBlocked) content = `Tool execution completed, but post-execution validation blocked the result. The execution was not rolled back.\n${content}`;
  // Supplemental instructions leave the original data intact. A replacement must hide it,
  // even when the replacement text happens to compare equal to the original.
  return { content, blocked: resultBlocked, replaced: Boolean(modelVisibleHookFeedback || extensionFeedback) };
}
