// Fitting the figure to the video: each joint linked to a point on the frame (Map mode, tracks.ts) is moved so
// the reference camera sees it on its point, the figure posed as a drag would pose it -- every bone keeping its
// length, elbows and knees bending only the way they bend.
//
//   PLACE    first the whole figure, rigid: where it stands, how far from the camera and which way it faces
//            about its upright, so its trunk's joints (or all of them, with fewer than two on the trunk) fall
//            on their points as nearly as they can -- solved by Levenberg–Marquardt on the pixel distances,
//            started at the depth the figure's spread asks for. How far away it stands comes from its size in
//            the picture, so a character built unlike the actor stands a little nearer or further.
//   JOINTS   then, parent first, each linked joint onto its ray: the point of the ray at the joint's own
//            distance from the joint it hangs from (a ray crosses that sphere twice, or passes it by: the
//            nearer crossing to where the joint was, or the ray's nearest point pushed onto the sphere). The
//            chest bends the spine; the head the neck; a shoulder the collarbone; an arm or a leg with both its
//            middle joint and its tip linked is solved at once, the elbow or knee on its ray and the hand or foot
//            on its own; a toe or any other joint turns the bone above it.
//   PINS     a pinned foot linked to the video moves its pin to where its ray reaches the pin's height; a
//            pinned hand to its sphere point. Pins not linked stay where they are.
//
// A frame's depth is what the camera cannot see: only the side-to-side and up-and-down of each joint come from
// the video, how far in front or behind it lies stays as the starting pose has it. Pure: the tests pose a
// figure, film it with a known camera and fit it back.

import { quat, vec3 } from 'gl-matrix';
import { solvedPoseLocals } from '../bakeMotion';
import { LIMBS, LIMB_CHAINS, quatToEuler, eulerToQuat, type IkGoal, type Limb, type MotionDoc, type MotionPose, type Vec3 as DocVec3 } from '../motionDoc';
import { prepareEdit, withPose } from '../playheadEdit';
import { modelPose, type MotionRig } from '../motionRig';
import { offsetJoint, rotateBone } from '../poseDrag';
import { handlePoint, placeLimb, puppetDrag, type PuppetHandle } from '../puppet';
import { rigAxes } from '../jointLimits';
import { cameraBasis, focalPx, pixelRay, projectPoint, type ReferenceCamera, type Vec2 } from './referenceCamera';
import { levenbergMarquardt } from './lm';

/** A joint (by its handle) and the point it is seen at on the frame, the video's pixels. */
export interface FitLink { handle: PuppetHandle; px: Vec2; }

export interface FitOptions {
  /** Keep to the natural limits (the stage's setting). */
  limits: boolean;
  /** Place the whole figure first (where it stands, how far, which way it faces). */
  placeBody: boolean;
  /** Passes over the joints, at most. */
  passes?: number;
}

export interface FitResult {
  pose: MotionPose;
  /** Root-mean-square pixel distance from each linked joint to its point: before and after. */
  before: number;
  rmsPx: number;
  /** The links that took part (a joint in front of the camera). */
  used: number;
}

type Model = { pos: vec3[]; rot: quat[] };
const shown = (rig: MotionRig, pose: MotionPose): Model => modelPose(rig.bones, solvedPoseLocals(rig, pose));
const tidy = (p: ArrayLike<number>): DocVec3 => [0, 1, 2].map(k => Math.round(p[k] * 1e5) / 1e5) as DocVec3;
const TRUNK = new Set(['root', 'spine', 'head', 'shoulder']);

/** The reference camera in the figure's model space (the stage only scales it by `displayScale`). */
interface ModelCamera {
  origin: vec3;
  /** The way the camera looks. */
  forward: vec3;
  project(p: ArrayLike<number>): Vec2 | null;
  ray(px: Vec2): vec3;
  /** Depth along the view of a model point, model units. */
  depth(p: ArrayLike<number>): number;
  focal: number;
}

function modelCamera(camera: ReferenceCamera, video: { width: number; height: number }, k: number): ModelCamera {
  const basis = cameraBasis(camera);
  const origin = vec3.fromValues(basis.position[0] / k, basis.position[1] / k, basis.position[2] / k);
  return {
    origin, forward: vec3.fromValues(...basis.forward),
    project: p => projectPoint(basis, camera.vfov, video.width, video.height, [p[0] * k, p[1] * k, p[2] * k])?.px ?? null,
    ray: px => vec3.fromValues(...pixelRay(basis, camera.vfov, video.width, video.height, px)),
    depth: p => ((p[0] * k - basis.position[0]) * basis.forward[0] + (p[1] * k - basis.position[1]) * basis.forward[1]
      + (p[2] * k - basis.position[2]) * basis.forward[2]) / k,
    focal: focalPx(camera.vfov, video.height),
  };
}

/**
 * Where a ray (from `o` along unit `d`) meets the sphere about `c` of radius `r`: the crossing nearer `prefer`,
 * or, when it passes the sphere by, its nearest point to `c` pushed out (or in) onto the sphere.
 */
export function raySphere(o: vec3, d: vec3, c: ArrayLike<number>, r: number, prefer: ArrayLike<number>): vec3 {
  const oc = vec3.sub(vec3.create(), o, c as vec3);
  const b = vec3.dot(d, oc), cc = vec3.dot(oc, oc) - r * r;
  const disc = b * b - cc;
  if (disc >= 0) {
    const sq = Math.sqrt(disc);
    const hits = [-b - sq, -b + sq].filter(s => s > 0).map(s => vec3.scaleAndAdd(vec3.create(), o, d, s));
    if (hits.length === 1) return hits[0];
    if (hits.length === 2) return vec3.distance(hits[0], prefer as vec3) <= vec3.distance(hits[1], prefer as vec3) ? hits[0] : hits[1];
  }
  const near = vec3.scaleAndAdd(vec3.create(), o, d, Math.max(0, -b));
  const out = vec3.sub(vec3.create(), near, c as vec3);
  if (vec3.length(out) < 1e-12) return near;
  return vec3.scaleAndAdd(vec3.create(), c as vec3, vec3.normalize(out, out), r);
}

/** The nearest joint above bone `i` (skipping non-joint ancestors), or -1. */
function parentJoint(rig: MotionRig, i: number): number {
  let p = rig.bones[i].parent;
  while (p >= 0 && !rig.bones[p].joint) p = rig.bones[p].parent;
  return p;
}

/** Root-mean-square pixel error of the links in a pose (joints behind the camera count a frame's width). */
function errorOf(rig: MotionRig, pose: MotionPose, links: FitLink[], cam: ModelCamera, far: number): number {
  if (!links.length) return 0;
  const m = shown(rig, pose);
  let sum = 0;
  for (const l of links) {
    const p = cam.project(handlePoint(rig, m, l.handle));
    sum += p ? (p[0] - l.px[0]) ** 2 + (p[1] - l.px[1]) ** 2 : far * far;
  }
  return Math.sqrt(sum / links.length);
}

/** The pose moved and turned as one: about `pivot`, by `yaw` radians about `up`, then by `t` (model). */
function moveRigid(rig: MotionRig, pose: MotionPose, pivot: vec3, up: vec3, yaw: number, t: vec3): MotionPose {
  const turn = quat.setAxisAngle(quat.create(), up, yaw);
  let next = pose;
  if (Math.abs(yaw) > 1e-9 && rig.hips >= 0) {
    const m = shown(rig, pose);
    next = rotateBone(rig, next, rig.hips, quat.multiply(quat.create(), turn, m.rot[rig.hips]));
  }
  if (rig.hips >= 0) next = offsetJoint(rig, next, rig.hips, t);
  // Pins go with the body: a planted foot is planted where the figure now stands.
  if (next.ik) {
    const place = (p: ArrayLike<number>) => {
      const v = vec3.transformQuat(vec3.create(), vec3.sub(vec3.create(), p as vec3, pivot), turn);
      return tidy(vec3.add(v, vec3.add(v, v, pivot), t));
    };
    const ik: Partial<Record<Limb, IkGoal>> = {};
    for (const [limb, g] of Object.entries(next.ik) as [Limb, IkGoal][]) {
      if (!g) continue;
      ik[limb] = {
        ...g, pos: place(g.pos),
        ...(g.pole ? { pole: place(g.pole) } : {}),
        ...(g.rot ? { rot: quatToEuler(quat.normalize(quat.create(), quat.multiply(quat.create(), turn, eulerToQuat(g.rot)))) } : {}),
      };
    }
    next = { ...next, ik };
  }
  return next;
}

/**
 * Step one: the figure moved and turned as a whole so the links on its trunk (all of them when the trunk has
 * fewer than two) land as near their points as they can.
 */
function placeBody(rig: MotionRig, pose: MotionPose, links: FitLink[], cam: ModelCamera): MotionPose {
  const trunk = links.filter(l => TRUNK.has(l.handle.kind));
  const use = trunk.length >= 2 ? trunk : links;
  if (use.length < 2) return pose;
  const m = shown(rig, pose);
  const pts = use.map(l => handlePoint(rig, m, l.handle));
  const up = rigAxes(rig).up;
  const pivot = rig.hips >= 0 ? vec3.clone(m.pos[rig.hips]) : vec3.clone(pts[0]);
  // A start at the depth the figure's spread asks for: its points as far apart in the picture as on the frame.
  const centre = pts.reduce((a, p) => vec3.add(a, a, p), vec3.create());
  vec3.scale(centre, centre, 1 / pts.length);
  const pxCentre: Vec2 = [use.reduce((s, l) => s + l.px[0], 0) / use.length, use.reduce((s, l) => s + l.px[1], 0) / use.length];
  let spread3 = 0, spreadPx = 0;
  for (let i = 0; i < use.length; i++) for (let j = i + 1; j < use.length; j++) {
    spread3 = Math.max(spread3, vec3.distance(pts[i], pts[j]));
    spreadPx = Math.max(spreadPx, Math.hypot(use[i].px[0] - use[j].px[0], use[i].px[1] - use[j].px[1]));
  }
  const dir = cam.ray(pxCentre);
  let depth = cam.depth(centre);
  if (spreadPx > 8 && spread3 > 1e-6) depth = (cam.focal * spread3) / spreadPx;
  // Along the ray through the points' centre, `depth` ahead of the camera.
  const goal = vec3.scaleAndAdd(vec3.create(), cam.origin, dir, Math.max(1e-3, depth / Math.max(1e-3, vec3.dot(dir, cam.forward))));
  const t0 = vec3.sub(vec3.create(), goal, centre);
  const far = 1e4;
  const turned = (yaw: number) => quat.setAxisAngle(quat.create(), up, yaw);
  const residuals = (th: number[]): number[] => {
    const q = turned(th[3]);
    const out: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const v = vec3.transformQuat(vec3.create(), vec3.sub(vec3.create(), pts[i], pivot), q);
      vec3.add(v, v, pivot);
      v[0] += th[0]; v[1] += th[1]; v[2] += th[2];
      const p = cam.project(v);
      if (!p) { out.push(far, far); continue; }
      out.push(p[0] - use[i].px[0], p[1] - use[i].px[1]);
    }
    return out;
  };
  // Turning needs three points or more off one line; with two, only the place is solved.
  const free = use.length >= 3 ? [0, 1, 2, 3] : [0, 1, 2];
  const scale = Math.max(1e-3, rig.height);
  const start = [t0[0], t0[1], t0[2], 0];
  const fromStart = levenbergMarquardt(residuals, start, { free, step: [scale * 1e-4, scale * 1e-4, scale * 1e-4, 1e-4], iterations: 100 });
  // The start where the figure stood can be the better one (a spread read off a foreshortened pose).
  const fromHere = levenbergMarquardt(residuals, [0, 0, 0, 0], { free, step: [scale * 1e-4, scale * 1e-4, scale * 1e-4, 1e-4], iterations: 100 });
  const best = fromHere.cost <= fromStart.cost ? fromHere : fromStart;
  if (best.residuals.some(v => Math.abs(v) >= far)) return pose;
  return moveRigid(rig, pose, pivot, up, best.theta[3], vec3.fromValues(best.theta[0], best.theta[1], best.theta[2]));
}

/** A handle's point and the joint it hangs from (its sphere's centre), in a shown pose. */
function anchorOf(rig: MotionRig, m: Model, h: PuppetHandle, bentAlone: boolean): vec3 | null {
  if (h.kind === 'head') {
    if (bentAlone) return vec3.clone(m.pos[h.bone]);
    const neck = parentJoint(rig, h.bone);
    const below = neck >= 0 ? parentJoint(rig, neck) : -1;
    return below >= 0 ? vec3.clone(m.pos[below]) : neck >= 0 ? vec3.clone(m.pos[neck]) : null;
  }
  if (h.kind === 'spine') return rig.hips >= 0 ? vec3.clone(m.pos[rig.hips]) : null;
  const p = parentJoint(rig, h.bone);
  return p >= 0 ? vec3.clone(m.pos[p]) : null;
}

/**
 * The pose from `start` with each linked joint on its point as `camera` sees the figure (the stage's world is
 * the model scaled by `displayScale`).
 */
export function fitPose(rig: MotionRig, start: MotionPose, links: FitLink[], camera: ReferenceCamera, video: { width: number; height: number },
                        displayScale: number, opts: FitOptions): FitResult {
  const cam = modelCamera(camera, video, displayScale || 1);
  const far = Math.max(video.width, video.height);
  const usable = links.filter(l => Number.isFinite(l.px[0]) && Number.isFinite(l.px[1]));
  const before = errorOf(rig, start, usable, cam, far);
  if (!usable.length) return { pose: start, before, rmsPx: before, used: 0 };
  const byKind = (k: PuppetHandle['kind']) => usable.filter(l => l.handle.kind === k);
  const rayOf = (l: FitLink) => cam.ray(l.px);
  const drag = { limits: opts.limits, hipsFeet: 'body' as const, alt: false };

  let pose = start;
  if (opts.placeBody) {
    const placed = placeBody(rig, pose, usable, cam);
    if (errorOf(rig, placed, usable, cam, far) < errorOf(rig, pose, usable, cam, far)) pose = placed;
  }
  const chestLinked = byKind('spine').length > 0;
  let err = errorOf(rig, pose, usable, cam, far);
  const passes = Math.max(1, opts.passes ?? 3);
  for (let pass = 0; pass < passes; pass++) {
    const was = pose;
    // The hips across the picture, at the depth they have (placed, or as they were): the body rides along.
    {
      for (const l of byKind('root')) {
        const m = shown(rig, pose);
        const at = handlePoint(rig, m, l.handle);
        const d = rayOf(l);
        const s = vec3.dot(vec3.sub(vec3.create(), at, cam.origin), d);
        const goal = vec3.scaleAndAdd(vec3.create(), cam.origin, d, Math.max(0, s));
        pose = offsetJoint(rig, pose, l.handle.bone, vec3.sub(goal, goal, at));
      }
    }
    // The trunk, from the hips up: the chest, the head, the shoulders.
    for (const kind of ['spine', 'head', 'shoulder'] as const) {
      for (const l of byKind(kind)) {
        const m = shown(rig, pose);
        const at = handlePoint(rig, m, l.handle);
        const alone = kind === 'head' && chestLinked;
        const anchor = anchorOf(rig, m, l.handle, alone);
        if (!anchor) continue;
        const target = raySphere(cam.origin, rayOf(l), anchor, vec3.distance(anchor, at), at);
        pose = puppetDrag(rig, pose, l.handle, target, { ...drag, alt: alone });
      }
    }
    // The arms and the legs, each at once.
    for (const limb of LIMBS) {
      const chain = LIMB_CHAINS[limb].map(s => rig.bySlot.get(s));
      if (chain.some(i => i === undefined)) continue;
      const [r, mi, ti] = chain as number[];
      const mid = usable.find(l => l.handle.limb === limb && l.handle.kind === 'mid');
      const tip = usable.find(l => l.handle.limb === limb && l.handle.kind === 'tip');
      if (!mid && !tip) continue;
      const m = shown(rig, pose);
      const S = m.pos[r], M = m.pos[mi], T = m.pos[ti];
      const a = vec3.distance(S, M), b = vec3.distance(M, T);
      const goal = pose.ik?.[limb];
      if (goal?.grip) continue;
      const elbow = mid ? raySphere(cam.origin, rayOf(mid), S, a, M) : null;
      if (goal) {
        // A pinned tip: its pin moves (a foot along the floor at its height, a hand onto its sphere).
        let pos: vec3 | null = null;
        if (tip) {
          const d = rayOf(tip);
          if (limb === 'footL' || limb === 'footR') {
            const up = rigAxes(rig).up;
            const denom = vec3.dot(d, up);
            const s = Math.abs(denom) > 1e-9 ? vec3.dot(vec3.sub(vec3.create(), goal.pos as unknown as vec3, cam.origin), up) / denom : -1;
            pos = s > 0 ? vec3.scaleAndAdd(vec3.create(), cam.origin, d, s) : null;
          } else {
            const reach = Math.min(vec3.distance(S, goal.pos as unknown as vec3), (a + b) * 0.999);
            pos = raySphere(cam.origin, d, S, reach, goal.pos);
          }
        }
        pose = { ...pose, ik: { ...pose.ik, [limb]: { ...goal, ...(pos ? { pos: tidy(pos) } : {}), ...(elbow ? { pole: tidy(elbow) } : {}) } } };
        continue;
      }
      if (tip) {
        const reach = mid && elbow ? null : Math.min(vec3.distance(S, T), (a + b) * 0.999);
        const wrist = elbow ? raySphere(cam.origin, rayOf(tip), elbow, b, T) : raySphere(cam.origin, rayOf(tip), S, reach!, T);
        pose = placeLimb(rig, pose, limb, wrist, elbow, opts.limits);
      } else if (mid && elbow) {
        pose = puppetDrag(rig, pose, mid.handle, elbow, drag);
      }
    }
    // Everything else linked (toes, fingers): the bone above it turns.
    for (const l of usable.filter(x => x.handle.kind === 'swing' || x.handle.kind === 'generic')) {
      const m = shown(rig, pose);
      const at = handlePoint(rig, m, l.handle);
      const anchor = anchorOf(rig, m, l.handle, false);
      if (!anchor) continue;
      pose = puppetDrag(rig, pose, l.handle, raySphere(cam.origin, rayOf(l), anchor, vec3.distance(anchor, at), at), drag);
    }
    const now = errorOf(rig, pose, usable, cam, far);
    if (now > err + 1e-6) { pose = was; break; }        // a pass that made it worse is not kept
    const gain = err - now;
    err = now;
    if (gain < 0.25) break;
  }
  const used = usable.filter(l => cam.project(handlePoint(rig, shown(rig, pose), l.handle))).length;
  return { pose, before, rmsPx: err, used };
}

export interface FitKeysResult { doc: MotionDoc; fitted: number; skipped: number; copies: number; }

/**
 * Every key fitted to the video: each key whose frame has two links or more (`linksAt` its time) gets its own
 * pose fitted -- a pose other keys share is copied for it first, a library pose too (playheadEdit.ts
 * `prepareEdit`). A closed loop's last key is its first pose again, fitted once with the first.
 */
export function fitKeys(rig: MotionRig, doc: MotionDoc, linksAt: (time: number) => FitLink[], camera: ReferenceCamera, video: { width: number; height: number },
                        displayScale: number, opts: FitOptions, tolerance: (d: MotionDoc) => number): FitKeysResult {
  const keys = [...doc.keys].sort((a, b) => a.time - b.time);
  const loopPair = doc.loop && keys.length >= 2 && keys[0].poseId === keys[keys.length - 1].poseId;
  let out = doc, fitted = 0, skipped = 0, copies = 0;
  for (const k of keys) {
    if (loopPair && k.id === keys[keys.length - 1].id) continue;
    const links = linksAt(k.time);
    if (links.length < 2) { skipped++; continue; }
    const target = prepareEdit(rig, out, k.time, tolerance(out));
    out = target.doc;
    if (target.detachedFrom) copies++;
    const pose = out.poses.find(p => p.id === target.poseId);
    if (!pose) continue;
    out = withPose(out, { ...fitPose(rig, pose, links, camera, video, displayScale, opts).pose, id: pose.id });
    fitted++;
  }
  return { doc: out, fitted, skipped, copies };
}
