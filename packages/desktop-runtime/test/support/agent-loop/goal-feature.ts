import { goalFeature, type GoalState } from '@setsuna-desktop/feature-goal/contracts';
import {
  createRuntimeGoalEventRegistry,
  RuntimeGoalCoordinator,
} from '@setsuna-desktop/feature-goal/runtime';
import { createFeatureProjectionStore } from '@setsuna-desktop/feature-core/runtime';
import { createFeatureScope } from '@setsuna-desktop/feature-core/scope';
import { onTestFinished } from 'vitest';
import { ThreadStoreEventReader } from '../../../src/features/events/thread-store-event-reader.js';
import { AgentLoop, type AgentLoopOptions } from '../../../src/loop/core/agent-loop.js';
import { RuntimeEventWriter } from '../../../src/loop/lifecycle/runtime-event-writer.js';
import { readRuntimeThreadMetadata } from '../../../src/runtime/thread-metadata.js';

/** Assembles the real Goal Feature data path for AgentLoop-focused tests. */
export function createGoalEnabledAgentLoop(options: AgentLoopOptions): AgentLoop {
  const eventWriter = options.eventWriter
    ?? new RuntimeEventWriter(options.threadStore, options.eventBus);
  const loop = new AgentLoop({ ...options, eventWriter });
  const registry = createRuntimeGoalEventRegistry();
  const projection = createFeatureProjectionStore<GoalState>({
    eventReader: new ThreadStoreEventReader({
      getThreadLastSeq: async (threadId) => {
        const thread = await readRuntimeThreadMetadata(options.threadStore, threadId);
        if (!thread) throw new Error(`Thread not found: ${threadId}`);
        return thread.lastSeq;
      },
      readEventPage: (threadId, query) => options.threadStore.readEventPage(threadId, query),
    }),
    initialState: () => Object.freeze({ goal: null }),
    reduce: (state, record) => registry.reduce(state, record),
  });
  const scope = createFeatureScope({
    featureId: goalFeature.id,
    process: 'runtime',
    scopeId: 'goal-agent-loop-test',
  });
  scope.scope.track(projection, (store) => store.dispose());
  const control = new RuntimeGoalCoordinator({
    host: loop.goalRuntimeHost(),
    projection,
  });
  scope.scope.add(() => control.shutdown());
  loop.bindGoalControl(control);
  scope.activate();
  onTestFinished(() => scope.finishDispose());
  return loop;
}
