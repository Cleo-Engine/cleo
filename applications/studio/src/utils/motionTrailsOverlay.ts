import { Node, ModelNode, Model, Geometry, Material, markEditorOnly, isEditorOwnedName } from 'cleo';
import { mat4, vec3 } from 'gl-matrix';
import type { Scene, Animator } from 'cleo';
import { LineBuffer } from './windFieldOverlay';

// Motion-matching trails, drawn in the running application while the eye menu's Animation cards switch is on (its
// Runtime side), for each character a motion-matching state is playing on, and only for those:
//
//  - its TRACK: where it has been over the last two seconds (grey), with a short tick across it wherever a search
//    switched to another stretch of the captures;
//  - its WANTED path (cyan): where its Character means to be a third, two thirds and a whole second from now, a
//    facing tick at each point and a cross at the last, its predicted position;
//  - its ANIMATION path (orange): where the frames playing would carry it over the same second (their own travel),
//    ticks and a cross likewise.
//
// The two paths agreeing is a good match; the orange one bending away from the cyan one is the database lacking what
// the character is asked to do. Three preallocated line meshes, rewritten every frame (windFieldOverlay.ts's way);
// unused lines collapse to nothing.

/** The overlay's root; one per scene. */
export const MOTION_TRAILS = '__debug__motion_trails';
const TRACK = '__debug__motion_trails_track';
const WANTED = '__debug__motion_trails_wanted';
const ANIMATION = '__debug__motion_trails_animation';

/** Characters drawn at most: the first found. */
export const MAX_TRAIL_CHARACTERS = 8;
/** Seconds of track kept, and how often a point is taken. */
const TRACK_SECONDS = 2;
const TRACK_STEP = 1 / 30;
export const TRACK_POINTS = Math.round(TRACK_SECONDS / TRACK_STEP);
/** Switch ticks kept per character. */
const SWITCH_MARKS = 12;
/** Lines per character in each layer. */
const TRACK_LINES = TRACK_POINTS - 1 + SWITCH_MARKS;
const WANTED_LINES = 3 + 3 + 2;
const ANIMATION_POINTS = 16;
const ANIMATION_LINES = ANIMATION_POINTS - 1 + 3 + 2;
/** How often the scene is looked through for motion-matched characters (seconds). */
const SCAN_EVERY = 1;
/** Height above the character's feet the lines are drawn at (metres), and the size of ticks and crosses. */
const LIFT = 0.04;
const TICK = 0.22;
const CROSS = 0.12;

export const TRACK_COLOR: [number, number, number] = [0.72, 0.74, 0.78];
export const WANTED_COLOR: [number, number, number] = [0.25, 0.85, 1];
export const ANIMATION_COLOR: [number, number, number] = [1, 0.58, 0.16];

export type TrailWireBuilder = (name: string, vertexCount: number, color: [number, number, number]) => ModelNode;

/** Studio's: a solid-colour line list, every vertex at the origin until written. */
export const buildTrailWire: TrailWireBuilder = (name, vertexCount, color) => {
  const positions: [number, number, number][] = [];
  const normals: [number, number, number][] = [];
  const uvs: [number, number][] = [];
  const indices: number[] = [];
  for (let i = 0; i < vertexCount; i++) { positions.push([0, 0, 0]); normals.push([0, 1, 0]); uvs.push([0, 0]); indices.push(i); }
  const node = new ModelNode(name, new Model(new Geometry(positions, normals, uvs, undefined, undefined, indices, false),
    Material.Basic({ color }, { wireframe: true, castShadow: false })));
  markEditorOnly(node);
  return node;
};

interface Layer { node: ModelNode; buf: LineBuffer; perCharacter: number }

/** One character's memory between frames. */
interface Trail {
  node: ModelNode;
  animator: Animator;
  /** Ground track, world x, y, z, oldest first. */
  track: number[];
  sinceTrack: number;
  /** World points where a search switched, oldest first. */
  marks: number[];
  /** The last search seen, to tell a new one. */
  lastSearch: unknown;
}

interface TrailsState {
  track: Layer; wanted: Layer; animation: Layer;
  trails: Map<string, Trail>;
  sinceScan: number;
  lastTime: number;
}

const states = new WeakMap<Node, TrailsState>();

/** Models in `scene` a motion-matching state plays on now. */
export function motionMatchedModels(scene: Scene): ModelNode[] {
  const out: ModelNode[] = [];
  for (const node of scene.nodes) {
    if (!(node instanceof ModelNode) || !node.animator || isEditorOwnedName(node.name)) continue;
    if (node.animator.motionDebug) out.push(node);
  }
  return out;
}

/** The overlay in `scene` (made on first use), redrawn every frame from then on. */
export function ensureMotionTrails(scene: Scene, options: { buildWire?: TrailWireBuilder } = {}): Node {
  let root = scene.getNodesByName(MOTION_TRAILS)[0];
  if (!root) {
    root = new Node(MOTION_TRAILS);
    markEditorOnly(root);
    scene.addNode(root);
  }
  let state = states.get(root);
  if (!state) {
    const build = options.buildWire ?? buildTrailWire;
    const layer = (name: string, lines: number, color: [number, number, number]): Layer => {
      const count = lines * 2 * MAX_TRAIL_CHARACTERS;
      const node = build(name, count, color);
      root!.addChild(node);
      return { node, buf: new LineBuffer(count), perCharacter: lines };
    };
    state = {
      track: layer(TRACK, TRACK_LINES, TRACK_COLOR),
      wanted: layer(WANTED, WANTED_LINES, WANTED_COLOR),
      animation: layer(ANIMATION, ANIMATION_LINES, ANIMATION_COLOR),
      trails: new Map(),
      sinceScan: Infinity,
      lastTime: performance.now() / 1000,
    };
    states.set(root, state);
  }
  const owner = root, s = state;
  root.onUpdate = () => tickMotionTrails(owner, s, scene);
  return root;
}

/** Take the overlay out of `scene`. */
export function dropMotionTrails(scene: Scene): void {
  for (const root of scene.getNodesByName(MOTION_TRAILS)) {
    const state = states.get(root);
    if (state) for (const layer of [state.track, state.wanted, state.animation]) layer.node.dispose();
    states.delete(root);
    root.onUpdate = () => {};
    scene.removeNode(root);
  }
}

/** A layer's writer: line after line from vertex `first`, then what is left of its share collapsed. */
class Lines {
  private v: number;
  private readonly end: number;
  constructor(private readonly buf: LineBuffer, first: number, count: number) { this.v = first; this.end = first + count * 2; }
  line(a: ArrayLike<number>, b: ArrayLike<number>): void {
    if (this.v + 2 > this.end) return;
    this.buf.set(this.v++, a[0], a[1], a[2], 0, 1);
    this.buf.set(this.v++, b[0], b[1], b[2], 0, 1);
  }
  close(): void { while (this.v < this.end) this.buf.clear(this.v++); }
}

const _a = vec3.create(), _b = vec3.create(), _c = vec3.create();

/** A point of the model's frame (x across, z ahead, model units), lifted over its feet, into the world. */
function toWorld(out: vec3, node: ModelNode, x: number, z: number, scale: number): vec3 {
  vec3.set(out, x, LIFT / scale, z);
  return vec3.transformMat4(out, out, node.worldTransform as mat4);
}

/** A path drawn from the character's feet: its line, a facing tick at `tickAt` indices and a cross at its end. */
function drawPath(out: Lines, node: ModelNode, positions: readonly number[], directions: readonly number[], tickAt: readonly number[], scale: number): void {
  const n = Math.floor(positions.length / 2);
  if (!n) return;
  toWorld(_a, node, 0, 0, scale);
  for (let i = 0; i < n; i++) {
    toWorld(_b, node, positions[i * 2], positions[i * 2 + 1], scale);
    if (i > 0 || Math.hypot(positions[0], positions[1]) > 1e-6) out.line(_a, _b);
    vec3.copy(_a, _b);
  }
  const tick = TICK / scale;
  for (const i of tickAt) {
    if (i < 0 || i >= n) continue;
    const x = positions[i * 2], z = positions[i * 2 + 1];
    toWorld(_b, node, x, z, scale);
    toWorld(_c, node, x + directions[i * 2] * tick, z + directions[i * 2 + 1] * tick, scale);
    out.line(_b, _c);
  }
  const x = positions[(n - 1) * 2], z = positions[(n - 1) * 2 + 1], k = CROSS / scale;
  out.line(toWorld(_b, node, x - k, z - k, scale), toWorld(_c, node, x + k, z + k, scale));
  out.line(toWorld(_b, node, x - k, z + k, scale), toWorld(_c, node, x + k, z - k, scale));
}

/** One frame of the overlay. Exported for tests: `now` in seconds. */
export function tickMotionTrails(root: Node, state: TrailsState, scene: Scene, now = performance.now() / 1000): void {
  const dt = Math.min(0.25, Math.max(0, now - state.lastTime));
  state.lastTime = now;

  // Who to draw: looked for now and then (a character can start or stop matching, be spawned or removed).
  state.sinceScan += dt;
  if (state.sinceScan >= SCAN_EVERY) {
    state.sinceScan = 0;
    const found = motionMatchedModels(scene).slice(0, MAX_TRAIL_CHARACTERS);
    const next = new Map<string, Trail>();
    for (const node of found) {
      const had = state.trails.get(node.id);
      next.set(node.id, had && had.node === node && had.animator === node.animator
        ? had : { node, animator: node.animator!, track: [], sinceTrack: Infinity, marks: [], lastSearch: null });
    }
    state.trails = next;
  }

  const ready = (l: Layer) => l.buf.bind(l.node.vertexAttributes);
  const layers = [state.track, state.wanted, state.animation];
  if (!layers.every(ready)) return;
  let slot = 0;
  for (const trail of state.trails.values()) {
    if (slot >= MAX_TRAIL_CHARACTERS) break;
    const { node, animator } = trail;
    const debug = node.parent && !node.markForRemoval ? animator.motionDebug : null;
    const track = new Lines(state.track.buf, slot * state.track.perCharacter * 2, state.track.perCharacter);
    const wanted = new Lines(state.wanted.buf, slot * state.wanted.perCharacter * 2, state.wanted.perCharacter);
    const anim = new Lines(state.animation.buf, slot * state.animation.perCharacter * 2, state.animation.perCharacter);
    slot++;
    if (!debug) { track.close(); wanted.close(); anim.close(); trail.track.length = 0; trail.marks.length = 0; continue; }

    const world = node.worldTransform as mat4;
    const scale = Math.cbrt(Math.abs(mat4.determinant(world))) || 1;
    const feet = toWorld(vec3.create(), node, 0, 0, scale);

    // The track: a point every step, two seconds kept; a mark where a search switched.
    trail.sinceTrack += dt;
    if (trail.sinceTrack >= TRACK_STEP) {
      trail.sinceTrack = 0;
      trail.track.push(feet[0], feet[1], feet[2]);
      if (trail.track.length > TRACK_POINTS * 3) trail.track.splice(0, trail.track.length - TRACK_POINTS * 3);
    }
    if (debug.search !== trail.lastSearch) {
      trail.lastSearch = debug.search;
      if (debug.search?.switched) {
        trail.marks.push(feet[0], feet[1], feet[2]);
        if (trail.marks.length > SWITCH_MARKS * 3) trail.marks.splice(0, trail.marks.length - SWITCH_MARKS * 3);
      }
    }
    for (let i = 3; i < trail.track.length; i += 3) track.line(trail.track.slice(i - 3, i), trail.track.slice(i, i + 3));
    const right = vec3.transformMat4(vec3.create(), vec3.fromValues(1, 0, 0), world);
    vec3.sub(right, right, vec3.transformMat4(vec3.create(), vec3.create(), world));
    vec3.normalize(right, right);
    for (let i = 0; i < trail.marks.length; i += 3) {
      const m = trail.marks.slice(i, i + 3);
      track.line([m[0] - right[0] * TICK, m[1], m[2] - right[2] * TICK], [m[0] + right[0] * TICK, m[1], m[2] + right[2] * TICK]);
    }
    track.close();

    const paths = animator.motionTrajectories(1 / (ANIMATION_POINTS - 1));
    if (paths?.wanted) {
      drawPath(wanted, node, paths.wanted.positions, paths.wanted.directions, paths.times.map((_, i) => i), scale);
    }
    wanted.close();
    if (paths) {
      // The ticks at the same times as the wanted path's, so the two compare point for point.
      const at = paths.times.map(t => paths.animation.times.findIndex(x => x >= t - 1e-3));
      drawPath(anim, node, paths.animation.positions.slice(0, ANIMATION_POINTS * 2), paths.animation.directions, at.filter(i => i >= 0), scale);
    }
    anim.close();
  }
  // The slots nobody uses, collapsed.
  for (; slot < MAX_TRAIL_CHARACTERS; slot++) {
    for (const layer of layers) new Lines(layer.buf, slot * layer.perCharacter * 2, layer.perCharacter).close();
  }
  for (const layer of layers) if (layer.node.initialized) layer.node.model.mesh.updateVertexData(layer.buf.data);
}
