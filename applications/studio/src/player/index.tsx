import { hideLoadingWhenSmooth, setBootProgress, showError } from './pageStatus';
import { readDataHeader } from './unpack';
import { openDataBin, urlPacks } from './dataBinSource';
import { netsyncFromAllocator, netsyncFromUrl } from './netsyncJoin';
import { installShaderLibrary } from 'cleo/graphics/shaderLibrary';
import { installFeatures } from 'cleo/core/features/registry';
import { FEATURE_LOADERS } from 'cleo/modules/loaders';

// The PUBLISHED player: the standalone, data-driven runtime for a published Cleo application. It reads data.bin and the
// pack files beside it (over HTTP for a web build, over app:// for a desktop one, a range at a time where the host
// allows it) and runs it outside Studio, silent, its scripts precompiled into app.scripts.js. The boot
// itself is shared with Studio's Play-in-window page (see boot.tsx).
//
// This entry imports next to nothing, and loads the engine only once the application's shaders are installed: the
// player's shader imports are handles onto the library data.bin carries (src/graphics/shaderLibrary.ts),
// and some engine modules read theirs as they load.

/**
 * The physics worker: physics-worker.js, the player build's second entry, beside this file (a published application
 * ships both, and the chunks they share). Not written as `new Worker(new URL(...))`: Vite would take that for
 * a worker of its own to bundle. A host that refuses the module worker leaves the step on the main thread
 * (PhysicsSystem's onFailure).
 */
function createPhysicsWorker(): Worker {
  const url = new URL(/* @vite-ignore */ './physics-worker.js', import.meta.url);
  return new Worker(url, { type: 'module', name: 'cleo-physics' });
}

/**
 * The splat sort worker: splat-sort-worker.js, the player build's third entry (src/workers/splatSortWorkerEntry.ts),
 * the sort alone. Written like the physics worker's, for the same reason.
 */
function createSplatSortWorker(): Worker {
  const url = new URL(/* @vite-ignore */ './splat-sort-worker.js', import.meta.url);
  return new Worker(url, { type: 'module', name: 'cleo-splat-sort' });
}

/**
 * The remote content worker: remote-content-worker.js, the player build's fourth entry (src/player/remote/
 * remoteContentWorker.ts), which builds capture files a node reads from a URL. Written like the physics worker's.
 */
function createRemoteContentWorker(): Worker {
  const url = new URL(/* @vite-ignore */ './remote-content-worker.js', import.meta.url);
  return new Worker(url, { type: 'module', name: 'cleo-remote-content' });
}

/** Load the optional features the application was built with, each a chunk beside this one, and install them. */
async function loadFeatures(ids: readonly string[]): Promise<void> {
  const modules = await Promise.all(ids.filter(id => FEATURE_LOADERS[id]).map(async id => {
    try { return (await FEATURE_LOADERS[id]()).default; }
    catch (e) { throw new Error(`The application's ${id} feature could not be loaded (${(e as any)?.message || e}). Publish it again.`); }
  }));
  installFeatures(modules);
}

async function boot(): Promise<void> {
  // A host that ignores Range sends the whole file at once: the only wait worth a percentage.
  setBootProgress('download', 0, 'Loading');
  const { source, prefix } = await openDataBin('./data.bin', (done, total) =>
    setBootProgress('download', (done / total) * 0.8, `Downloading application data ${Math.floor((done / total) * 100)} %`));
  // A packed data.bin (version 3) is an index: its data is in the pack files beside it, each read as it is needed.
  const header = await readDataHeader(source, prefix, { openPacks: packs => urlPacks('./data.bin', packs) });
  if (header.manifest.shaders) installShaderLibrary(header.manifest.shaders);
  setBootProgress('download', 0.85, 'Loading the engine');
  const { bootPlayer } = await import('./boot');
  const config = header.manifest.config ?? {};
  // An application published with Options ▸ Project ▸ Publishing ▸ Embedding on, inside a frame, answers the page
  // around it (./embed/bridge.ts, a part of the player only such an application ships).
  let embed: { sceneStarted(name: string): void } | null = null;
  const handle = await bootPlayer({
    source: header.source,
    header,
    loadFeatures,
    // A shipped application runs silent.
    logging: false,
    physicsWorkerFactory: createPhysicsWorker,
    splatSortWorkerFactory: createSplatSortWorker,
    remoteContentWorkerFactory: createRemoteContentWorker,
    // Online when the address says which host to join (netsyncJoin.ts).
    netsync: netsyncFromUrl() ?? await netsyncFromAllocator(header.manifest.config) ?? undefined,
    onSceneStarted: name => embed?.sceneStarted(name),
  });
  if (config.embed?.enabled && window.parent !== window) {
    const { startEmbedBridge } = await import('./embed/bridge');
    embed = startEmbedBridge(handle, config.embed);
  }
  hideLoadingWhenSmooth();
}

boot().catch(showError);
