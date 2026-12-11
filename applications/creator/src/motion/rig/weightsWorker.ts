// The automatic weights off the main thread (autoWeights.ts): one job per worker, which the client terminates to
// cancel. Imports stay off the `cleo` barrel: a worker has no `window`.
//
//   in   { input: AutoWeightsInput }
//   out  { type: 'progress', fraction, label } | { type: 'result', joint, weight, count } | { type: 'error', error }

import { autoWeights, type AutoWeightsInput } from './autoWeights';

export interface WeightsWorkerIn { input: AutoWeightsInput }
export type WeightsWorkerOut =
  | { type: 'progress'; fraction: number; label: string }
  | { type: 'result'; joint: Int16Array; weight: Float32Array; count: number }
  | { type: 'error'; error: string };

const post = (m: WeightsWorkerOut, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (e: MessageEvent<WeightsWorkerIn>) => {
  try {
    let last = 0;
    const w = autoWeights(e.data.input, {
      progress: (fraction, label) => { const now = performance.now(); if (now - last > 80 || fraction >= 1) { last = now; post({ type: 'progress', fraction, label }); } },
    });
    post({ type: 'result', joint: w.joint, weight: w.weight, count: w.count }, [w.joint.buffer, w.weight.buffer]);
  } catch (err) {
    post({ type: 'error', error: String((err as Error)?.message ?? err) });
  }
};
