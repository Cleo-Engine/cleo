// Face ▸ Live: the face read off the camera as it comes, driving the character's face on the stage, and recorded
// as a take: the clip (camera and microphone) and the scores read while it was filmed, so the take is a face reading
// at once (no second read of the clip).
//
// LiveFaceProcessor turns each frame's raw scores into control values: the face at rest taken off (Auto: each
// channel's resting value followed from below; Rest now: this frame's), scaled, sides swapped when asked, and
// smoothed forward with the same speed-aware low-pass a read clip gets both ways (calm holds, quick blinks). Plain
// math, so the tests run it. LiveFace is the camera, the tracker loop and the recording.

import { otherSideOf, type FaceCaptureRaw } from './faceCapture';
import type { LiveReading } from './faceTracker';
import { openCamera, recordCamera, type CameraRecording } from '../reference/cameraRecord';

export interface LiveFaceSettings {
  /** 0..2. */
  strength: number;
  /** 0 keeps every flicker; 1 is calm. */
  smoothing: number;
  /** Swap left and right (the camera films as it sees: the left eye is on the picture's right). */
  mirror: boolean;
}

export const DEFAULT_LIVE_SETTINGS: LiveFaceSettings = { strength: 1, smoothing: 0.4, mirror: false };

interface Channel { rest: number; x: number; dx: number; seen: boolean }

export class LiveFaceProcessor {
  private readonly channels = new Map<string, Channel>();
  private last = -1;
  /** The control values now, by channel name (sides swapped when asked). */
  readonly values = new Map<string, number>();
  /** The rest is followed from below on its own until Rest now fixes it. */
  private fixedRest: Map<string, number> | null = null;
  private lastRaw: { names: string[]; scores: Float32Array } | null = null;

  constructor(public settings: LiveFaceSettings = { ...DEFAULT_LIVE_SETTINGS }) {}

  /** This frame's reading at `time` seconds; a frame without a face eases every value back to rest. */
  push(reading: LiveReading, time: number): void {
    const dt = this.last < 0 ? 1 / 30 : Math.max(1e-3, Math.min(0.25, time - this.last));
    this.last = time;
    const s = this.settings;
    const minCutoff = 0.4 + 11.6 * (1 - s.smoothing) ** 2, beta = 0.6, derivCutoff = 1;
    const alpha = (cutoff: number) => { const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); };
    if (reading) this.lastRaw = reading;
    const names = reading?.names ?? [...this.channels.keys()];
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      if (name.startsWith('_')) continue;
      let c = this.channels.get(name);
      if (!c) this.channels.set(name, c = { rest: 1, x: 0, dx: 0, seen: false });
      let target = 0;
      if (reading) {
        const raw = reading.scores[i];
        // Auto rest: down at once to anything lower, up again slowly (a held smile is not taken for the rest).
        if (!this.fixedRest) c.rest = !c.seen ? raw : raw < c.rest ? raw : c.rest + (raw - c.rest) * Math.min(1, dt * 0.05);
        c.seen = true;
        const rest = this.fixedRest?.get(name) ?? c.rest;
        target = rest < 0.999 ? Math.max(0, Math.min(1, (raw - rest) / (1 - rest) * s.strength)) : 0;
      }
      if (s.smoothing <= 0) { c.x = target; c.dx = 0; }
      else {
        const raw = (target - c.x) / dt;
        c.dx += alpha(derivCutoff) * (raw - c.dx);
        c.x += alpha(minCutoff + beta * Math.abs(c.dx)) * (target - c.x);
      }
      this.values.set(s.mirror ? otherSideOf(name) : name, c.x);
    }
  }

  /** The face as it is now is the face at rest, until Auto. */
  restNow(): void {
    if (!this.lastRaw) return;
    this.fixedRest = new Map(this.lastRaw.names.map((n, i) => [n, this.lastRaw!.scores[i]]));
  }

  restAuto(): void { this.fixedRest = null; }
  get restFixed(): boolean { return !!this.fixedRest; }
}

/** The scores of a recording, as a face reading of its clip (video seconds from its first frame). */
export class LiveLog {
  private names: string[] | null = null;
  private readonly times: number[] = [];
  private readonly rows: (Float32Array | null)[] = [];

  push(reading: LiveReading, time: number): void {
    if (reading) this.names ??= reading.names;
    this.times.push(time);
    if (!reading || !this.names) { this.rows.push(null); return; }
    const row = new Float32Array(this.names.length).fill(NaN);
    const at = new Map(this.names.map((n, i) => [n, i]));
    reading.names.forEach((n, i) => { const k = at.get(n); if (k !== undefined) row[k] = reading.scores[i]; });
    this.rows.push(row);
  }

  reading(): FaceCaptureRaw {
    const cols = this.names?.length ?? 0;
    const values = new Float32Array(this.times.length * cols).fill(NaN);
    this.rows.forEach((row, f) => { if (row) values.set(row, f * cols); });
    const to = this.times.length ? this.times[this.times.length - 1] : 0;
    return { times: Float64Array.from(this.times), names: this.names ?? [], values, from: 0, to };
  }
}

/** The camera, the tracker reading it every frame, and a take recorded from it. */
export class LiveFace {
  readonly video: HTMLVideoElement;
  readonly processor = new LiveFaceProcessor();
  /** Whether the last frame read had a face. */
  found = false;
  private stream: MediaStream | null = null;
  private read: ((v: HTMLVideoElement) => LiveReading | undefined) | null = null;
  private raf = 0;
  private recording: { rec: CameraRecording; log: LiveLog; t0: number } | null = null;
  /** Called after every frame read (the panel's readouts). */
  onFrame: (() => void) | null = null;

  constructor() {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
  }

  get active(): boolean { return !!this.stream; }
  get isRecording(): boolean { return !!this.recording; }
  get recordingSince(): number | null { return this.recording?.t0 ?? null; }

  async start(): Promise<void> {
    if (this.stream) return;
    const { liveTracker } = await import('./faceTracker');
    const [stream, read] = await Promise.all([openCamera(), liveTracker()]);
    this.stream = stream;
    this.read = read;
    this.video.srcObject = stream;
    await this.video.play().catch(() => {});
    const tick = () => {
      this.raf = requestAnimationFrame(tick);
      const reading = this.read?.(this.video);
      if (reading === undefined) return;
      const now = performance.now() / 1000;
      this.found = !!reading;
      this.processor.push(reading, now);
      if (this.recording) this.recording.log.push(reading, now - this.recording.t0);
      this.onFrame?.();
    };
    this.raf = requestAnimationFrame(tick);
  }

  async stop(): Promise<void> {
    cancelAnimationFrame(this.raf);
    if (this.recording) { await this.recording.rec.cancel().catch(() => {}); this.recording = null; }
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.read = null;
    this.video.srcObject = null;
    this.processor.values.clear();
    this.found = false;
  }

  /** Start recording a take (the camera must be on). */
  async record(): Promise<void> {
    if (!this.stream || this.recording) return;
    const rec = await recordCamera(this.stream);
    this.recording = { rec, log: new LiveLog(), t0: performance.now() / 1000 };
  }

  /** Stop the take: its clip and the scores read while it was filmed. */
  async stopRecording(): Promise<{ file: File; reading: FaceCaptureRaw } | null> {
    const r = this.recording;
    if (!r) return null;
    this.recording = null;
    const file = await r.rec.stop();
    return { file, reading: r.log.reading() };
  }

  /** Throw the take away. */
  async discardRecording(): Promise<void> {
    const r = this.recording;
    this.recording = null;
    if (r) await r.rec.cancel().catch(() => {});
  }
}
