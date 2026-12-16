// The splat sort worker, as this app's bundler builds it: the engine's own worker module (src/splats/splatSortWorker.ts,
// the sort and nothing else). Here, beside the other workers, because Vite only bundles a worker it is pointed at
// with a relative `new URL('./x.ts', import.meta.url)`; the player build takes this file as an entry of its own.
import 'cleo/splats/splatSortWorker';
