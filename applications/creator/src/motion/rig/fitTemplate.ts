// The humanoid template fitted into a model from the markers the user clicked (chin, groin, each wrist, elbow
// and knee), the way Mixamo's auto-rigger asks for them.
//
//   trunk    the template's hips, spine, neck and head heights scaled between the groin and the chin, on the
//            line between them, then each moved to the middle of the body front to back
//   legs     the hip joint from the template's spread, the knee where it was clicked, the ankle at the
//            template's share of the knee's height, the toes out to where the foot ends
//   arms     the elbow and wrist where they were clicked, the shoulder an upper arm's length from the elbow,
//            toward the base of the neck (so a T-pose and an A-pose both land), the collarbone a third of the
//            way out from the middle
//   fingers  the template's hand scaled to the length of the model's, along the forearm, the palm down
//
// Every joint ends up inside the mesh, in the middle of its limb (meshQuery.ts `centreAlong`). It is a first
// guess: every joint can be dragged after.

import { LANDMARKS, MIXAMO_PREFIX, humanoidTemplate } from './humanoidTemplate';
import { centreAlong, reachAlong, type MeshQuery } from './meshQuery';
import type { FingerCount, MarkerId, RigBone, Vec3 } from './rigDoc';

const UP: Vec3 = [0, 1, 0], FWD: Vec3 = [0, 0, 1];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const sub = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: ArrayLike<number>, b: ArrayLike<number>, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: ArrayLike<number>) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: ArrayLike<number>): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** `a` with its part along each unit vector in `along` taken out, normalised. */
const perp = (a: Vec3, ...along: Vec3[]): Vec3 => { let v = a; for (const u of along) v = add(v, u, -dot(v, u)); return norm(v); };

export const templateBoneId = (name: string) => `h:${name}`;

/** Whether every marker the fit needs is placed. */
export function markersComplete(markers: Partial<Record<MarkerId, Vec3>>): markers is Record<MarkerId, Vec3> {
  return (['chin', 'groin', 'wrist.L', 'elbow.L', 'knee.L', 'wrist.R', 'elbow.R', 'knee.R'] as MarkerId[]).every(m => !!markers[m]);
}

/** The template's joints fitted to the markers, as rig bones (Mixamo names, ids `h:<name>`). */
export function fitHumanoid(markers: Record<MarkerId, Vec3>, fingers: FingerCount, q: MeshQuery, floorY: number): RigBone[] {
  const T = new Map(humanoidTemplate(5).map(j => [j.name, j.at]));
  const at = (n: string) => T.get(n)!;
  const { chin, groin } = markers;
  const cT = LANDMARKS.chin, gT = LANDMARKS.groin;
  /** Metres per template unit, up the trunk. */
  const s = Math.max(1e-6, (chin[1] - groin[1]) / (cT[1] - gT[1]));
  const yOf = (ty: number) => groin[1] + (ty - gT[1]) * s;
  const midline = (ty: number): Vec3 => {
    const t = clamp01((ty - gT[1]) / (cT[1] - gT[1]));
    return [lerp(groin[0], chin[0], t), yOf(ty), lerp(groin[2], chin[2], t)];
  };
  const H = q.height;
  const pos = new Map<string, Vec3>();
  const centreZ = (p: Vec3, reach: number) => centreAlong(q, p, FWD, reach);

  // --- The trunk ---
  for (const n of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head']) pos.set(n, centreZ(midline(at(n)[1]), 0.25 * H));
  const head = pos.get('Head')!;
  const top = reachAlong(q, head, UP, 0.06 * H, 0.4 * H);
  pos.set('HeadTop_End', top > 0 ? [head[0], head[1] + top, head[2]] : midline(at('HeadTop_End')[1]));
  const midX = (ty: number) => midline(ty)[0];

  for (const side of ['Left', 'Right'] as const) {
    const k = side === 'Left' ? 'L' : 'R';
    const T_ = (n: string) => at(`${side}${n}`);
    // --- The leg ---
    const knee = markers[`knee.${k}`];
    const hipsX = midX(at('Hips')[1]);
    const upLegY = yOf(T_('UpLeg')[1]);
    const spread = T_('UpLeg')[0] / T_('Leg')[0];
    pos.set(`${side}UpLeg`, centreZ([hipsX + (knee[0] - hipsX) * spread, upLegY, lerp(groin[2], knee[2], 0.5)], 0.15 * H));
    pos.set(`${side}Leg`, knee);
    const ankleY = floorY + (knee[1] - floorY) * (T_('Foot')[1] / T_('Leg')[1]);
    const foot = centreZ([knee[0] + (T_('Foot')[0] - T_('Leg')[0]) * s, ankleY, knee[2]], 0.12 * H);
    pos.set(`${side}Foot`, foot);
    const low: Vec3 = [foot[0], floorY + (ankleY - floorY) * 0.35, foot[2]];
    const reach = reachAlong(q, low, FWD, 0.06 * H, 0.3 * H);
    const toeEndZ = reach > 0 ? low[2] + reach : foot[2] + (T_('Toe_End')[2] - T_('Foot')[2]) * s;
    const ballT = (T_('ToeBase')[2] - T_('Foot')[2]) / (T_('Toe_End')[2] - T_('Foot')[2]);
    const ball = centreAlong(q, [foot[0], low[1], lerp(foot[2], toeEndZ, ballT)], UP, 0.05 * H);
    pos.set(`${side}ToeBase`, ball);
    pos.set(`${side}Toe_End`, [ball[0], ball[1], toeEndZ - 0.01 * H]);

    // --- The arm ---
    const wrist = markers[`wrist.${k}`], elbow = markers[`elbow.${k}`];
    const forearm = Math.max(1e-4, len(sub(wrist, elbow)));
    const upper = forearm * len(sub(T_('ForeArm'), T_('Arm'))) / len(sub(T_('Hand'), T_('ForeArm')));
    const aim: Vec3 = [midX(T_('Arm')[1]), yOf(T_('Arm')[1]), elbow[2]];
    let arm = add(elbow, norm(sub(aim, elbow)), upper);
    // Never past the trunk's middle (a short torso, a long reach).
    const sideSign = Math.sign(elbow[0] - aim[0]) || (side === 'Left' ? 1 : -1);
    if ((arm[0] - aim[0]) * sideSign < 0.03 * H) arm = [aim[0] + sideSign * 0.03 * H, arm[1], arm[2]];
    arm = centreZ(arm, 0.12 * H);
    pos.set(`${side}Arm`, arm);
    const shoulderShare = T_('Shoulder')[0] / T_('Arm')[0];
    pos.set(`${side}Shoulder`, centreZ([aim[0] + (arm[0] - aim[0]) * shoulderShare, Math.max(yOf(T_('Shoulder')[1]), arm[1]), arm[2]], 0.15 * H));
    pos.set(`${side}ForeArm`, elbow);
    pos.set(`${side}Hand`, wrist);

    // --- The hand ---
    const h = norm(sub(wrist, elbow));
    const up = perp(UP, h), fwd = perp(FWD, h, up);
    const hT = norm(sub(T_('Hand'), T_('ForeArm')));
    const upT = perp(UP, hT), fwdT = perp(FWD, hT, upT);
    const handLenT = dot(sub(T_('HandMiddle4'), T_('Hand')), hT);
    const handLen = reachAlong(q, wrist, h, 0.45 * forearm, 0.7 * forearm);
    const kHand = (handLen > 0.2 * forearm ? handLen : handLenT * s) / handLenT;
    const place = (name: string) => {
      const off = sub(at(name), T_('Hand'));
      const p = add(add(add(wrist, h, dot(off, hT) * kHand), up, dot(off, upT) * kHand), fwd, dot(off, fwdT) * kHand);
      return centreAlong(q, p, up, 0.04 * H);
    };
    for (const j of humanoidTemplate(fingers)) {
      if (!j.name.startsWith(`${side}Hand`) || j.name === `${side}Hand`) continue;
      pos.set(j.name, place(j.name.endsWith('_End') ? `${side}HandMiddle4` : j.name));
    }
  }

  return humanoidTemplate(fingers).map(j => ({
    id: templateBoneId(j.name), name: MIXAMO_PREFIX + j.name,
    parent: j.parent ? templateBoneId(j.parent) : null,
    head: (pos.get(j.name) ?? [0, 0, 0]).map(v => Math.round(v * 1e5) / 1e5) as Vec3,
  }));
}

/** A marker placed on one side, mirrored across the model's middle (x = `centreX`) onto the other. */
export function mirrorMarker(id: MarkerId, p: Vec3, centreX = 0): { id: MarkerId; at: Vec3 } | null {
  const other = id.endsWith('.L') ? id.replace('.L', '.R') : id.endsWith('.R') ? id.replace('.R', '.L') : null;
  return other ? { id: other as MarkerId, at: [2 * centreX - p[0], p[1], p[2]] } : null;
}
