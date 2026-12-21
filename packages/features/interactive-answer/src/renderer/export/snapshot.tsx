import { displayAnswer } from '../jsx/display.js';
import type { Frame, ResourceMap } from '../jsx/protocol.js';
import { AnswerWorker } from '../session/worker.js';
import { Tree } from '../components/Tree.js';
import styles from '../components/answer.css?inline';

export async function renderAnswerSnapshot(source: string, readResources: () => Promise<ResourceMap>) {
  let worker: AnswerWorker | undefined;
  let frame: Frame;
  try {
    const result = displayAnswer(source, true);
    if (result.type === 'display') frame = result.frame;
    else {
      const resources = await readResources();
      worker = await AnswerWorker.acquire(() => worker?.dispose(), AbortSignal.timeout(3000));
      const output = await worker.run({ source, final: true, state: {}, resources, seconds: 0 });
      if (!output) return null;
      frame = output.frame;
    }
    return { content: <div className="setsuna-answer"><Tree frame={frame} /></div>, styles };
  } catch {
    return null;
  } finally { worker?.dispose(); }
}
