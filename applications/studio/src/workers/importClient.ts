// Main-thread client for the model-import worker: id-correlated replies, progress callbacks,
// cancel-by-terminate, and an inline fallback when no worker can be created.

import { runImportJob, ImportJob, ImportJobResult, ProgressSink } from './importJobs';
import type { ScanBuildOptions, ScanProbe } from '../utils/scans/types';
import type { VolumeChoice } from '../utils/scans/volume/volumeTypes';
import { Logger } from 'cleo';

interface Response {
  id: number;
  ok?: boolean;
  result?: ImportJobResult;
  error?: string;
  /** Present on non-terminal progress messages only. */
  progress?: number;
  stage?: string;
}

interface Pending {
  job: ImportJob;
  onProgress: ProgressSink;
  resolve: (r: ImportJobResult) => void;
  reject: (e: Error) => void;
  /** The worker has reported progress on this job, so it LOADED and was running it. */
  started: boolean;
}

/** Thrown into every in-flight parse when `cancelAll()` terminates the worker. */
export class ImportCancelled extends Error {
  constructor() { super('Import cancelled'); this.name = 'ImportCancelled'; }
}

let worker: Worker | null = null;
let unavailable = false; // set once a worker has failed; every later job runs inline
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (unavailable) return null;
  if (worker) return worker;

  try {
    // `new Worker(new URL('./x.ts', import.meta.url), { type: 'module' })` is the only form Vite
    // rewrites into a real worker chunk, and the `{ type: 'module' }` is NOT optional: Vite's
    // getWorkerType() defaults to "classic" when the second argument is absent, and would then hand a
    // classic Worker an ES module. That fails inside the worker, trips onerror, and drops every job
    // into the inline fallback below -- correct results, no error, silently off the worker thread.
    worker = new Worker(new URL('./importWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    unavailable = true;
    return null;
  }

  worker.onmessage = (event: MessageEvent<Response>) => {
    const { id, ok, result, error, progress, stage } = event.data;
    const entry = pending.get(id);
    if (!entry) return;

    // Non-terminal: report and keep waiting; deleting the pending entry here strands the request.
    if (progress !== undefined) {
      entry.started = true;
      try { entry.onProgress(progress, stage ?? ''); } catch { /* a progress sink must never fail a job */ }
      return;
    }

    pending.delete(id);
    if (ok && result) entry.resolve(result);
    else entry.reject(new Error(error || 'Import worker job failed'));
  };

  // A worker-level `error` is one of two things, and they must not be treated alike:
  //  - the worker never LOADED (a module in its graph threw at import time). Jobs that never started are
  //    re-run inline so the import still works — but loudly: it used to be silent, and every import of
  //    a big model then froze Studio with nothing in the log to say why.
  //  - the worker died MID-JOB (out of memory on a huge file). Re-running that inline would freeze
  //    Studio on exactly the input that already proved too heavy, so the job fails with an error instead.
  worker.onerror = (event: ErrorEvent) => {
    const stranded = [...pending.values()];
    pending.clear();
    worker?.terminate();
    worker = null;
    const detail = event?.message || 'unknown error';

    for (const entry of stranded) {
      if (entry.started) {
        entry.reject(new Error(`The import worker stopped while reading this model (${detail}). The file may be too large to import.`));
        continue;
      }
      unavailable = true;
      runImportJob(entry.job, entry.onProgress).then(outcome => entry.resolve(outcome.result), entry.reject);
    }
    if (unavailable)
      Logger.warn(`The model-import worker failed to start (${detail}); imports will run on the main thread and may freeze Studio.`, 'Import');
  };

  return worker;
}

function dispatch(job: ImportJob, onProgress: ProgressSink = () => {}): Promise<ImportJobResult> {
  const w = getWorker();
  if (!w) return runImportJob(job, onProgress).then(outcome => outcome.result);

  return new Promise<ImportJobResult>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { job, onProgress, resolve, reject, started: false });
    // Inputs must NOT be transferred: detaching them would strand the inline retry in onerror.
    w.postMessage({ id, job });
  });
}

/**
 * Terminate any running parse and reject every in-flight request with {@link ImportCancelled}.
 *
 * Safe to call when nothing is running. No effect on the inline fallback path.
 */
export function cancelAllImports(): void {
  if (!worker) return;
  const stranded = [...pending.values()];
  pending.clear();
  worker.terminate();
  worker = null;
  for (const entry of stranded) entry.reject(new ImportCancelled());
}

/** True when parsing is running off the main thread, so cancellation is available. */
export function importRunsInWorker(): boolean {
  return !unavailable;
}

/**
 * Parse model files into plain geometry + material descriptors, off the main thread when possible.
 *
 * Pair with `Loader.assembleAssimpModels`, which creates GL textures and must run on the main thread.
 */
export async function parseModelFiles(files: File[], onProgress?: ProgressSink) {
  const result = await dispatch({ kind: 'parseModel', files }, onProgress);
  if (result.kind !== 'parseModel') throw new Error('Unexpected import job result');
  return result.parsed;
}

/**
 * Parse .gltf/.glb files into descriptors, off the main thread when possible.
 *
 * `animated` also extracts skins/animations/joint bindings. Pair with `Loader.assembleGltfModels`.
 */
export async function parseGltfFiles(files: File[], animated: boolean, onProgress?: ProgressSink) {
  const result = await dispatch({ kind: 'parseGltf', files, animated }, onProgress);
  if (result.kind !== 'parseGltf') throw new Error('Unexpected import job result');
  return result.parsed;
}

/**
 * Parse .fbx (or a .glb the native reader refused) by converting to glTF2 first, off the main thread when possible.
 *
 * Unlike `parseModelFiles`, this route carries bones. Pair with `Loader.assembleGltfModels`.
 */
export async function parseModelAsGltfFiles(files: File[], animated: boolean, onProgress?: ProgressSink, weldCreaseDeg?: number) {
  const result = await dispatch({ kind: 'parseModelAsGltf', files, animated, weldCreaseDeg }, onProgress);
  if (result.kind !== 'parseGltf') throw new Error('Unexpected import job result');
  // `recovered` rides along: the maps assimp's glTF2 exporter dropped, for assembleGltfModels to
  // re-attach. Only this route produces it.
  return { parsed: result.parsed, recovered: result.recovered };
}

/**
 * Cut an HDRI sky (a Radiance .hdr panorama) into a Skybox's six faces, off the main thread when possible.
 * Rejects with `ImportCancelled` when `cancelAllImports()` fires.
 */
export async function convertHdriToCube(file: File, options: { faceSize?: number; exposureEv?: number } = {}, onProgress?: ProgressSink) {
  const result = await dispatch({ kind: 'hdriToCube', file, ...options }, onProgress)
  if (result.kind !== 'hdriToCube') throw new Error('Unexpected import job result')
  return result
}

/**
 * An HDRI sky (a Radiance .hdr or OpenEXR panorama) as an 8-bit 2:1 panorama, off the main thread when possible: the
 * texture a Skybox shows as its panorama. Rejects with `ImportCancelled` when `cancelAllImports()` fires.
 */
export async function convertHdriToPanorama(file: File, options: { width?: number; exposureEv?: number } = {}, onProgress?: ProgressSink) {
  const result = await dispatch({ kind: 'hdriToPanorama', file, ...options }, onProgress)
  if (result.kind !== 'hdriToPanorama') throw new Error('Unexpected import job result')
  return result
}

/**
 * Parse animation clips (+ the source skeleton) out of any model file, off the main thread when possible.
 *
 * Rejects with `ImportCancelled` when `cancelAllImports()` fires.
 */
export async function parseAnimationFiles(files: File[], onProgress?: ProgressSink) {
  const result = await dispatch({ kind: 'parseAnimations', files }, onProgress);
  if (result.kind !== 'parseAnimations') throw new Error('Unexpected import job result');
  return result.parsed;
}

/**
 * Read an IFC file into an Element Model's batches and element table, off the main thread when possible.
 * Rejects with `ImportCancelled` when `cancelAllImports()` fires.
 */
export async function parseIfcFile(file: File, onProgress?: ProgressSink) {
  const result = await dispatch({ kind: 'parseIfc', file }, onProgress)
  if (result.kind !== 'parseIfc') throw new Error('Unexpected import job result')
  return result.read
}

/**
 * Read a point cloud or splat capture once through, for its review: counts, bounds, attributes, previews
 * (utils/scans/types.ts). Off the main thread when possible; rejects with `ImportCancelled` when cancelled.
 */
export async function probeScanFile(file: File, onProgress?: ProgressSink): Promise<ScanProbe> {
  const result = await dispatch({ kind: 'probeScan', file }, onProgress)
  if (result.kind !== 'probeScan') throw new Error('Unexpected import job result')
  return result.probe
}

/** Build a probed scan into a point cloud asset's container (a Blob) and its header. */
export async function buildPointCloudFile(file: File, probe: ScanProbe, decision: ScanBuildOptions, onProgress?: ProgressSink) {
  const result = await dispatch({ kind: 'buildPointCloud', file, probe, decision }, onProgress)
  if (result.kind !== 'buildPointCloud') throw new Error('Unexpected import job result')
  return { blob: result.blob, header: result.header }
}

/**
 * Read volume scan files (NIfTI, NRRD, DICOM series, their labels) into the scans they hold, for the review; the worker
 * holds each scan until it is built or let go of. Rejects with `ImportCancelled` when cancelled.
 */
export async function probeVolumeFiles(files: File[], onProgress?: ProgressSink) {
  const result = await dispatch({ kind: 'probeVolumes', files }, onProgress)
  if (result.kind !== 'probeVolumes') throw new Error('Unexpected import job result')
  return { probes: result.probes, skipped: result.skipped }
}

/** Build a held volume scan into its asset's container (a Blob) and its header. */
export async function buildVolumeFile(token: string, choice: VolumeChoice, onProgress?: ProgressSink) {
  const result = await dispatch({ kind: 'buildVolume', token, choice }, onProgress)
  if (result.kind !== 'buildVolume') throw new Error('Unexpected import job result')
  return { blob: result.blob, header: result.header }
}

/**
 * Give a volume scan asset's stored payload (`scan`) the labels in `files`, in place of any it had: its new payload and
 * header, where the labels came from, and the files passed over. Rejects with `ImportCancelled` when cancelled.
 */
export async function addVolumeLabelFiles(scan: Blob, files: File[], onProgress?: ProgressSink) {
  const result = await dispatch({ kind: 'addVolumeLabels', scan, files }, onProgress)
  if (result.kind !== 'addVolumeLabels') throw new Error('Unexpected import job result')
  return { blob: result.blob, header: result.header, source: result.source, skipped: result.skipped }
}

/** Let go of held volume scans (their import was cancelled at the review). */
export function releaseVolumeScans(tokens: string[]): void {
  if (tokens.length) void dispatch({ kind: 'releaseVolumes', tokens }).catch(() => {})
}

/** Build a probed splat capture into a splat asset's container (a Blob) and its header. */
export async function buildSplatsFile(file: File, probe: ScanProbe, decision: ScanBuildOptions, onProgress?: ProgressSink) {
  const result = await dispatch({ kind: 'buildSplats', file, probe, decision }, onProgress)
  if (result.kind !== 'buildSplats') throw new Error('Unexpected import job result')
  return { blob: result.blob, header: result.header }
}
