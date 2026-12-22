// @vitest-environment happy-dom
import type { RuntimeThread } from '@setsuna-desktop/contracts';
import { provideHostCapability, requiredCapability } from '@setsuna-desktop/feature-core/capability';
import { defineRendererFeatureHost, rendererFeatureOperationTransportCapability } from '@setsuna-desktop/feature-core/renderer';
import { answerRendererService, interactiveAnswerRendererFeature } from '@setsuna-desktop/feature-interactive-answer/renderer';
import { AnswerServiceContext } from '../../../../../src/features/chat/generative-ui/answerService.js';
import { ToastProvider } from '@setsuna-desktop/renderer-ui';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AnswerSurface } from '../../../../../src/features/chat/generative-ui/ProgramBlock.js';
import { MarkdownRenderer } from '../../../../../src/features/chat/markdown/MarkdownRenderer.js';
import { RendererKernelProvider } from '../../../../../src/kernel/renderer-plugins/RendererKernelProvider.js';
import { createRendererPluginRuntime } from '../../../../../src/kernel/renderer-plugins/runtime.js';

it.each([
  { phase: 'commentary', responseFormats: ['setsuna-ui@1'], fence: '```setsuna-ui v1 forecast' },
  { phase: 'final_answer', responseFormats: undefined, fence: '```setsuna-ui v1 weather-cards' },
  { phase: 'final_answer', responseFormats: undefined, fence: '```setsuna-ui' },
] as const)('keeps $fence usable in $phase without host access and isolates failed blocks', async ({ phase, responseFormats, fence }) => {
  const runtime = createRendererPluginRuntime();
  const call = vi.fn(async () => { throw Error('A display block needs no thread operations'); });
  const { composition } = await defineRendererFeatureHost({ required: [interactiveAnswerRendererFeature], optional: [] }).activate({
    createUiRegistrar: (owner, track) => runtime.createRegistrar(owner, track),
    hostMessages: { 'en-US': {} },
    hostCapabilities: [provideHostCapability(rendererFeatureOperationTransportCapability, { call })],
  });
  try {
    runtime.commitInitial();
    const { answers } = composition.resolveHostDependencies({ answers: requiredCapability(answerRendererService) });
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private notify: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() { this.notify([{ isIntersecting: true }]); }
      disconnect() {}
    });
    const content = [
      'Forecast for today', '',
      fence,
      'const hours = [{hour:"18:00",temp:-1}];',
      'view("weather", <Card><Tabs options={["Now","Later"]}><Text>Cloudy</Text><Table data={hours}/></Tabs></Card>);',
      '```', '', '```setsuna-ui v1 broken',
      'const rows = [{state:"Sunny", window:"Morning"}];',
      'view("outlook", <Table data={rows}/>)', 'view("bad", <Unknown />);', '```', '',
      '```setsuna-ui v1 duplicate', 'view("a", <Text>Ambiguous</Text>);', '```', '',
      '```setsuna-ui v1 duplicate', 'view("b", <Text>Ambiguous</Text>);', '```', '', 'End of forecast',
    ].join('\n');
    const thread: RuntimeThread = {
      id: 'chat', title: 'Chat', archived: false, createdAt: '', updatedAt: '', lastSeq: 1, messageCount: 1, lastMessagePreview: '',
      turns: [{ id: 'turn', status: 'completed', items: [] }],
      messages: [{ id: 'reply', turnId: 'turn', role: 'assistant', status: 'complete', phase, createdAt: '',
        streamParts: [{ type: 'content', content }], responseFormats: responseFormats && [...responseFormats], content }],
    };
    const reply = (streaming: boolean) => <RendererKernelProvider runtime={runtime}><ToastProvider>
      <AnswerServiceContext.Provider value={answers}>
      <AnswerSurface.Provider value={{ threadId: thread.id, surface: 'main', status: () => 'completed' }}>
        <MarkdownRenderer legacyThinkingTags={false} streaming={streaming} content={content}
          sourceMessage={streaming ? { ...thread.messages[0], status: 'streaming', phase: undefined } : thread.messages[0]} />
      </AnswerSurface.Provider>
      </AnswerServiceContext.Provider>
    </ToastProvider></RendererKernelProvider>;
    const view = render(reply(true));
    // The first block loads the answer renderer through React.lazy.
    const later = await view.findByRole('tab', { name: 'Later' }, { timeout: 8000 });
    fireEvent.click(later);
    await view.findByText('18:00');
    view.rerender(reply(false));
    expect(view.getByText('18:00')).toBeTruthy();
    fireEvent.click(view.getByRole('tab', { name: 'Now' }));
    await view.findByText('Cloudy');
    // A malformed later view can only leave a verified, inert display prefix.
    expect(await view.findByText('Sunny')).toBeTruthy();
    expect(view.getByText('End of forecast')).toBeTruthy();
    expect(view.container.textContent).not.toMatch(/view\(|Ambiguous/);
    expect(call).not.toHaveBeenCalled();
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    await runtime.dispose();
  }
});
