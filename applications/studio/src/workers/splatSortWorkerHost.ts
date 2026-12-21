import { setWorkerFactory } from 'cleo'

/** The worker factory name the engine asks for (engine src/splats/sorter.ts SPLAT_SORT_WORKER). */
const SPLAT_SORT_WORKER = 'splatSort'

/**
 * Let Gaussian Splats nodes sort their splats in a worker of their own, so a capture of millions never holds up a
 * frame. Where workers are unavailable the factory throws, and the engine sorts on the main thread instead.
 */
export function installSplatSortWorker(): void {
  setWorkerFactory(SPLAT_SORT_WORKER, () => {
    if (typeof Worker === 'undefined') throw new Error('Web Workers are not available here')
    return new Worker(new URL('./splatSortWorkerEntry.ts', import.meta.url), { type: 'module', name: 'cleo-splat-sort' })
  })
}
