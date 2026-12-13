// What a Character rigged here holds (`CharacterDoc.rig`): how its static model was stood up, the skeleton
// made for it, and how its weights were made. The weights themselves are a private file of the asset
// (RIG_WEIGHTS_FILE, rig/weightsFile.ts): too big for the document.
//
// The model is baked into the character's own space before anything else (rig/bake.ts): Y up, facing +Z,
// in metres, standing on the floor -- what the ragdoll, foot IK and the humanoid detection all assume -- so
// every position here (bone heads, markers) is in that space.

import { newId, type Vec3 } from '../motionDoc';

export type { Vec3 };

/** The private file holding the weights, beside the uploaded model. */
export const RIG_WEIGHTS_FILE = '__cleo_rig.weights';

/** Where the rig is: no skeleton yet, a skeleton (weights made on the fly), or bound (weights made and kept). */
export type RigState = 'pending' | 'skeleton' | 'bound';

/** A model lying down, stood up: a quarter turn about X or Z, or a half turn about X (upside down). */
export type Upright = 'none' | 'x+' | 'x-' | 'z+' | 'z-' | 'flip';
export const UPRIGHTS: Upright[] = ['none', 'x+', 'x-', 'z+', 'z-', 'flip'];

/** The model's units: found from its size, or said. */
export type RigUnits = 'auto' | 'm' | 'cm' | 'mm' | 'in';
export const UNIT_SCALE: Record<Exclude<RigUnits, 'auto'>, number> = { m: 1, cm: 0.01, mm: 0.001, in: 0.0254 };

export type RigTemplate = 'humanoid' | 'custom';
export type FingerCount = 0 | 3 | 5;
export type WeightQuality = 'draft' | 'normal' | 'fine';

/** The points a humanoid template is fitted to, clicked on the model (the right side mirrors the left). */
export type MarkerId = 'chin' | 'groin' | 'wrist.L' | 'elbow.L' | 'knee.L' | 'wrist.R' | 'elbow.R' | 'knee.R';
export const MARKERS: MarkerId[] = ['chin', 'groin', 'wrist.L', 'elbow.L', 'knee.L', 'wrist.R', 'elbow.R', 'knee.R'];

/** One joint of the skeleton: its head in model space, and the joint it hangs from. */
export interface RigBone {
  /** Stable across renames and moves: the weights file and the rigid bindings name bones by it. */
  id: string;
  /** The bone's name in the exported skeleton (Mixamo's, for the humanoid template). */
  name: string;
  parent: string | null;
  head: Vec3;
}

export interface CharacterRig {
  state: RigState;
  /** Quarter turns about Y (0..3), so the model faces +Z. */
  turn: number;
  upright: Upright;
  units: RigUnits;
  /** Stand it on the floor, centred over the origin. */
  floor: boolean;
  template: RigTemplate | null;
  fingers: FingerCount;
  markers: Partial<Record<MarkerId, Vec3>>;
  /** Markers placed on one side are mirrored onto the other. */
  mirror: boolean;
  bones: RigBone[];
  quality: WeightQuality;
  /** Parts bound wholly to one bone (part key -> bone id): eyes, a helmet. */
  rigid: Record<string, string>;
  /**
   * The weights kept in RIG_WEIGHTS_FILE: the bake they were made on (`bakeKey`, rig/bake.ts) and the bone of
   * each slot the file names. Absent until weights are made.
   */
  weights?: { bakeKey: string; bones: string[] };
  /** The skeleton changed after the weights were made: they still bind, but are worth making again. */
  stale?: boolean;
}

export const MAX_BONES = 100;

export function newRig(): CharacterRig {
  return { state: 'pending', turn: 0, upright: 'none', units: 'auto', floor: true, template: null, fingers: 5, markers: {},
           mirror: true, bones: [], quality: 'normal', rigid: {} };
}

export const newBoneId = () => `b${newId()}`;

const isVec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(n => typeof n === 'number' && Number.isFinite(n));
const oneOf = <T extends string>(v: unknown, all: readonly T[], fallback: T): T => (all.includes(v as T) ? v as T : fallback);

/** A rig as stored, made whole: unknown fields dropped, bad values defaulted, bones made a tree. */
export function normaliseRig(raw: unknown): CharacterRig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<CharacterRig>;
  const base = newRig();
  const bones = normaliseBones(Array.isArray(r.bones) ? r.bones : []);
  const ids = new Set(bones.map(b => b.id));
  const markers: Partial<Record<MarkerId, Vec3>> = {};
  for (const m of MARKERS) { const v = (r.markers as Record<string, unknown> | undefined)?.[m]; if (isVec3(v)) markers[m] = [...v] as Vec3; }
  const rigid: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.rigid && typeof r.rigid === 'object' ? r.rigid : {})) if (typeof v === 'string' && ids.has(v)) rigid[k] = v;
  const weights = r.weights && typeof r.weights.bakeKey === 'string' && Array.isArray(r.weights.bones)
    ? { bakeKey: r.weights.bakeKey, bones: r.weights.bones.filter((b): b is string => typeof b === 'string') } : undefined;
  let state = oneOf(r.state, ['pending', 'skeleton', 'bound'] as const, 'pending');
  if (!bones.length) state = 'pending';
  else if (state === 'pending') state = 'skeleton';
  if (state === 'bound' && !weights) state = 'skeleton';
  return {
    state,
    turn: Number.isInteger(r.turn) ? ((r.turn! % 4) + 4) % 4 : base.turn,
    upright: oneOf(r.upright, UPRIGHTS, base.upright),
    units: oneOf(r.units, ['auto', 'm', 'cm', 'mm', 'in'] as const, base.units),
    floor: typeof r.floor === 'boolean' ? r.floor : base.floor,
    template: r.template === 'humanoid' || r.template === 'custom' ? r.template : null,
    fingers: r.fingers === 0 || r.fingers === 3 || r.fingers === 5 ? r.fingers : base.fingers,
    markers,
    mirror: typeof r.mirror === 'boolean' ? r.mirror : base.mirror,
    bones,
    quality: oneOf(r.quality, ['draft', 'normal', 'fine'] as const, base.quality),
    rigid,
    ...(weights ? { weights } : {}),
    ...(r.stale && weights ? { stale: true } : {}),
  };
}

/**
 * Bones made a tree: each with an id and a name of its own, a parent that exists and is not below it, parents
 * listed before their children, and one root (other roots are hung from the first). At most MAX_BONES.
 */
export function normaliseBones(raw: unknown[]): RigBone[] {
  const seenIds = new Set<string>(), seenNames = new Set<string>();
  const list: RigBone[] = [];
  for (const b of raw) {
    const x = b as Partial<RigBone> | null;
    if (!x || typeof x !== 'object' || !isVec3(x.head)) continue;
    let id = typeof x.id === 'string' && x.id ? x.id : newBoneId();
    while (seenIds.has(id)) id = newBoneId();
    seenIds.add(id);
    const name = uniqueName(typeof x.name === 'string' && x.name.trim() ? x.name.trim() : 'Bone', seenNames);
    seenNames.add(name);
    list.push({ id, name, parent: typeof x.parent === 'string' ? x.parent : null, head: [...x.head] as Vec3 });
    if (list.length >= MAX_BONES) break;
  }
  const byId = new Map(list.map(b => [b.id, b]));
  for (const b of list) if (b.parent !== null && (!byId.has(b.parent) || b.parent === b.id)) b.parent = null;
  // Break cycles: walk up from each bone; a bone met twice loses its parent.
  for (const b of list) {
    const seen = new Set<string>([b.id]);
    let p = b.parent;
    while (p !== null) {
      if (seen.has(p)) { b.parent = null; break; }
      seen.add(p);
      p = byId.get(p)?.parent ?? null;
    }
  }
  const roots = list.filter(b => b.parent === null);
  for (const r of roots.slice(1)) r.parent = roots[0].id;
  return parentsFirst(list);
}

/** The bones ordered so that every parent comes before its children (a stable depth-first walk). */
export function parentsFirst(bones: RigBone[]): RigBone[] {
  const children = new Map<string | null, RigBone[]>();
  for (const b of bones) { const k = b.parent; if (!children.has(k)) children.set(k, []); children.get(k)!.push(b); }
  const out: RigBone[] = [];
  const walk = (parent: string | null) => { for (const c of children.get(parent) ?? []) { out.push(c); walk(c.id); } };
  walk(null);
  return out.length === bones.length ? out : bones;
}

/** `name`, or `name.001`, `name.002`... when it is taken. */
export function uniqueName(name: string, taken: { has(n: string): boolean }): string {
  if (!taken.has(name)) return name;
  const stem = name.replace(/\.\d{3}$/, '');
  for (let i = 1; ; i++) { const n = `${stem}.${String(i).padStart(3, '0')}`; if (!taken.has(n)) return n; }
}
