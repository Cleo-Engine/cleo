// Five more parametric landforms for the World graph, each a whole recognisable feature from a few named numbers
// (the World Creator / Gaea "primitive" idea: a volcano is a radius, a height and a caldera, not a node network):
//   volcano -- a concave cone with a caldera and radial gullies;
//   mesa    -- a flat-topped table with a cliff edge and terraced slopes;
//   canyon  -- a flat-floored gorge with stepped walls along a spline;
//   dunes   -- wind-driven sand ridges with a gentle windward and a steep lee side;
//   island  -- sinks everything outside an irregular coastline to the sea floor and lifts what is inside.
// Units as features.ts: positions are map coordinates (0..1), heights a fraction of the world's height scale.
// Each is a pure function of the sample, the height below it and its parameters (the canyon also of its spline), so
// features.ts `applyLayer` drives them like every other landform.

import { fractal, gradientNoise, warp, type Noise2 } from './noise';
import type { Point2 } from './spline';

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0 || 1e-9)));
  return t * t * (3 - 2 * t);
};
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export interface VolcanoParams {
  center: Point2;
  /** Footprint radius, map units. */
  radius: number;
  /** Summit height above the ground (at the rim). */
  height: number;
  /** >1 makes the flanks concave (a stratovolcano), <1 a broad shield. */
  sharpness: number;
  /** Caldera radius, a fraction of the footprint. */
  crater: number;
  /** Caldera depth below the rim, a fraction of the height. */
  craterDepth: number;
  /** 0..1: radial gullies cut down the flanks. */
  gullies: number;
  seed: number;
}

/** What a volcano adds at map point (x, y): its cone, caldera and gullies (0 outside its footprint). */
export function volcanoAt(p: VolcanoParams, n: Noise2, x: number, y: number): number {
  const dx = x - p.center[0], dy = y - p.center[1];
  const d = Math.hypot(dx, dy) / Math.max(1e-6, p.radius);
  if (d >= 1) return 0;
  const cr = clamp01(p.crater);
  const flank = (t: number) => Math.pow(1 - smoothstep(0, 1, t), Math.max(0.1, p.sharpness));
  // The cone measured from the rim (d = cr), so the rim is the summit and the caldera sits inside it.
  const rimH = p.height;
  const t = cr < 1 ? Math.max(0, (d - cr) / (1 - cr)) : 1;
  let v = rimH * flank(t);
  if (d < cr) {
    // The caldera: a bowl from the rim down to its floor, its wall steep near the rim.
    const u = d / Math.max(1e-6, cr);
    v = rimH - p.craterDepth * p.height * (1 - u * u * u * u);
  } else if (p.gullies > 0) {
    // Radial gullies: angular ridges and creases, deepest mid-flank, wandering a little.
    const a = Math.atan2(dy, dx);
    const wobble = n(x * 9, y * 9) * 0.6;
    const ridges = 0.5 + 0.5 * Math.cos(a * 18 + wobble * 3 + n(d * 3, a) * 2);
    const mid = Math.sin(Math.PI * Math.min(1, t));
    v *= 1 - p.gullies * 0.35 * (1 - ridges) * mid;
  }
  return v;
}

export interface MesaParams {
  center: Point2;
  radius: number;
  /** Table height above the ground. */
  height: number;
  /** Width of the slope from the cliff top to the ground, map units; small makes a sheer cliff. */
  falloff: number;
  /** Terraces on the slope (0 none). */
  steps: number;
  /** Wobble of the edge, a fraction of the radius. */
  irregularity: number;
  seed: number;
}

/** What a mesa adds at (x, y). */
export function mesaAt(p: MesaParams, n: Noise2, x: number, y: number): number {
  const d = Math.hypot(x - p.center[0], y - p.center[1]);
  const wob = p.irregularity > 0 ? (fractal(n, x * 10, y * 10, { type: 'fbm', octaves: 4, lacunarity: 2, gain: 0.5 }) - 0.5) * 2 * p.irregularity * p.radius : 0;
  const e = d + wob;
  const f = Math.max(1e-6, p.falloff);
  if (e >= p.radius + f) return 0;
  let k = 1 - smoothstep(p.radius, p.radius + f, e);
  if (p.steps >= 1 && k < 1) {
    // Hard rock bands: the slope breaks into ledges.
    const s = Math.round(p.steps);
    const q = k * s;
    const step = Math.floor(q);
    const frac = q - step;
    k = (step + smoothstep(0.55, 1, frac)) / s;
  }
  return p.height * k;
}

export interface CanyonParams {
  /** The canyon's centre line (spline points). */
  points: Point2[];
  /** Rim-to-rim width, map units. */
  width: number;
  /** Floor width, a fraction of the width. */
  floor: number;
  /** Depth below the ground. */
  depth: number;
  /** Ledges in the walls (0 smooth). */
  steps: number;
}

/** How deep a canyon cuts at distance `d` from its centre line (0 beyond its rim). */
export function canyonCut(p: CanyonParams, d: number): number {
  const half = p.width * 0.5;
  if (d >= half) return 0;
  const floorHalf = half * clamp01(p.floor);
  if (d <= floorHalf) return p.depth;
  // The wall, from floor (k = 1) to rim (k = 0): concave near the rim, as weathered rock stands.
  let k = 1 - smoothstep(floorHalf, half, d);
  if (p.steps >= 1) {
    const s = Math.round(p.steps);
    const q = k * s;
    const step = Math.floor(q);
    k = (step + smoothstep(0.35, 0.8, q - step)) / s;
  }
  return p.depth * k;
}

export interface DunesParams {
  /** The wind's heading, degrees (0 = toward +X, 90 = toward +Z): the lee faces this way. */
  direction: number;
  /** Crest-to-crest spacing, map units. */
  wavelength: number;
  height: number;
  /** 0..1: where along a dune its crest sits; above 0.5 the windward slope is long and the lee short and steep. */
  asymmetry: number;
  /** 0..1: how much the crests bend and break. */
  irregularity: number;
  seed: number;
}

/** What a dune field adds at (x, y). */
export function dunesAt(p: DunesParams, n: Noise2, x: number, y: number): number {
  const a = (p.direction * Math.PI) / 180;
  const dx = Math.cos(a), dy = Math.sin(a);
  const wl = Math.max(1e-4, p.wavelength);
  const [wx, wy] = warp(n, x / wl * 0.35, y / wl * 0.35, p.irregularity * 1.5);
  // Distance along the wind, in wavelengths, bent by the warp so crests curve into barchan-like arcs.
  const along = (x * dx + y * dy) / wl + (wx - x / wl * 0.35) * 1.2 + (wy - y / wl * 0.35) * 0.4;
  const ph = along - Math.floor(along);
  const c = Math.min(0.95, Math.max(0.05, p.asymmetry));
  // Windward rise to the crest, then a short steep lee.
  const profile = ph < c ? smoothstep(0, 1, ph / c) : 1 - smoothstep(0, 1, (ph - c) / (1 - c));
  // Crest heights vary across the field.
  const vary = 0.6 + 0.4 * fractal(n, x * 3 / wl * 0.2 + 11, y * 3 / wl * 0.2 + 7, { type: 'fbm', octaves: 3, lacunarity: 2, gain: 0.5 });
  return p.height * profile * (1 - p.irregularity * 0.5 + p.irregularity * 0.5 * vary * 1.6);
}

export interface IslandParams {
  center: Point2;
  /** Coastline radius, map units. */
  radius: number;
  /** Land rise from the coast to the centre, above the ground already there. */
  height: number;
  /** Width of the shore, map units: the beach and the drop to the sea floor. */
  shore: number;
  /** Wobble of the coastline, a fraction of the radius. */
  irregularity: number;
  /** Where the sea floor lies. */
  seaFloor: number;
  seed: number;
}

/** The height an island leaves at (x, y), given the height `below`. */
export function islandAt(p: IslandParams, n: Noise2, x: number, y: number, below: number): number {
  const d = Math.hypot(x - p.center[0], y - p.center[1]);
  const wob = p.irregularity > 0 ? (fractal(n, x * 6, y * 6, { type: 'fbm', octaves: 5, lacunarity: 2, gain: 0.5 }) - 0.5) * 2 * p.irregularity * p.radius : 0;
  const e = (d + wob) / Math.max(1e-6, p.radius);
  const shore = Math.max(1e-4, p.shore / Math.max(1e-6, p.radius));
  const land = 1 - smoothstep(1 - shore, 1 + shore, e);
  const rise = p.height * Math.pow(Math.max(0, 1 - e), 1.3);
  return p.seaFloor + (below + rise - p.seaFloor) * land;
}

/** The noise a landform's detail draws from, for the world `seed` and the landform's own offset. */
export const landformNoise = (worldSeed: number, seed: number, salt: number): Noise2 => gradientNoise(worldSeed * 7919 + seed + salt);
