import { describe, expect, it, vi } from 'vitest';
import { InFlightRequestTracker } from '../../src/server/in-flight-requests.js';

describe('in-flight request tracker', () => {
  it('waits until every admitted handler finishes', async () => {
    const tracker = new InFlightRequestTracker();
    const finishFirst = tracker.begin();
    const finishSecond = tracker.begin();
    expect(tracker.count).toBe(2);
    const becameIdle = vi.fn();
    const waiting = tracker.waitForIdle().then(becameIdle);

    finishFirst();
    expect(tracker.count).toBe(1);
    await Promise.resolve();
    expect(becameIdle).not.toHaveBeenCalled();

    finishSecond();
    await waiting;
    expect(tracker.count).toBe(0);
    await tracker.waitForIdle();
  });
});
