// @vitest-environment happy-dom
import type { DesktopRuntimeClient, RuntimeThread } from '@setsuna-desktop/contracts';
import type { RendererOwnedSlotRenderer } from '@setsuna-desktop/feature-core/renderer';
import { AnswerServiceContext } from '../../../../../src/features/chat/generative-ui/answerService.js';
import { chatToolResultResolverSlot, type ChatAnswerProps } from '@setsuna-desktop/renderer-contracts/chat';
import { ToastProvider } from '@setsuna-desktop/renderer-ui';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ChatWorkspace } from '../../../../../src/features/chat/ChatWorkspace.js';
import { useChatTurnActions } from '../../../../../src/features/chat/hooks/useChatTurnActions.js';
import { RendererKernelProvider, RendererOwnedSlotsProvider } from '../../../../../src/kernel/renderer-plugins/RendererKernelProvider.js';
import { createRendererPluginRuntime } from '../../../../../src/kernel/renderer-plugins/runtime.js';

const noop = () => undefined;
const slots: RendererOwnedSlotRenderer = {
  chain: () => null as never, keyed: () => null, keyedEntries: () => [], list: () => null, listEntryIds: () => [],
  single: (_slot, props) => (props as { renderDefault?: () => ReactNode }).renderDefault?.() ?? null,
};
const question = 'Compare both options';
const createdAt = '2026-12-01T12:00:00Z';
const thread: RuntimeThread = {
  id: 'chat', title: 'Chat', archived: false, createdAt, updatedAt: createdAt, lastSeq: 1, messageCount: 2, lastMessagePreview: '',
  turns: [{ id: 'turn', status: 'completed', items: [] }],
  messages: [{ id: 'earlier', turnId: 'turn', role: 'assistant', status: 'complete', phase: 'commentary', createdAt,
    responseFormats: ['setsuna-ui@1'], streamParts: [], content: '```setsuna-ui v1 early\nview("a", <SendMessage label="Early" text="Send early"/>);\n```' },
  { id: 'answer', turnId: 'turn', role: 'assistant', status: 'complete', phase: 'final_answer', createdAt,
    responseFormats: ['setsuna-ui@1'], streamParts: [], content: '```setsuna-ui v1 options\nview("a", <SendMessage label="Compare" text="Compare both options"/>);\n```' }],
};

// The feature owns JSX evaluation. Exercise the host with the same inputs a completed frame can request.
function FollowUp({ messageId, renderCompose, renderSendMessage }: ChatAnswerProps) {
  if (messageId === 'earlier') return <>{renderSendMessage?.('Early', 'Send early', false)}</>;
  return <>
    {renderCompose?.('Draft', question, false)}
    {renderCompose?.('Draft reference', '[@Private](thread://other)', false)}
    {renderCompose?.('Draft location', '@"src/foo.ts"#12', false)}
    {renderSendMessage?.('Compare', question, false)}
    {renderSendMessage?.('Reference', '[@Private](thread://other)', false)}
  </>;
}

it.each([false, true])('preserves existing drafts and excludes thread mentions from generated drafts and sends (busy=%s)', async busy => {
  const runtime = createRendererPluginRuntime();
  const owner = { pluginId: 'core.chat-host', scopeId: 'fixture:chat' };
  runtime.declareRoot(owner, { slot: chatToolResultResolverSlot, fallback: { resolve: () => null } });
  const answers = { format: 'setsuna-ui@1', View: FollowUp, snapshot: async () => null };
  runtime.commitInitial();
  const setDraft = vi.fn();
  const sendTurn = vi.fn(async () => ({ accepted: true, turnId: 'next' }));
  const queueTurnInput = vi.fn(async () => ({ accepted: true }));
  const client = { sendTurn, queueTurnInput } as unknown as DesktopRuntimeClient;
  const activeTurnId = busy ? 'running' : null;
  function Chat({ draft }: { draft: string }) {
    const actions = useChatTurnActions({
      activeProjectId: null, activeTurnId, client, composerKey: thread.id, currentThread: thread, draft,
      setDraft, setCurrentThread: noop, setActiveTurnId: noop, setError: noop, claimComposerForThread: noop,
      reloadThreads: async () => [], terminalTurnIdsRef: useRef(new Set<string>()),
    });
    return <ChatWorkspace activeTurnId={activeTurnId} client={client} config={null} canClearContext={false}
      composerKey={thread.id} currentThread={thread} draft={draft} draftSendIntent="goal" skills={[]}
      capabilitySelectionRequest={null} onCapabilitySelectionRequestConsumed={noop} onDraftChange={setDraft}
      onSend={actions.sendInput} onAnswerApproval={async () => undefined} queuedTurnActions={actions}
      onDeleteMessages={noop} onEditUserMessage={noop} onAccessModeChange={noop} onCancelActiveTurn={noop}
      onClearContext={noop} onCompactContext={noop} onSelectModel={noop} onStartThreadReview={vi.fn()} onSearchProjectEntries={vi.fn()} />;
  }

  try {
    const chat = (draft: string) => <RendererKernelProvider runtime={runtime}><RendererOwnedSlotsProvider slots={slots}>
      <AnswerServiceContext.Provider value={answers}><ToastProvider><Chat draft={draft} /></ToastProvider></AnswerServiceContext.Provider>
    </RendererOwnedSlotsProvider></RendererKernelProvider>;
    const { rerender } = render(chat(''));
    const plain = await screen.findByRole('button', { name: 'Draft' });
    setDraft.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Draft reference' }));
    fireEvent.click(screen.getByRole('button', { name: 'Draft location' }));
    expect(setDraft).not.toHaveBeenCalled();
    fireEvent.click(plain);
    expect(setDraft.mock.calls[0][0]('')).toBe(question);
    rerender(chat(question));
    const button = await screen.findByRole('button', { name: 'Compare' });
    expect(screen.queryByRole('button', { name: 'Early' })).toBeNull();
    setDraft.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reference' }));
    await act(async () => { fireEvent.click(button); fireEvent.click(button); });
    expect(busy ? sendTurn : queueTurnInput).not.toHaveBeenCalled();
    expect(busy ? queueTurnInput : sendTurn).toHaveBeenCalledExactlyOnceWith(thread.id, expect.objectContaining({
      input: question, clientId: expect.any(String), attachments: [], skillIds: undefined, ...(busy && { kind: 'message' }),
    }));
    expect(setDraft).not.toHaveBeenCalled();
  } finally {
    cleanup();
    await runtime.dispose();
  }
});
