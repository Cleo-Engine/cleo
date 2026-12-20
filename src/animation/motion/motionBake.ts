import { mat4, quat, vec3 } from 'gl-matrix';
import type { Animation, Skin } from '../animatedModel';
import { humanoidRigOf } from '../animationRetarget';
import { clipDuration, mirrorClip, rootMotionNodeOf } from '../clipEdit';
import { findKey } from '../keyframes';
import { MAX_MOTION_TAGS, entryBiasAt, entrySpans, entryValueAt, inSpans, mirroredTag, motionDatabaseKey, motionDatabaseNames, motionSettings, motionTags, type MotionDatabase, type MotionDatabaseEntry, type MotionJump, type MotionSettings, type MotionTraverse } from './motionDatabase';

// ---------------------------------------------------------------------------
// Baking a motion database: every frame of every stretch it names, measured on the skeleton that plays it.
//
// Each frame gets a feature vector: where the feet are and how they and the hips move, in the character's own
// frame, and where the character will be and which way it will face a third, two thirds and a whole second on.
// The character's frame is the hips over the ground, facing the way the hips do, SMOOTHED over a few tenths of a
// second: a stride's sway is the pose's business, not the path's, and an unsmoothed path would read a walk as a
// zig-zag. Every group of features is scaled by its spread over the whole database, times its weight, so a
// centimetre of foot and a degree of heading are compared on one footing.
//
// The clips are the ones the character actually plays (retargeted onto its skeleton), so the numbers are those of
// the pose on screen. Pure: no GL, no Scene.
// ---------------------------------------------------------------------------

/** A named run of a frame's features, for the cost breakdown a debugger shows. */
export interface MotionGroup { name: string; offset: number; size: number; weight: number }

/** One stretch of one clip, as baked. */
export interface MotionRange {
    /** Index into {@link MotionTable.clips}. */
    clip: number;
    /** The stretch, in the clip's seconds. */
    start: number;
    end: number;
    /** Its first frame's index, and how many frames it has. */
    first: number;
    count: number;
    /**
     * Its tags, as a mask over {@link MotionTable.tags}: every tag any of its frames carries (its entry's, and the
     * stretch tags covering any part of it). What each frame carries is {@link MotionTable.frameTags}.
     */
    tags: number;
    /** Whether it is the mirror image of its clip. */
    mirrored: boolean;
    /** Its database, as a bit over {@link MotionTable.databaseNames}: 0 in a database of its own. */
    databases: number;
    /** The obstacle it vaults or climbs, from its database entry. */
    traverse?: MotionTraverse;
    /** The jump it makes, from its database entry. */
    jump?: MotionJump;
}

export interface MotionTable {
    key: string;
    settings: MotionSettings;
    /** Features per frame, and frames. */
    dims: number;
    frames: number;
    /** frames × dims, already centred and scaled: `(raw - mean) * scale`. */
    features: Float32Array;
    mean: Float32Array;
    scale: Float32Array;
    groups: MotionGroup[];
    /** Where the trajectory starts in a frame's features: positions (x, z per time), then directions. */
    trajectoryOffset: number;
    /** Where the path history starts (x, z per second back, furthest first); -1 without one. */
    historyOffset: number;
    /** The databases a merged set's frames come from (`mergeMotionDatabases`); empty for a database of its own. */
    databaseNames: string[];
    /** Per frame, its database as a bit over {@link databaseNames} (0 for a database of its own). */
    frameDatabases: Uint32Array;
    /** The clips frames play from: the database's, then their mirror images. */
    clips: Animation[];
    ranges: MotionRange[];
    /** Per frame: its range, its tag mask, and whether the search may jump to it. */
    frameRange: Uint32Array;
    frameTags: Uint32Array;
    searchable: Uint8Array;
    /**
     * Frames ahead of a frame a search under tags may switch to that must carry one of them too: the stretch's
     * last moments are never switched to (`searchable`), and neither are a stretch tag's.
     */
    tagTail: number;
    /** Per frame, the smoothed character frame in model space: x, z, yaw (radians, 0 faces +Z). */
    root: Float32Array;
    /**
     * Per frame, the floor the character stands on, over the floor its stretch starts on (model units): what a
     * vault or a climb lifts it by, measured from its feet. In a jump's stretch, how high its hips are over the line
     * from where they left the ground to where they come down: its flight, which the character's own jump carries.
     * 0 in every other stretch.
     */
    floor: Float32Array;
    /**
     * Per frame, the cost its entry's bias adds to the search (0 for most): positive picked less, negative more.
     * Not part of the features, so a database without biases pays nothing for them.
     */
    frameBias: Float32Array;
    /** Whether any frame has a bias: a search over a table with none skips them. */
    anyBias: boolean;
    /** Per frame, 1 inside a stretch played through once in (an entry's `playThrough`): no search switches away. */
    hold: Uint8Array;
    /** The attributes the frames carry (the database's, in order), and frames × attributes of their values. */
    attributes: string[];
    values: Float32Array;
    /** The tags a frame's mask names, bit `i` being `tags[i]`: the database's first {@link MAX_MOTION_TAGS}. */
    tags: string[];
    /** The database's tags past {@link MAX_MOTION_TAGS}: no frame carries them, and no state can search them. */
    droppedTags: string[];
    /** The node carrying the clips' travel, and the static model transform of the nodes above it. */
    rootNode: number | null;
    rootParent: mat4;
    /** Entries whose clip the character does not have. */
    missing: string[];
    /** Bounding boxes over runs of {@link BOX_SMALL} and {@link BOX_LARGE} frames, for the search. */
    boxes: MotionBoxes;
}

export interface MotionBoxes {
    smallMin: Float32Array; smallMax: Float32Array;
    largeMin: Float32Array; largeMax: Float32Array;
    /** Per box: the least bias of its frames, and per attribute the span of their values (attributes × 2: min, max). */
    smallBias: Float32Array; largeBias: Float32Array;
    smallValues: Float32Array; largeValues: Float32Array;
    /** Per box: the union of its frames' tags and databases, and whether any of them is searchable. */
    smallTags: Uint32Array; largeTags: Uint32Array;
    smallDatabases: Uint32Array; largeDatabases: Uint32Array;
    smallSearchable: Uint8Array; largeSearchable: Uint8Array;
}

export const BOX_SMALL = 16;
export const BOX_LARGE = 64;

/** Seconds over which the character's path and heading are smoothed (the whole window). */
const ROOT_SMOOTHING = 0.4;

/** Suffix naming a mirrored clip in {@link MotionTable.clips}. */
export const MIRROR_SUFFIX = ' (mirror)';

/**
 * Mirror images made, per skeleton, by the keyframes they mirror (a clip's `samplers`, which a copy of the clip
 * shares): a bake again (another clip set, a database edited) reuses them instead of mirroring every long take anew,
 * and tables baked from the same clips share one copy of each.
 */
const mirrors = new WeakMap<Skin, WeakMap<object, { from: Animation; clip: Animation }>>();
/** What of a clip its mirror image is made from besides its keyframes: a change to any of them mirrors it again. */
const MIRRORED_FROM = ['channels', 'footLocks', 'events', 'rootMotion'] as const;
function mirrorOf(base: Animation, skin: Skin): Animation {
    let bySkin = mirrors.get(skin);
    if (!bySkin) { bySkin = new WeakMap(); mirrors.set(skin, bySkin); }
    const key = (base.samplers ?? base) as object;
    let hit = bySkin.get(key);
    if (!hit || MIRRORED_FROM.some(k => (hit!.from as any)[k] !== (base as any)[k])) {
        hit = { from: base, clip: { ...packedKeys(mirrorClip(base, skin)), name: base.name + MIRROR_SUFFIX } };
        bySkin.set(key, hit);
    }
    return hit.clip.name === base.name + MIRROR_SUFFIX ? hit.clip : { ...hit.clip, name: base.name + MIRROR_SUFFIX };
}

/**
 * `clip` with its keyframes in typed arrays: values as float32 (what the animator plays them at anyway), times as
 * float64, and one times array for all the channels whose times are equal. A mirror image is the engine's alone,
 * never saved, and held while its table is: kept as plain arrays a long take's image costs twice its float32 size,
 * all of it on the JavaScript heap.
 */
function packedKeys(clip: Animation): Animation {
    if (!clip.samplers?.length) return clip;
    const times: Float64Array[] = [];
    const sameTimes = (a: Float64Array, b: ArrayLike<number>) => {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
        return true;
    };
    const samplers = clip.samplers.map(s => {
        let input = times.find(t => sameTimes(t, s.input));
        if (!input) { input = new Float64Array(s.input); times.push(input); }
        return { ...s, input: input as unknown as number[], output: new Float32Array(s.output) as unknown as number[] };
    });
    return { ...clip, samplers };
}

// ---- posing only the bones that are measured ------------------------------------------------------------------

/** A keyed channel, with the key the last sample landed on (samples mostly move forward a frame at a time). */
interface Track { input: ArrayLike<number>; output: ArrayLike<number>; step: boolean; hint: number }

interface PosedNode {
    node: number;
    /** Index of its parent in the poser's list, or -1. */
    parent: number;
    restT: vec3; restR: quat; restS: vec3;
    t: Track | null; r: Track | null; s: Track | null;
    /** No channel on it or anything above it: its world transform never changes. */
    still: boolean;
    world: mat4;
}

/** Model-space transforms of a few nodes (and the chains above them), sampled from one clip. */
class ChainPoser {
    private readonly nodes: PosedNode[] = [];
    private readonly index = new Map<number, number>();
    private readonly local = mat4.create();
    private readonly q = quat.create(); private readonly qa = quat.create(); private readonly qb = quat.create();
    private readonly t = vec3.create(); private readonly s = vec3.create();
    private si = 0; private sf = 0;

    constructor(skin: Skin, clip: Animation, wanted: number[]) {
        const parents = skin.nodeParents ?? new Map<number, number>();
        const needed = new Set<number>();
        for (const n of wanted) {
            let x: number | undefined = n;
            for (let guard = 0; x !== undefined && !needed.has(x) && guard < 512; guard++) {
                needed.add(x);
                const p = parents.get(x);
                x = p === x ? undefined : p;
            }
        }
        const depth = (n: number) => { let d = 0, x = parents.get(n); while (x !== undefined && x !== n && d < 512) { d++; x = parents.get(x); } return d; };
        const order = [...needed].sort((a, b) => depth(a) - depth(b));
        const tracks = new Map<number, { t?: Track; r?: Track; s?: Track }>();
        for (const ch of clip.channels) {
            if (!needed.has(ch.targetNodeIndex)) continue;
            const smp = clip.samplers[ch.samplerIndex];
            if (!smp?.input.length) continue;
            const track: Track = { input: smp.input, output: smp.output, step: smp.interpolation === 'STEP', hint: 0 };
            const e = tracks.get(ch.targetNodeIndex) ?? {};
            if (ch.targetPath === 'translation') e.t = track;
            else if (ch.targetPath === 'rotation') e.r = track;
            else if (ch.targetPath === 'scale') e.s = track;
            tracks.set(ch.targetNodeIndex, e);
        }
        for (const n of order) {
            const m = skin.nodeTransforms?.get(n) ?? mat4.create();
            const r = mat4.getRotation(quat.create(), m);
            const p = parents.get(n);
            const parent = p !== undefined && p !== n ? this.index.get(p) ?? -1 : -1;
            const tr = tracks.get(n);
            const keyed = !!(tr?.t || tr?.r || tr?.s);
            const node: PosedNode = {
                node: n, parent,
                restT: mat4.getTranslation(vec3.create(), m), restR: quat.normalize(r, r), restS: mat4.getScaling(vec3.create(), m),
                t: tr?.t ?? null, r: tr?.r ?? null, s: tr?.s ?? null,
                still: !keyed && (parent < 0 || this.nodes[parent].still),
                world: mat4.create(),
            };
            this.index.set(n, this.nodes.length);
            this.nodes.push(node);
            if (node.still) {
                mat4.fromRotationTranslationScale(this.local, node.restR, node.restT, node.restS);
                if (parent >= 0) mat4.multiply(node.world, this.nodes[parent].world, this.local); else mat4.copy(node.world, this.local);
            }
        }
    }

    // The segment `time` falls in (`si`) and how far through it (`sf`), without allocating.
    private segment(k: Track, time: number): void {
        const n = k.input.length;
        if (n < 2) { this.si = 0; this.sf = 0; return; }
        const i = findKey(k.input, time, k.hint);
        k.hint = i;
        const a = k.input[i], b = k.input[i + 1];
        this.si = i;
        this.sf = k.step ? (time >= b ? 1 : 0) : b > a ? Math.min(1, Math.max(0, (time - a) / (b - a))) : 0;
    }

    private vec(k: Track, time: number, out: vec3): vec3 {
        this.segment(k, time);
        const o = k.output, i = this.si * 3, j = k.input.length < 2 ? i : i + 3, f = this.sf;
        return vec3.set(out, o[i] + (o[j] - o[i]) * f, o[i + 1] + (o[j + 1] - o[i + 1]) * f, o[i + 2] + (o[j + 2] - o[i + 2]) * f);
    }

    private rot(k: Track, time: number, out: quat): quat {
        this.segment(k, time);
        const o = k.output, i = this.si * 4, j = k.input.length < 2 ? i : i + 4;
        quat.set(this.qa, o[i], o[i + 1], o[i + 2], o[i + 3]);
        quat.set(this.qb, o[j], o[j + 1], o[j + 2], o[j + 3]);
        return quat.normalize(out, quat.slerp(out, quat.normalize(this.qa, this.qa), quat.normalize(this.qb, this.qb), this.sf));
    }

    /** Pose the measured chains at `time`. */
    pose(time: number): void {
        const nodes = this.nodes;
        for (let k = 0; k < nodes.length; k++) {
            const n = nodes[k];
            if (n.still) continue;
            const t = n.t ? this.vec(n.t, time, this.t) : n.restT;
            const r = n.r ? this.rot(n.r, time, this.q) : n.restR;
            const s = n.s ? this.vec(n.s, time, this.s) : n.restS;
            mat4.fromRotationTranslationScale(this.local, r, t, s);
            if (n.parent >= 0) mat4.multiply(n.world, nodes[n.parent].world, this.local); else mat4.copy(n.world, this.local);
        }
    }

    position(node: number, out: vec3): vec3 {
        const k = this.index.get(node);
        if (k === undefined) return vec3.set(out, 0, 0, 0);
        const m = this.nodes[k].world;
        return vec3.set(out, m[12], m[13], m[14]);
    }
}

/** The static model transform of everything above `node`, from the skin's rest. Identity for a root. */
export function restParentTransform(skin: Skin, node: number): mat4 {
    const parents = skin.nodeParents ?? new Map<number, number>();
    const chain: number[] = [];
    let p = parents.get(node);
    for (let guard = 0; p !== undefined && guard < 512; guard++) { chain.push(p); const q = parents.get(p); p = q === p ? undefined : q; }
    const out = mat4.create();
    for (let i = chain.length - 1; i >= 0; i--) {
        const m = skin.nodeTransforms?.get(chain[i]);
        if (m) mat4.multiply(out, out, m);
    }
    return out;
}

// ---- smoothing --------------------------------------------------------------------------------------------------

/** A centred moving average over `half` frames either side, the window shrinking at the ends. */
function smoothed(values: Float64Array, half: number): Float64Array {
    const n = values.length;
    const out = new Float64Array(n);
    const prefix = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + values[i];
    for (let i = 0; i < n; i++) {
        const h = Math.min(half, i, n - 1 - i);
        out[i] = (prefix[i + h + 1] - prefix[i - h]) / (2 * h + 1);
    }
    return out;
}

// ---- the bake ---------------------------------------------------------------------------------------------------

/** What the bake needs that is not the database: the character's clips by name, and its skeleton. */
export interface MotionBakeSource {
    clips: ReadonlyMap<string, Animation> | ((name: string) => Animation | undefined);
    skin: Skin;
}

/**
 * Bake `db` against the character's clips and skeleton. Entries naming a clip the character does not have are
 * listed in `missing` and skipped. A skeleton with no humanoid hips and legs bakes an empty table.
 */
export function bakeMotionTable(db: MotionDatabase, source: MotionBakeSource): MotionTable {
    const settings = motionSettings(db);
    const allTags = motionTags(db);
    // A frame's tags are bits of 32: the tags past that many tag nothing (1 << 32 would alias the first tag's bit).
    const tags = allTags.slice(0, MAX_MOTION_TAGS), droppedTags = allTags.slice(MAX_MOTION_TAGS);
    const bitOf = (t: string) => { const i = tags.indexOf(t); return i >= 0 ? 1 << i : 0; };
    const skin = source.skin;
    const clipOf = typeof source.clips === 'function' ? source.clips : (n: string) => (source.clips as ReadonlyMap<string, Animation>).get(n);
    const rig = humanoidRigOf(skin);
    const hips = rig.get('hips'), legL = rig.get('upLeg.L'), legR = rig.get('upLeg.R');
    const bones = settings.bones.map(b => ({ ...b, node: rig.get(b.slot) })).filter(b => b.node !== undefined && (b.position > 0 || b.velocity > 0));
    const rate = settings.sampleRate;
    const times = settings.trajectory.times;

    // The feature layout.
    const groups: MotionGroup[] = [];
    let dims = 0;
    const add = (name: string, size: number, weight: number) => { groups.push({ name, offset: dims, size, weight }); dims += size; };
    for (const b of bones) {
        if (b.position > 0) add(`${b.slot} position`, 3, b.position);
        if (b.velocity > 0) add(`${b.slot} velocity`, 3, b.velocity);
    }
    if (settings.hipsVelocity > 0) add('hips velocity', 3, settings.hipsVelocity);
    const trajectoryOffset = dims;
    add('trajectory position', 2 * times.length, settings.trajectory.position);
    add('trajectory direction', 2 * times.length, settings.trajectory.direction);
    const history = settings.trajectory.history;
    const historyOffset = dims;
    if (history.length && settings.trajectory.historyWeight > 0) add('path history', 2 * history.length, settings.trajectory.historyWeight);
    const historyUsed = history.length && settings.trajectory.historyWeight > 0 ? history : [];
    // The databases a merged set's entries come from (mergeMotionDatabases): a frame's is a bit of `frameDatabases`.
    const databaseNames = motionDatabaseNames(db);
    const databaseBit = (name: string | undefined) => { const i = name ? databaseNames.indexOf(name) : -1; return i >= 0 ? (1 << i) >>> 0 : 0; };

    const clips: Animation[] = [];
    const ranges: MotionRange[] = [];
    const missing: string[] = [];
    const rows: {
        raw: Float32Array; root: Float32Array; floor?: Float32Array; range: number; searchable: Uint8Array; entry: MotionDatabaseEntry
        /** The entry's own tags (every frame), and its stretch tags: a bit and where it holds. */
        own: number; spanTags: [number, [number, number][]][]
    }[] = [];
    const footL = rig.get('foot.L'), footR = rig.get('foot.R');
    let frames = 0;
    let rootNode: number | null = null;

    if (hips !== undefined && legL !== undefined && legR !== undefined) {
        const mirrored = new Map<Animation, Animation>();
        const clipIndex = new Map<Animation, number>();
        const indexOf = (a: Animation) => { let i = clipIndex.get(a); if (i === undefined) { i = clips.length; clips.push(a); clipIndex.set(a, i); } return i; };
        const tail = 0.2 + settings.searchInterval;

        for (const entry of db.entries ?? []) {
            const base = clipOf(entry.clip);
            if (!base) { if (!missing.includes(entry.clip)) missing.push(entry.clip); continue; }
            const duration = clipDuration(base);
            const spans = entrySpans(entry, duration, 2 / rate);
            // A mirror image carries its tags with their sides swapped (`mirroredTag`): its walk to the left goes right.
            const tagsOf = (side: (t: string) => string) => ({
                own: (entry.tags ?? []).reduce((m, t) => m | bitOf(side(t)), 0),
                spanTags: Object.entries(entry.tagSpans ?? {})
                    .map(([t, s]) => [bitOf(side(t)), (s ?? []).map(([a, b]) => [Math.min(a, b), Math.max(a, b)] as [number, number])] as [number, [number, number][]])
                    .filter(([bit, s]) => bit !== 0 && s.length > 0),
            });
            const straight = tagsOf(t => t), flipped = entry.mirror ? tagsOf(mirroredTag) : straight;
            const variants: { clip: Animation; mirrored: boolean }[] = [{ clip: base, mirrored: false }];
            if (entry.mirror) {
                let m = mirrored.get(base);
                if (!m) { m = mirrorOf(base, skin); mirrored.set(base, m); }
                variants.push({ clip: m, mirrored: true });
            }
            for (const v of variants) {
                const { own, spanTags } = v.mirrored ? flipped : straight;
                if (rootNode === null) rootNode = rootMotionNodeOf(v.clip, skin);
                const feet = entry.traverse && footL !== undefined && footR !== undefined ? [footL, footR] : [];
                const poser = new ChainPoser(skin, v.clip, [hips, legL, legR, ...bones.map(b => b.node!), ...feet]);
                const single = !!(entry.traverse || entry.jump);
                for (const [start, end] of single ? spans.slice(0, 1) : spans) {
                    const count = Math.floor((end - start) * rate + 1e-6) + 1;
                    const rangeIndex = ranges.length;
                    // The stretch's tags: the entry's, and every stretch tag that covers any of it.
                    const tagMask = spanTags.reduce((m, [bit, s]) => (s.some(([a, b]) => a <= end && b >= start) ? m | bit : m), own);
                    ranges.push({
                        clip: indexOf(v.clip), start, end, first: frames, count, tags: tagMask, mirrored: v.mirrored, databases: databaseBit(entry.database),
                        ...(entry.traverse ? { traverse: { ...entry.traverse } } : {}), ...(entry.jump ? { jump: { ...entry.jump } } : {}),
                    });
                    const spec = { start, count, rate, end, tail };
                    const row = bakeRange(poser, spec, { hips, legL, legR, bones: bones.map(b => ({ node: b.node!, position: b.position > 0, velocity: b.velocity > 0 })), hipsVelocity: settings.hipsVelocity > 0, times, dims, trajectoryOffset, history: historyUsed, historyOffset }, rangeIndex);
                    const tagged = { ...row, entry, own, spanTags };
                    rows.push(feet.length ? { ...tagged, floor: bakeFloor(poser, feet, spec) }
                        : entry.jump ? { ...tagged, floor: bakeFlight(poser, hips, spec, entry.jump) } : tagged);
                    frames += count;
                }
            }
        }
    }

    // Gather, then centre and scale each group by its spread over the whole database.
    const features = new Float32Array(frames * dims);
    const root = new Float32Array(frames * 3);
    const floor = new Float32Array(frames);
    const frameRange = new Uint32Array(frames);
    const frameTags = new Uint32Array(frames);
    const frameDatabases = new Uint32Array(frames);
    const searchable = new Uint8Array(frames);
    const frameBias = new Float32Array(frames);
    const hold = new Uint8Array(frames);
    const attributes = settings.attributes.map(a => a.name);
    const A = attributes.length;
    const values = new Float32Array(frames * A);
    let at = 0;
    for (const row of rows) {
        const range = ranges[row.range];
        features.set(row.raw, at * dims);
        root.set(row.root, at * 3);
        if (row.floor) floor.set(row.floor, at);
        searchable.set(row.searchable, at);
        frameRange.fill(row.range, at, at + range.count);
        frameDatabases.fill(range.databases, at, at + range.count);
        // Its tags, frame by frame: the entry's own, and the stretch tags covering each frame's time.
        if (!row.spanTags.length) frameTags.fill(row.own, at, at + range.count);
        else for (let k = 0; k < range.count; k++) {
            const t = Math.min(range.end, range.start + k / rate);
            let m = row.own;
            for (const [bit, s] of row.spanTags) if (inSpans(s, t)) m |= bit;
            frameTags[at + k] = m;
        }
        // The entry's metadata, frame by frame: its bias, where it may not be switched to and where it plays through,
        // and its attributes' values (the same on its mirror image: a slope climbed mirrored is still climbed).
        const e = row.entry;
        const meta = !!(e.bias?.length || e.noEntry?.length || e.playThrough?.length || A);
        for (let k = 0; meta && k < range.count; k++) {
            const t = Math.min(range.end, range.start + k / rate), f = at + k;
            if (e.bias?.length) frameBias[f] = entryBiasAt(e, t);
            if (e.noEntry?.length && inSpans(e.noEntry, t)) searchable[f] = 0;
            if (e.playThrough?.length && inSpans(e.playThrough, t)) hold[f] = 1;
            for (let i = 0; i < A; i++) values[f * A + i] = entryValueAt(e, attributes[i], t, settings.attributes[i].default);
        }
        at += range.count;
    }
    const mean = new Float32Array(dims);
    const scale = new Float32Array(dims);
    for (const g of groups) {
        let variance = 0;
        for (let d = g.offset; d < g.offset + g.size; d++) {
            let sum = 0;
            for (let f = 0; f < frames; f++) sum += features[f * dims + d];
            const m = frames ? sum / frames : 0;
            mean[d] = m;
            let sq = 0;
            for (let f = 0; f < frames; f++) { const x = features[f * dims + d] - m; sq += x * x; }
            variance += frames ? sq / frames : 0;
        }
        const std = Math.sqrt(variance / g.size);
        const s = g.weight / (std > 1e-6 ? std : 1);
        for (let d = g.offset; d < g.offset + g.size; d++) scale[d] = s;
    }
    for (let f = 0; f < frames; f++) {
        const o = f * dims;
        for (let d = 0; d < dims; d++) features[o + d] = (features[o + d] - mean[d]) * scale[d];
    }

    return {
        key: motionDatabaseKey(db), settings, dims, frames, features, mean, scale, groups, trajectoryOffset, historyOffset: historyUsed.length ? historyOffset : -1,
        databaseNames, frameDatabases,
        clips, ranges, frameRange, frameTags, searchable, tagTail: Math.floor((0.2 + settings.searchInterval) * rate + 1e-6), root, floor, frameBias, anyBias: frameBias.some(b => b !== 0), hold, attributes, values, tags, droppedTags,
        rootNode, rootParent: rootNode !== null ? restParentTransform(skin, rootNode) : mat4.create(),
        missing, boxes: buildBoxes(features, dims, frames, frameTags, searchable, frameBias, values, A, frameDatabases),
    };
}

interface RangeSpec { start: number; count: number; rate: number; end: number; tail: number }
interface Layout {
    hips: number; legL: number; legR: number;
    bones: { node: number; position: boolean; velocity: boolean }[];
    hipsVelocity: boolean; times: number[]; dims: number; trajectoryOffset: number;
    /** Seconds back of the path history, furthest first, and where its features start. */
    history: number[]; historyOffset: number;
}

// One stretch: pose it frame by frame, smooth its path, and write its raw features. With a path history, the clip is
// posed back before the stretch starts too (as far as the clip goes), so a frame near its start knows where it came from.
function bakeRange(poser: ChainPoser, r: RangeSpec, l: Layout, range: number): { raw: Float32Array; root: Float32Array; range: number; searchable: Uint8Array } {
    const n = r.count;
    const back = l.history.length ? Math.round(l.history[0] * r.rate) : 0;
    const pre = Math.max(0, Math.min(back, Math.floor(r.start * r.rate + 1e-6)));
    const N = n + pre;
    const tracked = [l.hips, ...l.bones.map(b => b.node)];
    const pos = tracked.map(() => new Float64Array(N * 3));
    const px = new Float64Array(N), pz = new Float64Array(N), fx = new Float64Array(N), fz = new Float64Array(N);
    const a = vec3.create(), b = vec3.create(), p = vec3.create();
    for (let k = 0; k < N; k++) {
        poser.pose(Math.max(0, Math.min(r.end, r.start + (k - pre) / r.rate)));
        tracked.forEach((node, i) => { poser.position(node, p); pos[i][k * 3] = p[0]; pos[i][k * 3 + 1] = p[1]; pos[i][k * 3 + 2] = p[2]; });
        px[k] = pos[0][k * 3]; pz[k] = pos[0][k * 3 + 2];
        // Facing: up × (right hip − left hip), on the ground.
        poser.position(l.legR, a); poser.position(l.legL, b);
        const dx = a[0] - b[0], dz = a[2] - b[2];
        const len = Math.hypot(dx, dz) || 1;
        fx[k] = dz / len; fz[k] = -dx / len;
    }
    const half = Math.max(0, Math.round(ROOT_SMOOTHING * r.rate / 2));
    const sx = smoothed(px, half), sz = smoothed(pz, half);
    const sfx = smoothed(fx, half), sfz = smoothed(fz, half);
    const ext = new Float32Array(N * 3);
    for (let k = 0; k < N; k++) {
        const len = Math.hypot(sfx[k], sfz[k]) || 1;
        sfx[k] /= len; sfz[k] /= len;
        ext[k * 3] = sx[k]; ext[k * 3 + 1] = sz[k]; ext[k * 3 + 2] = Math.atan2(sfx[k], sfz[k]);
    }
    const root = ext.slice(pre * 3);

    const raw = new Float32Array(n * l.dims);
    const searchable = new Uint8Array(n);
    const steps = l.times.map(t => Math.round(t * r.rate));
    const backSteps = l.history.map(t => Math.round(t * r.rate));
    for (let k = 0; k < n; k++) {
        const K = k + pre, o = k * l.dims;
        const yaw = root[k * 3 + 2], c = Math.cos(yaw), s = Math.sin(yaw);
        const ox = root[k * 3], oz = root[k * 3 + 1];
        // Into the character's frame: x across, z ahead (the inverse of the engine's yaw turn).
        const local = (x: number, z: number): [number, number] => [x * c - z * s, x * s + z * c];
        let d = 0;
        const velocityOf = (arr: Float64Array, out: number[]) => {
            const k0 = Math.max(pre, K - 1), k1 = Math.min(N - 1, K + 1);
            const span = (k1 - k0) / r.rate || 1;
            out[0] = (arr[k1 * 3] - arr[k0 * 3]) / span; out[1] = (arr[k1 * 3 + 1] - arr[k0 * 3 + 1]) / span; out[2] = (arr[k1 * 3 + 2] - arr[k0 * 3 + 2]) / span;
        };
        const v = [0, 0, 0];
        l.bones.forEach((bone, i) => {
            const arr = pos[i + 1];
            if (bone.position) {
                const [x, z] = local(arr[K * 3] - ox, arr[K * 3 + 2] - oz);
                raw[o + d++] = x; raw[o + d++] = arr[K * 3 + 1]; raw[o + d++] = z;
            }
            if (bone.velocity) {
                velocityOf(arr, v);
                const [x, z] = local(v[0], v[2]);
                raw[o + d++] = x; raw[o + d++] = v[1]; raw[o + d++] = z;
            }
        });
        if (l.hipsVelocity) {
            velocityOf(pos[0], v);
            const [x, z] = local(v[0], v[2]);
            raw[o + d++] = x; raw[o + d++] = v[1]; raw[o + d++] = z;
        }
        const T = l.times.length;
        for (let i = 0; i < T; i++) {
            const j = Math.min(n - 1, k + steps[i]);
            const [x, z] = local(root[j * 3] - ox, root[j * 3 + 1] - oz);
            raw[o + l.trajectoryOffset + i * 2] = x;
            raw[o + l.trajectoryOffset + i * 2 + 1] = z;
            const [dx, dz] = local(Math.sin(root[j * 3 + 2]), Math.cos(root[j * 3 + 2]));
            raw[o + l.trajectoryOffset + 2 * T + i * 2] = dx;
            raw[o + l.trajectoryOffset + 2 * T + i * 2 + 1] = dz;
        }
        // Where it was: back along its own path, as far as the clip goes.
        for (let i = 0; i < backSteps.length; i++) {
            const J = Math.max(0, K - backSteps[i]);
            const [x, z] = local(ext[J * 3] - ox, ext[J * 3 + 1] - oz);
            raw[o + l.historyOffset + i * 2] = x;
            raw[o + l.historyOffset + i * 2 + 1] = z;
        }
        searchable[k] = r.end - (r.start + k / r.rate) >= r.tail ? 1 : 0;
    }
    return { raw, root, range, searchable };
}

/**
 * A vault's or a climb's floor, frame by frame: the lower foot's height over where the feet stand as the stretch
 * starts, kept at its lowest over a fifth of a second either side (a foot lifting in a stride does not raise it) and
 * then eased over a tenth. Both feet up on a ledge raise it to the ledge.
 */
function bakeFloor(poser: ChainPoser, feet: number[], r: RangeSpec): Float32Array {
    const n = r.count, raw = new Float64Array(n), p = vec3.create();
    for (let k = 0; k < n; k++) {
        poser.pose(Math.min(r.end, r.start + k / r.rate));
        let low = Infinity;
        for (const f of feet) { poser.position(f, p); low = Math.min(low, p[1]); }
        raw[k] = low;
    }
    const settle = Math.max(1, Math.round(0.3 * r.rate));
    let base = Infinity;
    for (let k = 0; k < Math.min(n, settle); k++) base = Math.min(base, raw[k]);
    const hold = Math.max(1, Math.round(0.2 * r.rate)), ease = Math.max(0, Math.round(0.1 * r.rate));
    const low = new Float64Array(n);
    for (let k = 0; k < n; k++) {
        let m = Infinity;
        for (let j = Math.max(0, k - hold); j <= Math.min(n - 1, k + hold); j++) m = Math.min(m, raw[j]);
        low[k] = Math.max(0, m - base);
    }
    const eased = smoothed(low, ease), out = new Float32Array(n);
    for (let k = 0; k < n; k++) out[k] = eased[k];
    return out;
}

/**
 * Degrees the floor under a capture rises along its travel over `[start, end]` (clip seconds): the lower foot's
 * height, held at its lowest over a fifth of a second either side (a stride's lifted foot does not count), fitted
 * against how far the hips have gone. Positive uphill. Null when the skeleton has no hips and feet, or the stretch
 * goes nowhere (a capture on the spot has no slope to read). What a database's `slope` attribute is measured with.
 */
export function measureClipSlope(clip: Animation, skin: Skin, start: number, end: number, rate = 30): number | null {
    const rig = humanoidRigOf(skin);
    const hips = rig.get('hips'), feet = [rig.get('foot.L'), rig.get('foot.R')].filter((n): n is number => n !== undefined);
    if (hips === undefined || !feet.length || !(end > start)) return null;
    const poser = new ChainPoser(skin, clip, [hips, ...feet]);
    const n = Math.max(2, Math.floor((end - start) * rate) + 1);
    const low = new Float64Array(n), along = new Float64Array(n), p = vec3.create();
    let px = 0, pz = 0, travelled = 0;
    for (let k = 0; k < n; k++) {
        poser.pose(Math.min(end, start + k / rate));
        poser.position(hips, p);
        if (k > 0) travelled += Math.hypot(p[0] - px, p[2] - pz);
        px = p[0]; pz = p[2];
        along[k] = travelled;
        let m = Infinity;
        for (const f of feet) { poser.position(f, p); m = Math.min(m, p[1]); }
        low[k] = m;
    }
    if (travelled < 1e-3) return null;
    const hold = Math.max(1, Math.round(0.2 * rate));
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let k = 0; k < n; k++) {
        let m = Infinity;
        for (let j = Math.max(0, k - hold); j <= Math.min(n - 1, k + hold); j++) m = Math.min(m, low[j]);
        sx += along[k]; sy += m; sxx += along[k] * along[k]; sxy += along[k] * m;
    }
    const den = n * sxx - sx * sx;
    if (Math.abs(den) < 1e-12) return null;
    return Math.atan((n * sxy - sx * sy) / den) * 180 / Math.PI;
}

/**
 * A jump's flight, per frame of its stretch: how high the hips are over the line from their height as it leaves the
 * ground to their height as it comes down (never below it), 0 on the ground. What the character's own jump stands in
 * for, so the pose comes down by it.
 */
function bakeFlight(poser: ChainPoser, hips: number, r: RangeSpec, jump: MotionJump): Float32Array {
    const out = new Float32Array(r.count), p = vec3.create();
    const takeoff = Math.max(r.start, Math.min(r.end, jump.takeoff)), land = Math.max(takeoff, Math.min(r.end, jump.land));
    if (land - takeoff < 1e-3) return out;
    poser.pose(takeoff); poser.position(hips, p); const y0 = p[1];
    poser.pose(land); poser.position(hips, p); const y1 = p[1];
    for (let k = 0; k < r.count; k++) {
        const t = Math.min(r.end, r.start + k / r.rate);
        if (t <= takeoff || t >= land) continue;
        poser.pose(t); poser.position(hips, p);
        out[k] = Math.max(0, p[1] - (y0 + (y1 - y0) * (t - takeoff) / (land - takeoff)));
    }
    return out;
}

/** The floor of range `rangeIndex` at clip time `time`, interpolated between frames (see {@link MotionTable.floor}). */
export function floorAt(table: MotionTable, rangeIndex: number, time: number): number {
    const r = table.ranges[rangeIndex];
    const u = Math.max(0, Math.min(r.count - 1, (time - r.start) * table.settings.sampleRate));
    const k0 = Math.floor(u), k1 = Math.min(r.count - 1, k0 + 1), f = u - k0;
    const F = table.floor;
    return F ? F[r.first + k0] + (F[r.first + k1] - F[r.first + k0]) * f : 0;
}

function buildBoxes(features: Float32Array, dims: number, frames: number, tags: Uint32Array, searchable: Uint8Array,
    bias: Float32Array, values: Float32Array, attributes: number, databases: Uint32Array): MotionBoxes {
    const make = (size: number) => {
        const count = Math.ceil(frames / size);
        const min = new Float32Array(count * dims).fill(Infinity);
        const max = new Float32Array(count * dims).fill(-Infinity);
        const boxTags = new Uint32Array(count);
        const boxDatabases = new Uint32Array(count);
        const any = new Uint8Array(count);
        const boxBias = new Float32Array(count).fill(Infinity);
        const boxValues = new Float32Array(count * attributes * 2);
        for (let b = 0; b < count; b++) for (let a = 0; a < attributes; a++) { boxValues[(b * attributes + a) * 2] = Infinity; boxValues[(b * attributes + a) * 2 + 1] = -Infinity; }
        for (let f = 0; f < frames; f++) {
            const bi = Math.floor(f / size);
            boxTags[bi] |= tags[f];
            boxDatabases[bi] |= databases[f];
            if (searchable[f]) any[bi] = 1;
            for (let d = 0; d < dims; d++) {
                const x = features[f * dims + d];
                if (x < min[bi * dims + d]) min[bi * dims + d] = x;
                if (x > max[bi * dims + d]) max[bi * dims + d] = x;
            }
            if (bias[f] < boxBias[bi]) boxBias[bi] = bias[f];
            for (let a = 0; a < attributes; a++) {
                const v = values[f * attributes + a], o = (bi * attributes + a) * 2;
                if (v < boxValues[o]) boxValues[o] = v;
                if (v > boxValues[o + 1]) boxValues[o + 1] = v;
            }
        }
        return { min, max, tags: boxTags, databases: boxDatabases, any, bias: boxBias, values: boxValues };
    };
    const s = make(BOX_SMALL), L = make(BOX_LARGE);
    return {
        smallMin: s.min, smallMax: s.max, smallTags: s.tags, smallSearchable: s.any, smallBias: s.bias, smallValues: s.values, smallDatabases: s.databases,
        largeMin: L.min, largeMax: L.max, largeTags: L.tags, largeSearchable: L.any, largeBias: L.bias, largeValues: L.values, largeDatabases: L.databases,
    };
}

/** The clip time of frame `f`. */
export function frameTime(table: MotionTable, f: number): number {
    const r = table.ranges[table.frameRange[f]];
    return Math.min(r.end, r.start + (f - r.first) / table.settings.sampleRate);
}

/**
 * The frame of range `rangeIndex` nearest clip time `time`, clamped to the range. What a playing range is at, for
 * reading its features as the current pose.
 */
export function frameAt(table: MotionTable, rangeIndex: number, time: number): number {
    const r = table.ranges[rangeIndex];
    const k = Math.round((time - r.start) * table.settings.sampleRate);
    return r.first + Math.max(0, Math.min(r.count - 1, k));
}

/**
 * The smoothed character frame of range `rangeIndex` at clip time `time` (between frames, interpolated; the yaw
 * the short way round), in model space: `out = [x, z, yaw]`.
 */
export function rootAt(table: MotionTable, rangeIndex: number, time: number, out: Float32Array | number[]): Float32Array | number[] {
    const r = table.ranges[rangeIndex];
    const u = Math.max(0, Math.min(r.count - 1, (time - r.start) * table.settings.sampleRate));
    const k0 = Math.floor(u), k1 = Math.min(r.count - 1, k0 + 1), f = u - k0;
    const a = (r.first + k0) * 3, b = (r.first + k1) * 3, R = table.root;
    out[0] = R[a] + (R[b] - R[a]) * f;
    out[1] = R[a + 1] + (R[b + 1] - R[a + 1]) * f;
    let dy = R[b + 2] - R[a + 2];
    if (dy > Math.PI) dy -= 2 * Math.PI; else if (dy < -Math.PI) dy += 2 * Math.PI;
    out[2] = R[a + 2] + dy * f;
    return out;
}
