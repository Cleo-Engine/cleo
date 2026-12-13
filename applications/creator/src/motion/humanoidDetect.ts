// Finding the humanoid in a skeleton by its SHAPE, for the bones its names do not give away.
//
// Bone names cover Mixamo, Unreal, Rigify, Biped, VRM, Character Creator and Daz (cleo/animation/boneNames),
// but a rig from anywhere else -- `Bone.001`, `joint7`, a language the dictionary does not speak -- names
// nothing, and without its hips, legs and arms the Motion Creator could not plant a foot or bend a knee.
// So the skeleton is read the way a person reads it:
//
//   the FEET are the lowest tips on either side; the HEAD the highest tip; the HIPS the joint all three hang
//   from. A LEG is the path from where the two legs part down to its foot; the ANKLE is where that path turns
//   from running down to running forward; the KNEE the joint halfway along. The ARMS are the two branches of
//   the spine that reach out sideways furthest; the WRIST is where an arm splits into fingers; the ELBOW the
//   joint halfway between the shoulder and the wrist. LEFT is +X (a model faces +Z), unless a sided name says
//   otherwise.
//
// Only slots the names left empty are filled: a rig its names describe gets exactly the slots it had. One
// correction is made to a named slot: a "hips" (an Unreal `root`, a `COG`) that sits ABOVE the joint the legs
// and spine actually part from gives the slot to that joint -- dragging the hips must move the pelvis, not
// the point on the floor the whole rig hangs from.
//
// Pure: positions in, slots out (model space, Y up, as every importer gives it).

import { vec3 } from 'gl-matrix';

export interface DetectBone {
  parent: number;
  joint: boolean;
  /** The slot the bone's name gives it, or null. */
  slot: string | null;
}

/** The slots a rig needs for limb posing: without one of these, a hand or a foot cannot be planted. */
export const LIMB_SLOTS = [
  'hips', 'upLeg.L', 'leg.L', 'foot.L', 'upLeg.R', 'leg.R', 'foot.R', 'upperArm.L', 'foreArm.L', 'hand.L', 'upperArm.R', 'foreArm.R', 'hand.R',
] as const;

/**
 * Slot per bone index: the named slots, with every one the names missed filled in from the skeleton's
 * shape where it can be found. `named[i]` is bone i's slot by name (null: none).
 */
export function detectHumanoid(bones: readonly DetectBone[], pos: readonly vec3[]): (string | null)[] {
  const slots = bones.map(b => b.slot);
  const shape = shapeSlots(bones, pos);
  if (!shape) return slots;
  const taken = new Map<string, number>();
  slots.forEach((s, i) => { if (s && !taken.has(s)) taken.set(s, i); });

  // The named hips above the real ones (an Unreal `root`): the slot moves down to the joint that branches.
  const namedHips = taken.get('hips');
  const shapeHips = shape.get('hips');
  // Only a named hips that sits near the floor (a root, not a pelvis) gives way: a real pelvis is never moved.
  const floor = Math.min(...bones.map((b, i) => (b.joint ? pos[i][1] : Infinity)));
  const top = Math.max(...bones.map((b, i) => (b.joint ? pos[i][1] : -Infinity)));
  const low = (i: number) => pos[i][1] < floor + (top - floor) * 0.3;
  if (namedHips !== undefined && shapeHips !== undefined && namedHips !== shapeHips && isAbove(bones, namedHips, shapeHips) && low(namedHips)) {
    slots[namedHips] = null;
    slots[shapeHips] = 'hips';
    taken.set('hips', shapeHips);
  }
  for (const [slot, i] of shape) {
    if (taken.has(slot) || slots[i]) continue;
    slots[i] = slot;
    taken.set(slot, i);
  }
  return slots;
}

/** Whether every limb slot is filled: the rig poses as a humanoid (IK, mirroring, the default parts). */
export function missingLimbSlots(bySlot: ReadonlyMap<string, number>): string[] {
  return LIMB_SLOTS.filter(s => !bySlot.has(s));
}

/** The humanoid slots the skeleton's shape gives, by slot, or null when it is not a biped. */
export function shapeSlots(bones: readonly DetectBone[], pos: readonly vec3[]): Map<string, number> | null {
  const n = bones.length;
  // The joint tree: each joint's nearest joint ancestor (non-joint links -- an Armature -- skipped).
  const jparent = bones.map((_, i) => {
    let p = bones[i].parent;
    while (p >= 0 && !bones[p].joint) p = bones[p].parent;
    return p;
  });
  const kids: number[][] = bones.map(() => []);
  for (let i = 0; i < n; i++) if (bones[i].joint && jparent[i] >= 0) kids[jparent[i]].push(i);
  const joints = bones.map((b, i) => (b.joint ? i : -1)).filter(i => i >= 0);
  if (joints.length < 9) return null;
  const leaves = joints.filter(i => !kids[i].length);

  const lo = Math.min(...joints.map(i => pos[i][1])), hi = Math.max(...joints.map(i => pos[i][1]));
  const height = hi - lo;
  if (height < 1e-6) return null;

  const pathUp = (i: number): number[] => { const out: number[] = []; for (let p = i; p >= 0; p = jparent[p]) out.push(p); return out; };
  const lca = (...is: number[]): number => {
    const sets = is.map(i => new Set(pathUp(i)));
    for (const p of pathUp(is[0])) if (sets.every(s => s.has(p))) return p;
    return -1;
  };
  /** The joints from `from` (exclusive) down to `to` (inclusive). */
  const pathDown = (from: number, to: number): number[] => {
    const up = pathUp(to);
    const k = up.indexOf(from);
    return k < 0 ? [] : up.slice(0, k).reverse();
  };

  // Lateral axis: X, unless the lowest tips sit apart along Z (a model lying sideways in its file).
  const lowLeaves = [...leaves].sort((a, b) => pos[a][1] - pos[b][1]);
  const footA = lowLeaves[0];
  if (footA === undefined || pos[footA][1] > lo + height * 0.25) return null;
  // The other foot: the lowest tip on the other branch, a hip-width away.
  const footB = lowLeaves.find(l => l !== footA && pos[l][1] < lo + height * 0.25 && lca(footA, l) >= 0 && !isAboveJ(jparent, footA, l) && !isAboveJ(jparent, l, footA)
    && Math.hypot(pos[l][0] - pos[footA][0], pos[l][2] - pos[footA][2]) > height * 0.05);
  if (footB === undefined) return null;
  const lateral = Math.abs(pos[footA][0] - pos[footB][0]) >= Math.abs(pos[footA][2] - pos[footB][2]) ? 0 : 2;

  // The head: the highest tip that hangs from neither leg.
  const legsFork = lca(footA, footB);
  if (legsFork < 0) return null;
  const legA = pathDown(legsFork, footA)[0], legB = pathDown(legsFork, footB)[0];
  const inLeg = (l: number) => l === legA || l === legB || isAboveJ(jparent, legA, l) || isAboveJ(jparent, legB, l);
  const headTip = [...leaves].sort((a, b) => pos[b][1] - pos[a][1]).find(l => !inLeg(l));
  if (headTip === undefined) return null;
  const hips = lca(footA, footB, headTip);
  if (hips < 0 || pos[headTip][1] < pos[hips][1] + height * 0.15) return null;

  const out = new Map<string, number>();
  out.set('hips', hips);

  // Which side is left: +X (or +Z) unless the rig's own sided names say the other way.
  const side = (i: number): 'L' | 'R' => {
    let leftSign = 1;
    for (let j = 0; j < n; j++) {
      const s = bones[j].slot;
      if (!s || !/\.[LR]$/.test(s) || Math.abs(pos[j][lateral] - pos[hips][lateral]) < height * 0.02) continue;
      const along = Math.sign(pos[j][lateral] - pos[hips][lateral]);
      leftSign = s.endsWith('.L') ? along : -along;
      break;
    }
    return Math.sign(pos[i][lateral] - pos[hips][lateral]) === leftSign ? 'L' : 'R';
  };

  // --- Legs ---
  for (const foot of [footA, footB]) {
    const path = pathDown(legsFork, foot);
    const leg = limbOf(path, pos, 'leg');
    if (!leg) continue;
    const s = side(foot);
    out.set(`upLeg.${s}`, leg.root).set(`leg.${s}`, leg.mid).set(`foot.${s}`, leg.tip);
    if (leg.after !== undefined) out.set(`toe.${s}`, leg.after);
  }

  // --- Spine, arms, neck, head ---
  const spine = pathDown(hips, headTip);
  // The arms: off the spine, the two branches that reach out furthest to either side.
  let best: { L?: { at: number; tip: number; reach: number }; R?: { at: number; tip: number; reach: number } } = {};
  for (const at of spine) {
    for (const c of kids[at]) {
      if (spine.includes(c)) continue;
      const tip = farthestLateral(c, kids, pos, lateral, pos[hips][lateral]);
      const reach = Math.abs(pos[tip][lateral] - pos[hips][lateral]);
      if (reach < height * 0.12) continue;
      const s = side(tip);
      if (!best[s] || reach > best[s]!.reach) best = { ...best, [s]: { at, tip, reach } };
    }
  }
  let chestAt = -1;
  for (const s of ['L', 'R'] as const) {
    const arm = best[s];
    if (!arm) continue;
    chestAt = Math.max(chestAt, spine.indexOf(arm.at));
    const path = pathDown(arm.at, arm.tip);
    const wrist = path.findIndex(i => kids[i].filter(c => subtreeSize(c, kids) >= 2).length >= 2);
    const handPath = wrist >= 0 ? path.slice(0, wrist + 1) : endTrimmed(path, pos);
    const limb = limbOf(handPath, pos, 'arm');
    if (!limb) continue;
    out.set(`upperArm.${s}`, limb.root).set(`foreArm.${s}`, limb.mid).set(`hand.${s}`, limb.tip);
    if (limb.before !== undefined) out.set(`shoulder.${s}`, limb.before);
  }
  if (chestAt >= 0) {
    const chest = spine[chestAt];
    if (chestAt > 0) out.set('spine', spine[0]);
    out.set('chest', chest);
    // Above the chest: the neck and the head, and past them the skull's end nub (dropped).
    let above = spine.slice(chestAt + 1);
    if (above.length >= 3 && above[above.length - 1] === headTip) above = above.slice(0, -1);
    if (above.length >= 2) { out.set('neck', above[above.length - 2]); out.set('head', above[above.length - 1]); }
    else if (above.length === 1) out.set('head', above[0]);
  }
  return out;
}

/**
 * A limb in a path that runs from where it leaves the body to its end: the root (hip or shoulder socket),
 * the middle joint (knee or elbow) and the tip (ankle or wrist); `before` a clavicle ahead of the root,
 * `after` a toe past the ankle.
 */
function limbOf(path: number[], pos: readonly vec3[], kind: 'leg' | 'arm'): { root: number; mid: number; tip: number; before?: number; after?: number } | null {
  if (path.length < 3) return null;
  let tipAt = path.length - 1;
  if (kind === 'leg') {
    // The ankle: the first joint whose way on runs more across than down (the foot points forward).
    tipAt = -1;
    for (let k = 1; k < path.length - 1; k++) {
      const d = vec3.sub(vec3.create(), pos[path[k + 1]], pos[path[k]]);
      if (Math.abs(d[1]) < Math.hypot(d[0], d[2])) { tipAt = k; break; }
    }
    if (tipAt < 0) tipAt = path.length - 1;
  }
  if (tipAt < 2) return null;
  const tip = path[tipAt];
  // The root: the first joint or the one after (a clavicle or a pelvis bone ahead of the socket), whichever
  // splits the way to the tip into two most nearly equal halves at its middle joint -- the upper arm and the
  // forearm, the thigh and the shin, are about as long as each other.
  let pick: { rootAt: number; mid: number; score: number } | null = null;
  for (const rootAt of [0, 1]) {
    if (tipAt - rootAt < 2) continue;
    const seg = path.slice(rootAt, tipAt + 1);
    const cum = [0];
    for (let k = 1; k < seg.length; k++) cum.push(cum[k - 1] + vec3.distance(pos[seg[k]], pos[seg[k - 1]]));
    const total = cum[cum.length - 1];
    if (total < 1e-9) continue;
    let midK = 1;
    for (let k = 1; k < seg.length - 1; k++) if (Math.abs(cum[k] - total / 2) < Math.abs(cum[midK] - total / 2)) midK = k;
    const score = Math.abs(cum[midK] - (total - cum[midK])) / total;
    if (!pick || score < pick.score - 0.05) pick = { rootAt, mid: seg[midK], score };
  }
  if (!pick) return null;
  return {
    root: path[pick.rootAt], mid: pick.mid, tip,
    ...(pick.rootAt === 1 ? { before: path[0] } : {}),
    ...(kind === 'leg' && tipAt < path.length - 1 ? { after: path[tipAt + 1] } : {}),
  };
}

/** A path with a short end bone dropped (an `_End` nub past a mitten hand). */
function endTrimmed(path: number[], pos: readonly vec3[]): number[] {
  if (path.length < 4) return path;
  const last = vec3.distance(pos[path[path.length - 1]], pos[path[path.length - 2]]);
  const before = vec3.distance(pos[path[path.length - 2]], pos[path[path.length - 3]]);
  return last < before * 0.5 ? path.slice(0, -1) : path;
}

function farthestLateral(from: number, kids: number[][], pos: readonly vec3[], axis: number, centre: number): number {
  let best = from;
  const stack = [from];
  while (stack.length) {
    const i = stack.pop()!;
    if (Math.abs(pos[i][axis] - centre) > Math.abs(pos[best][axis] - centre)) best = i;
    stack.push(...kids[i]);
  }
  return best;
}

function subtreeSize(from: number, kids: number[][]): number {
  let count = 0;
  const stack = [from];
  while (stack.length) { const i = stack.pop()!; count++; stack.push(...kids[i]); }
  return count;
}

function isAbove(bones: readonly DetectBone[], a: number, b: number): boolean {
  for (let p = bones[b].parent; p >= 0; p = bones[p].parent) if (p === a) return true;
  return false;
}

function isAboveJ(jparent: readonly number[], a: number, b: number): boolean {
  for (let p = jparent[b]; p >= 0; p = jparent[p]) if (p === a) return true;
  return false;
}

/** What Show me the figure asks for, in order. */
export const FIGURE_PICKS = ['hips', 'head', 'handA', 'handB', 'footA', 'footB'] as const;
export type FigurePick = typeof FIGURE_PICKS[number];
export const FIGURE_PROMPTS: Record<FigurePick, string> = {
  hips: 'Click the hips (where the legs and the spine meet).',
  head: 'Click the head.',
  handA: 'Click a hand (the wrist).',
  handB: 'Click the other hand.',
  footA: 'Click a foot (the ankle).',
  footB: 'Click the other foot.',
};

/**
 * The humanoid's slots from the joints the user clicked (Show me the figure): the hips and the head as
 * clicked, each limb up from its hand or foot -- the joint above it (skipping links of no length) the elbow
 * or knee, the one above that the shoulder or hip -- and its side from where it sits across the body (left
 * at +X, as a model facing +Z has it). Slot -> bone name.
 */
export function slotsFromPicks(bones: readonly (DetectBone & { name: string })[], pos: readonly vec3[], picks: Record<FigurePick, number>): Record<string, string> {
  const span = Math.max(1e-6, ...pos.map(p => Math.abs(p[1])));
  const up = (i: number): number => {
    let p = bones[i].parent;
    while (p >= 0 && (!bones[p].joint || vec3.distance(pos[p], pos[i]) < span * 1e-3)) p = bones[p].parent;
    return p;
  };
  const out: Record<string, string> = {};
  out.hips = bones[picks.hips].name;
  out.head = bones[picks.head].name;
  const neck = up(picks.head);
  if (neck >= 0 && neck !== picks.hips) out.neck = bones[neck].name;
  const limb = (a: number, b: number, names: [string, string, string]) => {
    const lateral = Math.abs(pos[a][0] - pos[b][0]) >= Math.abs(pos[a][2] - pos[b][2]) ? 0 : 2;
    for (const [tip, side] of [[a, pos[a][lateral] >= pos[b][lateral] ? 'L' : 'R'], [b, pos[b][lateral] > pos[a][lateral] ? 'L' : 'R']] as [number, string][]) {
      const mid = up(tip), root = mid >= 0 ? up(mid) : -1;
      if (mid < 0 || root < 0) continue;
      out[`${names[2]}.${side}`] = bones[tip].name;
      out[`${names[1]}.${side}`] = bones[mid].name;
      out[`${names[0]}.${side}`] = bones[root].name;
    }
  };
  limb(picks.handA, picks.handB, ['upperArm', 'foreArm', 'hand']);
  limb(picks.footA, picks.footB, ['upLeg', 'leg', 'foot']);
  return out;
}
