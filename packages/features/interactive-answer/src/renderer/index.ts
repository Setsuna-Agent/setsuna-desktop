import { Component, createElement, lazy, memo, Suspense, useState, type ReactNode } from 'react';
import { declareCapabilityProvider, defineCapability, requiredCapability } from '@setsuna-desktop/feature-core/capability';
import { defineRendererDependencies, defineRendererFeature, rendererFeatureOperationTransportCapability } from '@setsuna-desktop/feature-core/renderer';
import type { ChatAnswerProps, ChatAnswerService } from '@setsuna-desktop/renderer-contracts/chat';
import { answerFeature, answerFormat, readAnswer } from '../contracts/index.js';
import { AnswerLoading } from './components/AnswerLoading.js';

export const answerRendererService = defineCapability<ChatAnswerService>({
  id: 'interactive-answer.renderer', description: 'Answer format, interactive view and static export',
});

class AnswerBoundary extends Component<{ children?: ReactNode; fallback: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

const Answer = lazy(() => import('./components/Answer.js'));
export const interactiveAnswerRendererFeature = defineRendererFeature({
  definition: answerFeature,
  provides: [declareCapabilityProvider(answerRendererService)],
  dependencies: defineRendererDependencies({ transport: requiredCapability(rendererFeatureOperationTransportCapability) }),
  setup(context) {
    context.provide(declareCapabilityProvider(answerRendererService), {
      format: answerFormat,
      View: memo(function AnswerView(props: ChatAnswerProps) {
        const [startedAt] = useState(() => performance.now());
        const loading = createElement(AnswerLoading, { locale: props.locale, startedAt });
        return createElement(AnswerBoundary, { fallback: props.fallback },
          createElement(Suspense, { fallback: loading },
            createElement(Answer, { ...props, loading, transport: context.dependencies.transport })));
      }),
      async snapshot(source, code) {
        const { renderAnswerSnapshot } = await import('./export/snapshot.js');
        return renderAnswerSnapshot(code, async () => {
          if (!source) throw Error('Missing answer source');
          const { threadId, turnId, messageId } = source;
          const { images } = await context.dependencies.transport.call(readAnswer,
            { threadId, turnId, messageId, finished: false, images: true }, { signal: AbortSignal.timeout(3000) });
          return { images: images.map(ref => ({ ref })) };
        });
      },
    });
  },
});
