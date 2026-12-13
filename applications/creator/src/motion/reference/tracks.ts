// Reference ▸ Tracking's data: points followed through the clip, kept with the clip (tracks.json, beside the
// video in the library: a clip's tracks belong to it, whichever motion uses it), and what they are used for.
//
//   seeds      where the animator put the point, on some frames (a first click, then corrections)
//   points     where the tracker followed it on every frame (unit square, NaN where it was lost)
//   contacts   a foot's still stretches: planted on the ground
//   turns      where a hand or the head reverses: an extreme worth a key
//
// Each track follows a joint of the figure (its `part`): placed and corrected by hand in Map mode or the Video
// tab, followed between by the tracker, and used to fit the figure (fitPose.ts) and plant its feet.
//
// Plant feet: in a key inside a foot's contact, the foot's IK goal goes where the tracked ankle's ray through
// the reference camera comes down to the height the foot's joint stands at.

import { frameIndexAt, videoTimeOf, type MotionReference } from './referenceDoc';
import { cameraBasis, pixelRay, type ReferenceCamera, type Vec3 } from './referenceCamera';
import { contacts, turns } from './cv/trajectory';
import type { TrackSeed } from './cv/trackJob';
import { newId, type Limb, type MotionDoc, type MotionPose } from '../motionDoc';

export const TRACKS_FILE = 'tracks.json';

/**
 * What a track follows: a joint of the figure, by its humanoid slot ('hips', 'head', 'foreArm.L', 'hand.R'...)
 * so a clip's links hold for every character posed against it, or `bone:<name>` for a joint no slot names.
 * Undefined: a point followed for its own sake, linked to nothing.
 */
export type TrackPart = string;

export interface TrackDoc { id: string; part?: TrackPart; seeds: TrackSeed[]; }

export interface TracksState {
  tracks: TrackDoc[];
  /**
   * The tracker's last result: per track, x, y per frame (unit square; NaN lost), and the frames' times. `made`
   * holds, per track, the key of the seeds its points were followed from (`seedsKey`): a track whose seeds
   * changed since is stale until it is tracked again.
   */
  result: { times: number[]; points: Record<string, number[]>; error: Record<string, number[]>; made?: Record<string, string> } | null;
}

export const EMPTY_TRACKS: TracksState = { tracks: [], result: null };

/** The roles tracks had before they were linked to joints, as parts. */
const LEGACY_ROLES: Record<string, TrackPart> = { footL: 'foot.L', footR: 'foot.R', handL: 'hand.L', handR: 'hand.R', head: 'head' };

/** A short key of a track's seeds: equal keys, the same seeds (to a hundred-thousandth of the frame). */
export function seedsKey(seeds: readonly TrackSeed[]): string {
  const text = [...seeds].sort((a, b) => a.frame - b.frame).map(s => `${s.frame}:${Math.round(s.x * 1e5)}:${Math.round(s.y * 1e5)}`).join(',');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${seeds.length}-${h.toString(16)}`;
}

/** Whether a track's points (if any) were followed from other seeds than it has now, or it has none yet. */
export function isStale(state: TracksState, t: TrackDoc): boolean {
  const res = state.result;
  if (!res || !res.points[t.id]) return true;
  const made = res.made?.[t.id];
  return made !== undefined && made !== seedsKey(t.seeds);
}

/**
 * Where a track's point is (unit square) on the clip's frame number `frame` -- an index into the clip's frame
 * timestamps, what seeds are numbered by -- shown at video time `v`: its seed there, else where the tracker
 * followed it (the tracker numbers the frames it decoded its own way, so its result is read by time). Null
 * when it was lost there, or the track changed since it was followed.
 */
export function trackPointAt(state: TracksState, t: TrackDoc, frame: number, v: number): [number, number] | null {
  const seed = t.seeds.find(s => s.frame === frame);
  if (seed) return [seed.x, seed.y];
  if (isStale(state, t)) return null;
  const res = state.result!;
  const i = frameIndexAt(res.times, v);
  const pts = res.points[t.id];
  if (i < 0 || i * 2 + 1 >= pts.length || Math.abs(res.times[i] - v) > 0.5) return null;
  const x = pts[i * 2], y = pts[i * 2 + 1];
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

/**
 * A new result merged into the last: the tracks it holds replace theirs, the rest are kept -- when both were
 * read off the same frames. Frames that differ (another decode) keep only the new tracks.
 */
export function mergeTrackResult(prev: TracksState['result'], next: NonNullable<TracksState['result']>, live?: ReadonlySet<string>): NonNullable<TracksState['result']> {
  const same = !!prev && prev.times.length === next.times.length && prev.times.every((t, i) => Math.abs(t - next.times[i]) < 1e-6);
  const merged = same ? {
    times: prev!.times,
    points: { ...prev!.points, ...next.points },
    error: { ...prev!.error, ...next.error },
    made: { ...(prev!.made ?? {}), ...(next.made ?? {}) },
  } : next;
  if (!live) return merged;
  // Tracks removed meanwhile leave nothing behind.
  const keep = <T,>(r: Record<string, T> | undefined) => Object.fromEntries(Object.entries(r ?? {}).filter(([id]) => live.has(id)));
  return { times: merged.times, points: keep(merged.points), error: keep(merged.error), made: keep(merged.made) };
}

// --- Parts: the joint a track follows ---

/** The bone a part names on a rig, or undefined (a slot the rig lacks, a bone it does not have). */
export function boneOfPart(rig: { bones: { name: string }[]; byName: Map<string, number>; bySlot: Map<string, number> }, part: TrackPart | undefined): number | undefined {
  if (!part) return undefined;
  return part.startsWith('bone:') ? rig.byName.get(part.slice(5)) : rig.bySlot.get(part);
}

/** The part a bone is linked as: its slot, else its own name. */
export function partOfBone(rig: { bones: { name: string; slot?: string | null }[] }, bone: number): TrackPart {
  const b = rig.bones[bone];
  return b.slot ?? `bone:${b.name}`;
}

const SIDE_NAMES: Record<string, string> = { L: 'Left', R: 'Right' };
const SLOT_NAMES: Record<string, string> = {
  hips: 'Hips', spine: 'Spine', chest: 'Chest', neck: 'Neck', head: 'Head', shoulder: 'Collarbone', upperArm: 'Shoulder', foreArm: 'Elbow',
  hand: 'Hand', upLeg: 'Hip joint', leg: 'Knee', foot: 'Foot', toe: 'Toes',
};

/** A part's name on screen ("Left elbow") when no rig is at hand to ask its handle's. */
export function partLabel(part: TrackPart | undefined): string {
  if (!part) return 'Not linked';
  if (part.startsWith('bone:')) return part.slice(5).replace(/^.*[:|]/, '');
  const sided = part.match(/^(.*)\.([LR])$/);
  const name = SLOT_NAMES[sided ? sided[1] : part] ?? (sided ? sided[1] : part);
  return sided ? `${SIDE_NAMES[sided[2]]} ${name.toLowerCase()}` : name;
}

/** Colours by limb, lighter at the root and deeper toward the tip: left arm blue, right arm orange, left leg green, right leg pink, the trunk gold, the head white. */
const PART_COLORS: Record<string, string> = {
  'shoulder.L': '#b5e0ff', 'upperArm.L': '#8fd0ff', 'foreArm.L': '#4fb3ff', 'hand.L': '#2b8cff',
  'shoulder.R': '#ffd6bf', 'upperArm.R': '#ffb38a', 'foreArm.R': '#ff8a4f', 'hand.R': '#ff6a1f',
  'upLeg.L': '#b6eca9', 'leg.L': '#7ddb72', 'foot.L': '#3fc74a', 'toe.L': '#1fa52f',
  'upLeg.R': '#ffbfe0', 'leg.R': '#ff8cc4', 'foot.R': '#ff52a3', 'toe.R': '#e0207f',
  hips: '#ffe680', spine: '#ffd84a', chest: '#ffcb2e', neck: '#ffc21a', head: '#f2f2f2',
};
const OTHER_COLOR = '#b39ddb';

/** A part's colour: the same on the figure's handle, the video's dot and the line between them. */
export function partColor(part: TrackPart | undefined): string {
  if (!part) return OTHER_COLOR;
  const direct = PART_COLORS[part];
  if (direct) return direct;
  // A finger or another small joint: its side's family.
  if (part.startsWith('bone:')) return OTHER_COLOR;
  if (/\.L$/.test(part)) return '#6fc3ff';
  if (/\.R$/.test(part)) return '#ff9a66';
  return OTHER_COLOR;
}

/** A foot's part (its contacts are planted), and the IK goal it plants. */
export function footLimbOf(part: TrackPart | undefined): Limb | null {
  return part === 'foot.L' ? 'footL' : part === 'foot.R' ? 'footR' : null;
}
/** Feet and toes: where a track's still stretches are contacts. */
export const isFootPart = (part: TrackPart | undefined) => !!part && /^(foot|toe)\.[LR]$/.test(part);
/** Hands and the head: where a track's reversals are turns worth a key. */
export const isTurnPart = (part: TrackPart | undefined) => !!part && /^(hand\.[LR]|head)$/.test(part);

/** A stored tracks file made safe. */
export function normaliseTracks(raw: unknown): TracksState {
  if (!raw || typeof raw !== 'object') return EMPTY_TRACKS;
  const r = raw as Partial<TracksState>;
  const tracks = (Array.isArray(r.tracks) ? r.tracks : []).flatMap(t => {
    if (!t || typeof t.id !== 'string') return [];
    const seeds = (Array.isArray(t.seeds) ? t.seeds : []).filter(s => s && [s.frame, s.x, s.y].every(Number.isFinite));
    const raw = t as { part?: unknown; role?: unknown };
    const part = typeof raw.part === 'string' && raw.part ? raw.part : typeof raw.role === 'string' ? LEGACY_ROLES[raw.role] : undefined;
    return [{ id: t.id, ...(part ? { part } : {}), seeds }];
  });
  const res = r.result;
  const result = res && Array.isArray(res.times) && res.points && typeof res.points === 'object' ? {
    times: res.times.map(Number),
    points: Object.fromEntries(Object.entries(res.points).map(([k, v]) => [k, (v as unknown[]).map(x => (typeof x === 'number' ? x : NaN))])),
    error: Object.fromEntries(Object.entries(res.error ?? {}).map(([k, v]) => [k, (v as unknown[]).map(x => (typeof x === 'number' ? x : NaN))])),
    // A result kept from before staleness was recorded counts as made from the seeds the tracks have now.
    made: Object.fromEntries(tracks.filter(t => res.points[t.id]).map(t => [t.id, typeof res.made?.[t.id] === 'string' ? res.made[t.id] : seedsKey(t.seeds)])),
  } : null;
  return { tracks, result };
}

/** As a file (NaN written as null, read back as NaN). */
export function tracksBlob(t: TracksState): Blob {
  // The points to a hundred-thousandth of the frame (a fiftieth of a pixel at 1920), and not the tracker's
  // per-frame error, which nothing reads back: a dozen links over a long clip stay a small file.
  const r = t.result, live = new Set(t.tracks.map(x => x.id));
  const result = r ? {
    times: r.times, error: {}, made: r.made ?? {},
    points: Object.fromEntries(Object.entries(r.points).filter(([id]) => live.has(id))
      .map(([id, pts]) => [id, pts.map(v => (Number.isFinite(v) ? Math.round(v * 1e5) / 1e5 : null))])),
  } : null;
  return new Blob([JSON.stringify({ tracks: t.tracks, result })], { type: 'application/json' });
}

/** A new track at a frame. */
export const newTrack = (part: TrackPart | undefined, frame: number, x: number, y: number): TrackDoc => ({ id: newId(), ...(part ? { part } : {}), seeds: [{ frame, x, y }] });

/** A seed set (added, or moved when the track already has one on that frame). */
export function withSeed(t: TrackDoc, frame: number, x: number, y: number): TrackDoc {
  return { ...t, seeds: [...t.seeds.filter(s => s.frame !== frame), { frame, x, y }].sort((a, b) => a.frame - b.frame) };
}

/** Thresholds for a clip at `fps`: a foot still within ~0.35% of the frame per frame for a tenth of a second. */
export const contactParams = (fps: number) => ({ maxSpeed: 0.0035 * (30 / Math.max(1, fps)), minFrames: Math.max(2, Math.round(fps * 0.1)) });

/** A foot track's contacts, as frame spans. */
export function footContacts(points: ArrayLike<number>, fps: number): [number, number][] {
  const { maxSpeed, minFrames } = contactParams(fps);
  return contacts(points, maxSpeed, minFrames);
}

/** A hand's or the head's turns: frames where it reverses. */
export const trackTurns = (points: ArrayLike<number>, fps: number) => turns(points, 0.0015 * (30 / Math.max(1, fps)));

/**
 * Plant the feet: each key whose frame is inside a foot track's contact gets that foot's IK goal where the
 * tracked ankle's ray through the reference camera is `footHeight` up (world: the foot joint's standing
 * height), in model space (`toModel`).
 * A pose used by other keys too is copied for this key. Returns the new document and how many goals were set.
 */
export function plantFeet(doc: MotionDoc, ref: MotionReference, camera: ReferenceCamera, video: { width: number; height: number; fps: number },
                          state: TracksState, footHeight: number, toModel: (world: Vec3) => Vec3): { doc: MotionDoc; planted: number; inContact: number } {
  const res = state.result;
  if (!res) return { doc, planted: 0, inContact: 0 };
  const basis = cameraBasis(camera);
  let poses = [...doc.poses];
  const keys = doc.keys.map(k => ({ ...k }));
  let planted = 0, inContact = 0;
  for (const t of state.tracks) {
    const limb = footLimbOf(t.part);
    const pts = res.points[t.id];
    if (!limb || !pts || isStale(state, t)) continue;
    const spans = footContacts(pts, video.fps);
    for (const k of keys) {
      const i = frameIndexAt(res.times, videoTimeOf(ref, k.time));
      if (i < 0 || !spans.some(([a, b]) => i >= a && i <= b)) continue;
      inContact++;
      const x = pts[i * 2], y = pts[i * 2 + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const d = pixelRay(basis, camera.vfov, video.width, video.height, [x * video.width, y * video.height]);
      const o = basis.position;
      if (Math.abs(d[1]) < 1e-9) continue;
      const s = (footHeight - o[1]) / d[1];
      if (!(s > 0)) continue;
      const world: Vec3 = [o[0] + d[0] * s, footHeight, o[2] + d[2] * s];
      // The key's own pose: copied when another key shares it, or it follows a library pose.
      let pose = poses.find(p => p.id === k.poseId);
      if (!pose) continue;
      if (pose.assetId || keys.some(o2 => o2 !== k && o2.poseId === pose!.id)) {
        const copy: MotionPose = { ...structuredClone(pose), id: newId(), name: `${pose.name} (planted)` };
        delete (copy as { assetId?: string }).assetId;
        poses = [...poses, copy];
        k.poseId = copy.id;
        pose = copy;
      }
      const goal = pose.ik?.[limb];
      const next: MotionPose = { ...pose, ik: { ...pose.ik, [limb]: { ...(goal ?? {}), pos: toModel(world) } } };
      poses = poses.map(p => (p.id === pose!.id ? next : p));
      planted++;
    }
  }
  return { doc: { ...doc, poses, keys }, planted, inContact };
}
