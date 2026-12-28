import type { RuntimeDiagnosticReporter } from '@setsuna-desktop/contracts';
import { reportTurnEvent } from './runtime-diagnostics.js';
import type { EventBus } from '../ports/event-bus.js';

export function observeRuntimeActivity(
  bus: EventBus, publish?: (activeTurns: number) => void, diagnostic?: RuntimeDiagnosticReporter,
): () => void {
  const active = new Map<string, { threadId: string; toolsStarted: number; toolsCompleted: number }>();
  const report = () => {
    // Optional desktop observation must never fail a persisted turn or shutdown.
    try { void Promise.resolve(publish?.(active.size)).catch(() => undefined); } catch { /* Best effort. */ }
  };
  const unsubscribe = bus.subscribeAll((event) => {
    const before = active.size;
    const turn = event.turnId ? active.get(event.turnId) : undefined;
    if (event.type === 'turn.started' && event.turnId && !turn) {
      active.set(event.turnId, { threadId: event.threadId, toolsStarted: 0, toolsCompleted: 0 });
    }
    if (turn && event.type === 'tool.started') turn.toolsStarted++;
    if (turn && event.type === 'tool.completed') turn.toolsCompleted++;
    const terminal = event.type === 'turn.completed' || event.type === 'turn.cancelled' || event.type === 'runtime.error';
    if (terminal) {
      if (event.turnId) active.delete(event.turnId);
      else for (const [turnId, entry] of active) if (entry.threadId === event.threadId) active.delete(turnId);
    }
    if (before !== active.size) report();
    if (diagnostic) reportTurnEvent(diagnostic, event, active.size, terminal ? turn : undefined);
  });
  return () => { unsubscribe(); active.clear(); report(); };
}
