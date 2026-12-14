import { startTransition, useEffect, useRef, useState } from 'react';

// Match beUI's continuous text cadence, accelerating when transport bursts build up.
const streamCharactersPerSecond = 110;
const streamCatchUpWindowMs = 500;
// Markdown parsing shares the main thread with input and disclosure animations.
// Accumulate characters between commits instead of reparsing a long tail every frame.
const streamRenderIntervalMs = 50;
const streamSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

type StreamState = {
  target: string;
  visible: string;
  frame: number | null;
  nextBatchAt: number;
};

/** One frame loop consumes the latest text without restarting for each network delta. */
export function useSmoothedStreamingContent(content: string, streaming: boolean): string {
  const [visibleContent, setVisibleContent] = useState(content);
  const stateRef = useRef<StreamState>({ target: content, visible: content, frame: null, nextBatchAt: 0 });

  useEffect(() => {
    const state = stateRef.current;
    state.target = content;

    if (!streaming || !content.startsWith(state.visible)) {
      cancelStreamFrame(state);
      state.nextBatchAt = 0;
      state.visible = content;
      setVisibleContent(content);
      return;
    }
    if (state.frame !== null || state.visible === content) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let previousTime = performance.now();
    const startedAt = previousTime;
    let characterBudget = 0;
    const advance = (now: number) => {
      state.frame = null;
      // Reduced motion skips the typing animation, but rapid deltas still share
      // one Markdown render. Each batch publishes all text received so far.
      const reduce = reducedMotion.matches;
      if (!reduce) {
        const pendingLength = state.target.length - state.visible.length;
        const speed = Math.max(streamCharactersPerSecond, pendingLength * 1000 / streamCatchUpWindowMs);
        characterBudget += Math.max(0, now - previousTime) * speed / 1000;
      }
      previousTime = now;
      const count = Math.floor(characterBudget);
      if (now >= state.nextBatchAt && (reduce || (count > 0 && now - startedAt >= streamRenderIntervalMs))) {
        const nextContent = reduce
          ? state.target
          : state.target.slice(0, nextVisibleOffset(state.target, state.visible.length, count));
        characterBudget -= count;
        state.visible = nextContent;
        state.nextBatchAt = now + streamRenderIntervalMs;
        startTransition(() => setVisibleContent(nextContent));
      }
      if (state.visible.length < state.target.length) {
        state.frame = window.requestAnimationFrame(advance);
      }
    };
    if (reducedMotion.matches) advance(previousTime);
    else state.frame = window.requestAnimationFrame(advance);
  }, [content, streaming]);

  useEffect(() => {
    const state = stateRef.current;
    return () => cancelStreamFrame(state);
  }, []);

  // History, completion and corrections use the exact source immediately.
  if (!streaming || !content.startsWith(visibleContent)) return content;
  return visibleContent;
}

function cancelStreamFrame(state: StreamState): void {
  if (state.frame !== null) window.cancelAnimationFrame(state.frame);
  state.frame = null;
}

function nextVisibleOffset(content: string, offset: number, count: number): number {
  // Grapheme boundaries preserve emoji sequences and combining marks as well as CJK.
  for (const part of streamSegmenter.segment(content.slice(offset))) {
    if (count <= 0) break;
    offset += part.segment.length;
    count -= 1;
  }
  return offset;
}
