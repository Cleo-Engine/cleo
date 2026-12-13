// The main-thread side of weightsWorker.ts: a worker per job, terminated when the job is cancelled (an
// AbortSignal), so a long Dijkstra stops at once rather than when it next looks up.

import type { AutoWeightsInput } from './autoWeights';
import type { WeldWeights } from './smoothWeights';
import type { WeightsWorkerOut } from './weightsWorker';

export function computeWeights(input: AutoWeightsInput, opts: { signal?: AbortSignal; progress?: (fraction: number, label: string) => void } = {}): Promise<WeldWeights> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return; }
    const w = new Worker(new URL('./weightsWorker.ts', import.meta.url), { type: 'module' });
    const done = () => { w.terminate(); opts.signal?.removeEventListener('abort', abort); };
    const abort = () => { done(); reject(new DOMException('Cancelled', 'AbortError')); };
    opts.signal?.addEventListener('abort', abort, { once: true });
    w.onmessage = (e: MessageEvent<WeightsWorkerOut>) => {
      const m = e.data;
      if (m.type === 'progress') { opts.progress?.(m.fraction, m.label); return; }
      done();
      if (m.type === 'result') resolve({ joint: m.joint, weight: m.weight, count: m.count });
      else reject(new Error(m.error));
    };
    w.onerror = e => { done(); reject(new Error(e.message || 'The weights worker failed')); };
    w.postMessage({ input });
  });
}
