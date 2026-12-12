// Reading a face off a clip: the face tracker scores the 52 standard face channels on each frame. The tracker,
// its runtime and its model are served by the Creator itself (no download at run time), and loaded the first
// time a face is read. Runs on the main thread, a frame at a time, yielding between frames.

import loaderUrl from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmUrl from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { CanvasSink } from 'mediabunny';
import { openVideo } from '../reference/videoImport';
import type { FaceCaptureRaw } from './faceCapture';

const MODEL_URL = `${import.meta.env.BASE_URL}models/face_landmarker.task`;

/** The widest frame handed to the tracker: a face is found well below this, and larger frames only cost time. */
const MAX_WIDTH = 960;

let tracker: Promise<FaceLandmarker> | null = null;
/** The tracker's clock, ms: its timestamps must only ever rise, across every clip it reads. */
let clock = 0;

/**
 * The tracker's runtime prints its own start-up and status lines to the console as errors and warnings (`INFO:
 * Created ... delegate`, `W1212 ... gl_context.cc ...`): kept out of the console, which reports real problems.
 * Only lines in the runtime's own log format are dropped.
 */
const TRACKER_LOG = /^(?:[IWE]\d{4} \d\d:\d\d:\d\d\.\d+ +\d+ [\w.]+:\d+\]|INFO: |WARNING: All log messages before absl)/;
let quieted = false;
function quietTrackerLog(): void {
  if (quieted) return;
  quieted = true;
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const write = console[level].bind(console);
    console[level] = (...args: unknown[]) => { if (!(typeof args[0] === 'string' && TRACKER_LOG.test(args[0]))) write(...args); };
  }
}

/** The tracker, made once (on the GPU where it can be, else the CPU). */
function faceLandmarker(): Promise<FaceLandmarker> {
  tracker ??= (async () => {
    quietTrackerLog();
    const { FaceLandmarker } = await import('@mediapipe/tasks-vision');
    const fileset = { wasmLoaderPath: loaderUrl, wasmBinaryPath: wasmUrl };
    const make = (delegate: 'GPU' | 'CPU') => FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: false,
    });
    try { return await make('GPU'); } catch { return await make('CPU'); }
  })();
  tracker.catch(() => { tracker = null; });
  return tracker;
}

export interface TrackFaceOptions {
  /** Frames read per second at most: a faster clip is read at this rate. */
  maxFps?: number;
  progress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

const abortError = () => new DOMException('Stopped', 'AbortError');

/**
 * The face channels on every frame of `blob` between video times `from` and `to` (at most `maxFps` a second).
 * A frame where no face is found holds NaN. Throws an AbortError when stopped.
 */
export async function trackFace(blob: Blob, from: number, to: number, opts: TrackFaceOptions = {}): Promise<FaceCaptureRaw> {
  const maxFps = opts.maxFps ?? 30;
  const landmarker = await faceLandmarker();
  if (opts.signal?.aborted) throw abortError();
  const input = openVideo(blob);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('This clip has no video.');
    const width = Math.min(MAX_WIDTH, track.displayWidth || MAX_WIDTH);
    const sink = new CanvasSink(track, { width, poolSize: 2 });
    const stats = await track.computePacketStats(120);
    const rate = Math.min(maxFps, stats.averagePacketRate || maxFps);
    const total = Math.max(1, Math.round((to - from) * rate));
    const step = 1 / maxFps - 1e-4;

    const times: number[] = [];
    const rows: (Float32Array | null)[] = [];
    let names: string[] | null = null;
    let last = -Infinity;
    for await (const frame of sink.canvases(from, to)) {
      if (opts.signal?.aborted) throw abortError();
      if (frame.timestamp < from - 1e-6 || frame.timestamp - last < step) continue;
      clock += Number.isFinite(last) ? Math.max(1, Math.round((frame.timestamp - last) * 1000)) : 1000;
      last = frame.timestamp;
      const result = landmarker.detectForVideo(frame.canvas as HTMLCanvasElement | OffscreenCanvas, clock);
      const shapes = result.faceBlendshapes?.[0]?.categories;
      if (shapes?.length) {
        names ??= shapes.map(c => c.categoryName);
        const row = new Float32Array(names.length).fill(NaN);
        const at = new Map(names.map((n, i) => [n, i]));
        for (const c of shapes) { const i = at.get(c.categoryName); if (i !== undefined) row[i] = c.score; }
        rows.push(row);
      } else rows.push(null);
      times.push(frame.timestamp);
      if (times.length % 5 === 0) {
        opts.progress?.(Math.min(times.length, total), total);
        // Let the page draw between frames.
        await new Promise(r => setTimeout(r, 0));
      }
    }
    opts.progress?.(total, total);
    const cols = names?.length ?? 0;
    const values = new Float32Array(times.length * cols).fill(NaN);
    rows.forEach((row, f) => { if (row) values.set(row, f * cols); });
    return { times: Float64Array.from(times), names: names ?? [], values, from, to };
  } finally {
    input.dispose();
  }
}

/** One frame of a live picture read: the channels' names and scores, or null when no face was found in it. */
export type LiveReading = { names: string[]; scores: Float32Array } | null;

/**
 * A reader for a live picture (a camera's `<video>`): call it once a frame; it reads a frame the video has not shown
 * before and answers undefined for one it has. Made once the tracker is ready (its first use loads it).
 */
export async function liveTracker(): Promise<(video: HTMLVideoElement) => LiveReading | undefined> {
  const landmarker = await faceLandmarker();
  let shown = -1;
  return (video) => {
    if (video.readyState < 2 || !video.videoWidth) return undefined;
    if (video.currentTime === shown) return undefined;
    shown = video.currentTime;
    // The clock only rises, whichever clip or camera the tracker read last.
    clock = Math.max(clock + 1, Math.round(performance.now()));
    const shapes = landmarker.detectForVideo(video, clock).faceBlendshapes?.[0]?.categories;
    if (!shapes?.length) return null;
    return { names: shapes.map(c => c.categoryName), scores: Float32Array.from(shapes, c => c.score) };
  };
}
