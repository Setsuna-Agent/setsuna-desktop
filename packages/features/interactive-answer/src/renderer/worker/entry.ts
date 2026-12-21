import { createEngine } from './engine.js';
import type { Run } from '../jsx/protocol.js';

void createEngine().then(engine => {
  self.onmessage = (event: MessageEvent<Run>) => self.postMessage(engine.run(event.data));
  self.postMessage({ type: 'ready' });
}).catch(() => self.postMessage({ type: 'failed' }));
