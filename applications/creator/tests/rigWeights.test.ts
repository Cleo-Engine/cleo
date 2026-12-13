import { describe, expect, it } from 'vitest';
import { autoWeights, handsOf, type AutoWeightsInput } from '../src/motion/rig/autoWeights';
import { geodesicField } from '../src/motion/rig/geodesic';
import { MinHeap } from '../src/motion/rig/minHeap';
import { nearestWeights } from '../src/motion/rig/nearestWeights';
import { normaliseBones, newRig, type RigBone, type Vec3 } from '../src/motion/rig/rigDoc';
import { deleteBone } from '../src/motion/rig/skeletonEdit';
import { buildRigSkin } from '../src/motion/rig/skinFromRig';
import { newWeldWeights, smoothWeights, toWeld, weldGraph } from '../src/motion/rig/smoothWeights';
import { cellOf, INSIDE, SURFACE, voxelize } from '../src/motion/rig/voxelize';
import { applyPatch, decodeWeights, encodeWeights, readPairs, slotStreams } from '../src/motion/rig/weightsFile';
import { rangeOfMotionDoc } from '../src/motion/rig/rangeOfMotion';
import { buildRig, modelPose } from '../src/motion/motionRig';
import { humanoidTemplate } from '../src/motion/rig/humanoidTemplate';
import { templateBoneId } from '../src/motion/rig/fitTemplate';
import { poseLocals } from '../src/motion/bakeMotion';

// The automatic weights: the model made solid, each bone's reach measured through it, weights from that and the
// bones' own segments, smoothed; the file they are kept in; the test motion that shows them bend.

/** A box, each face an n x n grid of quads, wound outward. One weld id per position. */
function boxMesh(min: Vec3, max: Vec3, n = 6, skip: number[] = []) {
  const positions: number[] = [], indices: number[] = [];
  const faces: [number, number, number, number][] = [[0, 1, 2, 1], [0, 1, 2, -1], [1, 2, 0, 1], [1, 2, 0, -1], [2, 0, 1, 1], [2, 0, 1, -1]];
  faces.forEach(([u, v, w, side], f) => {
    if (skip.includes(f)) return;
    const base = positions.length / 3;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      const p = [0, 0, 0];
      p[u] = min[u] + (max[u] - min[u]) * (i / n);
      p[v] = min[v] + (max[v] - min[v]) * (j / n);
      p[w] = side > 0 ? max[w] : min[w];
      positions.push(p[0], p[1], p[2]);
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const a = base + i * (n + 1) + j, b = a + n + 1, c = b + 1, d = a + 1;
      if (side > 0) indices.push(a, b, c, a, c, d); else indices.push(a, c, b, a, d, c);
    }
  });
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** Parts with weld ids: one per distinct position across them. */
function withWeld(parts: { positions: Float32Array; indices: Uint32Array }[]) {
  const ids = new Map<string, number>();
  const out = parts.map(p => {
    const weld = new Uint32Array(p.positions.length / 3);
    for (let v = 0; v < weld.length; v++) {
      const k = `${p.positions[v * 3].toFixed(6)},${p.positions[v * 3 + 1].toFixed(6)},${p.positions[v * 3 + 2].toFixed(6)}`;
      if (!ids.has(k)) ids.set(k, ids.size);
      weld[v] = ids.get(k)!;
    }
    return { ...p, weld };
  });
  return { parts: out, weldCount: ids.size };
}

function boundsOf(parts: { positions: Float32Array }[]) {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (let i = 0; i < p.positions.length; i += 3) for (let k = 0; k < 3; k++) {
    min[k] = Math.min(min[k], p.positions[i + k]); max[k] = Math.max(max[k], p.positions[i + k]);
  }
  return { min, max };
}

function inputFor(parts: ReturnType<typeof withWeld>, bones: RigBone[], extra: Partial<AutoWeightsInput> = {}): AutoWeightsInput {
  const nb = normaliseBones(bones);
  const rs = buildRigSkin(nb);
  const { min, max } = boundsOf(parts.parts);
  return {
    parts: parts.parts, weldCount: parts.weldCount, min, max, height: max[1] - min[1],
    joints: nb.map((b, i) => ({ segments: rs.segments[i], head: b.head, parent: b.parent ? nb.findIndex(x => x.id === b.parent) : -1 })),
    quality: 'normal', rigid: parts.parts.map(() => -1), sided: false, centreX: 0, ...extra,
  };
}

describe('the solid model', () => {
  it('fills a closed box, and leaves an open one a shell', () => {
    const closed = voxelize([boxMesh([0, 0, 0], [1, 1, 1])], { min: [0, 0, 0], max: [1, 1, 1] }, 0.1);
    expect(closed.cells[cellOf(closed, 0.5, 0.5, 0.5)]).toBe(INSIDE);
    expect(closed.cells[cellOf(closed, 0.02, 0.5, 0.5)]).toBe(SURFACE);
    const open = voxelize([boxMesh([0, 0, 0], [1, 1, 1], 6, [0])], { min: [0, 0, 0], max: [1, 1, 1] }, 0.1);
    expect(open.cells[cellOf(open, 0.5, 0.5, 0.5)]).not.toBe(INSIDE);
    expect(open.cells[cellOf(open, 0.5, 0.5, 0.02)]).toBe(SURFACE);
    // No solid cell on the grid's border.
    for (let c = 0; c < closed.cells.length; c++) {
      if (!closed.cells[c]) continue;
      const i = c % closed.nx, j = ((c - i) / closed.nx) % closed.ny, k = Math.floor(c / (closed.nx * closed.ny));
      expect(i > 0 && j > 0 && k > 0 && i < closed.nx - 1 && j < closed.ny - 1 && k < closed.nz - 1).toBe(true);
    }
  });

  it('keeps a heap in order', () => {
    const h = new MinHeap(2);
    for (const k of [5, 1, 4, 2, 3, 0.5]) h.push(k, k * 10);
    const out: number[] = [];
    while (h.size) { h.pop(); out.push(h.lastKey); }
    expect(out).toEqual([0.5, 1, 2, 3, 4, 5]);
  });
});

// Two legs a hand's width apart, joined at the top: what a straight-line binding gets wrong.
const legs = () => withWeld([
  boxMesh([-0.12, 0, -0.05], [-0.01, 0.8, 0.05], 8),
  boxMesh([0.01, 0, -0.05], [0.12, 0.8, 0.05], 8),
  boxMesh([-0.12, 0.8, -0.05], [0.12, 1.0, 0.05], 8),
]);
const legBones = (): RigBone[] => [
  { id: 'root', name: 'Root', parent: null, head: [0, 0.9, 0] },
  { id: 'l', name: 'Leg.L', parent: 'root', head: [-0.03, 0.8, 0] },
  { id: 'lf', name: 'Foot.L', parent: 'l', head: [-0.03, 0.02, 0] },
  { id: 'r', name: 'Leg.R', parent: 'root', head: [0.065, 0.8, 0] },
  { id: 'rf', name: 'Foot.R', parent: 'r', head: [0.065, 0.02, 0] },
];

describe('reach through the body', () => {
  it('measures a bone’s distance to the other leg up and over, not across the gap', () => {
    const m = legs();
    const g = voxelize(m.parts, boundsOf(m.parts), 0.01);
    const f = geodesicField(g, [{ joint: 1, segs: [{ a: [-0.03, 0.8, 0], b: [-0.03, 0.02, 0] }], cutoff: 5, side: 0 }]);
    const s = g.solidIndex[cellOf(g, 0.015, 0.3, 0)];
    expect(s).toBeGreaterThanOrEqual(0);
    // Straight across it is 4.5 cm; through the body, over the join at 0.8 m and down again, about 55.
    expect(f.dist[s * f.K]).toBeGreaterThan(0.5);
  });

  it('never gives one leg the other’s vertices, where nearest bones would', () => {
    const m = legs();
    const input = inputFor(m, legBones());
    const w = autoWeights(input);
    const near = toWeld(m.parts, nearestWeights(m.parts, input.joints.map(j => j.segments)), m.weldCount);
    const weightOf = (ww: typeof w, weld: number, joint: number) => { let s = 0; for (let k = 0; k < 4; k++) if (ww.joint[weld * 4 + k] === joint) s += ww.weight[weld * 4 + k]; return s; };
    // The right leg's inner face, low down: the left bone lies 4.5 cm away, the right one 5.5 cm.
    const right = m.parts[1];
    let worstAuto = 0, worstNear = 0;
    for (let v = 0; v < right.weld.length; v++) {
      if (right.positions[v * 3] > 0.011 || right.positions[v * 3 + 1] > 0.6) continue;
      worstAuto = Math.max(worstAuto, weightOf(w, right.weld[v], 1));
      worstNear = Math.max(worstNear, weightOf(near, right.weld[v], 1));
    }
    expect(worstNear).toBeGreaterThan(0.3);
    expect(worstAuto).toBeLessThan(0.01);
  });

  it('gives every vertex at most four bones, summing to one', () => {
    const m = legs();
    const w = autoWeights(inputFor(m, legBones()));
    for (let i = 0; i < w.count; i++) {
      let s = 0;
      for (let k = 0; k < 4; k++) if (w.joint[i * 4 + k] >= 0) s += w.weight[i * 4 + k];
      expect(s).toBeCloseTo(1, 4);
    }
  });

  it('blends across an elbow, the forearm’s share growing along the arm', () => {
    const arm = withWeld([boxMesh([0, -0.04, -0.04], [0.6, 0.04, 0.04], 24)]);
    const bones: RigBone[] = [
      { id: 'u', name: 'Upper', parent: null, head: [0, 0, 0] },
      { id: 'f', name: 'Fore', parent: 'u', head: [0.3, 0, 0] },
      { id: 'h', name: 'Hand', parent: 'f', head: [0.6, 0, 0] },
    ];
    const w = autoWeights(inputFor(arm, bones));
    const shareAt = (x: number) => {
      const p = arm.parts[0];
      let best = -1, bd = Infinity;
      for (let v = 0; v < p.weld.length; v++) { const d = Math.abs(p.positions[v * 3] - x) + Math.abs(p.positions[v * 3 + 1] - 0.04) + Math.abs(p.positions[v * 3 + 2]); if (d < bd) { bd = d; best = v; } }
      const id = p.weld[best];
      let s = 0; for (let k = 0; k < 4; k++) if (w.joint[id * 4 + k] === 1) s += w.weight[id * 4 + k];
      return s;
    };
    const xs = [0.05, 0.2, 0.28, 0.3, 0.32, 0.4, 0.55];
    const shares = xs.map(shareAt);
    for (let i = 1; i < shares.length; i++) expect(shares[i]).toBeGreaterThanOrEqual(shares[i - 1] - 1e-6);
    expect(shares[0]).toBeLessThan(0.05);
    expect(shares[shares.length - 1]).toBeGreaterThan(0.95);
    expect(shares[3]).toBeGreaterThan(0.2);
    expect(shares[3]).toBeLessThan(0.8);
  });

  it('binds a rigid part wholly to its bone', () => {
    const m = legs();
    const w = autoWeights(inputFor(m, legBones(), { rigid: [-1, 0, -1] }));
    const right = m.parts[1];
    for (let v = 0; v < right.weld.length; v++) {
      const id = right.weld[v];
      expect(w.joint[id * 4]).toBe(0);
      expect(w.weight[id * 4]).toBeCloseTo(1, 6);
    }
  });

  it('finds the hands: a joint with three or more short chains', () => {
    const joints = humanoidTemplate(5).map((j, _i, all) => ({ segments: [], head: j.at, parent: j.parent ? all.findIndex(x => x.name === j.parent) : -1 }));
    const names = handsOf(joints).map(h => humanoidTemplate(5)[h.joint].name);
    expect(names.sort()).toEqual(['LeftHand', 'RightHand']);
  });

  it('runs a few thousand vertices quickly', () => {
    const m = legs();
    const t0 = performance.now();
    autoWeights(inputFor(m, legBones()));
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});

describe('smoothing', () => {
  it('draws a vertex toward its neighbours, and leaves an even field alone', () => {
    const quad = withWeld([{ positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) }]);
    const g = weldGraph(quad.parts, quad.weldCount);
    const w = newWeldWeights(4);
    for (let i = 0; i < 4; i++) { w.joint[i * 4] = i === 0 ? 1 : 0; w.weight[i * 4] = 1; }
    const s = smoothWeights(w, g, 1, 0.5);
    expect(s.joint[0] === 1 ? s.weight[0] : s.weight[1]).toBeCloseTo(0.5, 5);
    const even = newWeldWeights(4);
    for (let i = 0; i < 4; i++) { even.joint[i * 4] = 2; even.weight[i * 4] = 1; }
    expect([...smoothWeights(even, g, 3, 0.5).weight]).toEqual([...even.weight]);
  });
});

describe('the weights file', () => {
  it('round-trips (to 1/65535), and is refused when it is not one', () => {
    const w = newWeldWeights(3);
    w.joint.set([0, 2, -1, -1, 1, -1, -1, -1, 3, 0, 1, -1]);
    w.weight.set([0.7, 0.3, 0, 0, 1, 0, 0, 0, 0.5, 0.25, 0.25, 0]);
    const back = decodeWeights(encodeWeights(w))!;
    expect([...back.joint]).toEqual([...w.joint]);
    back.weight.forEach((v, i) => expect(v).toBeCloseTo(w.weight[i], 4));
    expect(decodeWeights(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toBeNull();
  });

  it('patches weld pairs, before and after', () => {
    const w = newWeldWeights(2);
    w.joint.set([0, -1, -1, -1, 1, -1, -1, -1]); w.weight.set([1, 0, 0, 0, 1, 0, 0, 0]);
    const welds = Uint32Array.of(1);
    const before = readPairs(w, welds);
    const after = Float32Array.of(2, 1, -1, -1, 0.5, 0.5, 0, 0);
    applyPatch(w, { welds, before, after }, 'after');
    expect([...w.joint.subarray(4)]).toEqual([2, 1, -1, -1]);
    applyPatch(w, { welds, before, after }, 'before');
    expect([...w.joint.subarray(4)]).toEqual([1, -1, -1, -1]);
  });

  it('draws slots as joints, a deleted bone’s slot on its parent, pairs on one joint summed', () => {
    const rig = { ...newRig(), state: 'bound' as const, bones: normaliseBones(legBones()), weights: { bakeKey: 'k', bones: ['root', 'l', 'lf', 'r', 'rf'] } };
    const gone = deleteBone(rig, 'lf');
    expect(gone.weights!.bones).toEqual(['root', 'l', 'l', 'r', 'rf']);
    const w = newWeldWeights(1);
    w.joint.set([1, 2, -1, -1]); w.weight.set([0.6, 0.4, 0, 0]);
    const rs = buildRigSkin(gone.bones);
    const [s] = slotStreams([{ weld: Uint32Array.of(0) }], w, gone.weights!.bones.map(id => rs.jointOf.get(id) ?? -1));
    expect(s.indices[0]).toBe(rs.jointOf.get('l'));
    expect(s.weights[0]).toBeCloseTo(1, 6);
  });
});

describe('the test motion', () => {
  it('raises the arms, kicks, bends and curls a humanoid', () => {
    const bones: RigBone[] = humanoidTemplate(5).map(j => ({
      id: templateBoneId(j.name), name: `mixamorig:${j.name}`, parent: j.parent ? templateBoneId(j.parent) : null, head: j.at.map(v => v * 1.8) as Vec3,
    }));
    const rig = buildRig(buildRigSkin(bones).skin as any);
    const doc = rangeOfMotionDoc(rig);
    expect(doc.poses.map(p => p.name)).toEqual(['Rest', 'Arms up', 'Reach', 'Kick left', 'Kick right', 'Bend and twist', 'Fists', 'Rest']);
    expect(doc.loop).toBe(true);
    const up = modelPose(rig.bones, poseLocals(rig, doc.poses[1]));
    const hand = rig.bySlot.get('hand.L')!, shoulder = rig.bySlot.get('upperArm.L')!;
    expect(up.pos[hand][1]).toBeGreaterThan(up.pos[shoulder][1] + 0.1);
    const kick = modelPose(rig.bones, poseLocals(rig, doc.poses[3]));
    const footL = rig.bySlot.get('foot.L')!, footR = rig.bySlot.get('foot.R')!;
    expect(kick.pos[footL][2]).toBeGreaterThan(kick.pos[footR][2] + 0.1);
  });
});
