import { mat4, quat, vec3 } from 'gl-matrix';
import type { Animation, AnimationChannel, AnimationSampler, Joint, Skin } from './animatedModel';

// ---------------------------------------------------------------------------
// BVH motion capture: a skeleton (HIERARCHY) and its frames (MOTION) in one text file.
//
// Read into exactly what an animation-only glTF reads into (GLTFLoader.loadAnimationsFromFiles): one clip
// plus its source Skin, so the import review and the retarget take a BVH like any other file. Pure: no GL,
// no Scene, no editor.
//
// The skeleton's REST is its zero pose: every OFFSET with no rotation. That is the pose BVH's rotations are
// relative to, so it is the bind the retarget measures the motion against, and each joint gets a real
// inverse bind matrix from it. Without one the retarget has nothing to bridge a non-root bone against and
// copies its curve through raw, which only works between identical rigs.
// ---------------------------------------------------------------------------

/** One channel of a joint: a translation or a rotation about one axis. */
interface BvhChannel { position: boolean; axis: 0 | 1 | 2 }

interface BvhNode {
    name: string;
    /** Index into the node list, or -1 for a root. */
    parent: number;
    offset: vec3;
    channels: BvhChannel[];
    /** An `End Site`: a leaf with an offset and no channels, which gives the last bone its length. */
    endSite: boolean;
}

export interface BvhParseResult {
    animations: Animation[];
    skin: Skin;
}

const AXIS_OF: Record<string, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };

/** Thrown for text that is not a readable BVH. */
export class BvhParseError extends Error {
    constructor(message: string) { super(message); this.name = 'BvhParseError'; }
}

/** True when `text` starts like a BVH file (its first word is HIERARCHY). */
export function looksLikeBvh(text: string): boolean {
    return /^\s*HIERARCHY\b/i.test(text.slice(0, 256));
}

/**
 * Parse a BVH file into a clip named `name` and its source skeleton.
 *
 * Node indices follow the file's declaration order, which is also the order of the MOTION columns. An `End
 * Site` becomes a leaf node named after its parent (`<parent>_end`); it is not a joint and carries no curve.
 */
export function parseBvh(text: string, name = 'Take'): BvhParseResult {
    const lines = text.split(/\r?\n/);
    const nodes: BvhNode[] = [];
    const stack: number[] = [];
    let pendingOpen = -1;
    let sawHierarchy = false;
    let line = 0;

    for (; line < lines.length; line++) {
        const raw = lines[line].trim();
        if (!raw) continue;
        const words = raw.split(/\s+/);
        const keyword = words[0].toUpperCase();

        if (keyword === 'HIERARCHY') { sawHierarchy = true; continue; }
        if (!sawHierarchy) throw new BvhParseError('No HIERARCHY section');

        if (keyword === 'ROOT' || keyword === 'JOINT' || keyword === 'END') {
            const end = keyword === 'END';
            const parent = stack.length ? stack[stack.length - 1] : -1;
            if (!end && keyword === 'JOINT' && parent < 0) throw new BvhParseError(`JOINT outside any ROOT (line ${line + 1})`);
            if (end && parent < 0) throw new BvhParseError(`End Site outside any joint (line ${line + 1})`);
            // A name is the rest of the line, so one with spaces survives; a `{` on the same line opens it.
            let label = end ? '' : raw.slice(words[0].length).trim();
            const opensHere = raw.endsWith('{');
            if (opensHere && !end) label = label.slice(0, -1).trim();
            const nodeName = end ? `${nodes[parent].name}_end` : (label || `joint${nodes.length}`);
            nodes.push({ name: nodeName, parent, offset: vec3.create(), channels: [], endSite: end });
            if (opensHere) stack.push(nodes.length - 1);
            else pendingOpen = nodes.length - 1;
            continue;
        }
        if (raw === '{') {
            if (pendingOpen < 0) throw new BvhParseError(`Unexpected "{" (line ${line + 1})`);
            stack.push(pendingOpen);
            pendingOpen = -1;
            continue;
        }
        if (raw === '}') {
            if (!stack.length) throw new BvhParseError(`Unbalanced "}" (line ${line + 1})`);
            stack.pop();
            continue;
        }
        if (keyword === 'OFFSET') {
            const node = nodes[stack[stack.length - 1]];
            if (!node) throw new BvhParseError(`OFFSET outside a joint (line ${line + 1})`);
            vec3.set(node.offset, num(words[1]), num(words[2]), num(words[3]));
            continue;
        }
        if (keyword === 'CHANNELS') {
            const node = nodes[stack[stack.length - 1]];
            if (!node) throw new BvhParseError(`CHANNELS outside a joint (line ${line + 1})`);
            const count = parseInt(words[1], 10);
            const names = words.slice(2, 2 + count);
            if (!(count >= 0) || names.length !== count) throw new BvhParseError(`CHANNELS count does not match its list (line ${line + 1})`);
            node.channels = names.map(channelOf);
            continue;
        }
        if (keyword === 'MOTION') { line++; break; }
        throw new BvhParseError(`Unknown keyword "${words[0]}" (line ${line + 1})`);
    }

    if (!nodes.length) throw new BvhParseError('The hierarchy has no joints');
    if (stack.length) throw new BvhParseError('The hierarchy is not closed');

    // ---- MOTION: a frame count, a frame time, then every channel of every frame, in declaration order.
    let frames = -1;
    let frameTime = -1;
    for (; line < lines.length && (frames < 0 || frameTime < 0); line++) {
        const raw = lines[line].trim();
        if (!raw) continue;
        const f = raw.match(/^Frames:\s*(\d+)/i);
        if (f) { frames = parseInt(f[1], 10); continue; }
        const t = raw.match(/^Frame\s+Time:\s*([-+0-9.eE]+)/i);
        if (t) { frameTime = parseFloat(t[1]); continue; }
        throw new BvhParseError(`Expected "Frames:" and "Frame Time:" (line ${line + 1})`);
    }
    if (!(frameTime > 0)) throw new BvhParseError('Missing or invalid "Frame Time:"');

    const channelCount = nodes.reduce((n, node) => n + node.channels.length, 0);
    const values = readNumbers(lines, line);
    // A file cut short keeps the frames it has in full.
    const available = channelCount > 0 ? Math.floor(values.length / channelCount) : 0;
    const frameCount = Math.max(0, frames < 0 ? available : Math.min(frames, available));

    return build(nodes, values, channelCount, frameCount, frameTime, name);
}

function num(s: string | undefined): number {
    const v = Number(s);
    if (!Number.isFinite(v)) throw new BvhParseError(`Not a number: "${s}"`);
    return v;
}

function channelOf(label: string): BvhChannel {
    const m = label.toLowerCase().match(/^([xyz])(position|rotation)$/);
    if (!m) throw new BvhParseError(`Unknown channel "${label}"`);
    return { position: m[2] === 'position', axis: AXIS_OF[m[1]] };
}

// Every number after `from`, without building one giant string.
function readNumbers(lines: string[], from: number): Float64Array {
    let count = 0;
    for (let i = from; i < lines.length; i++) {
        const raw = lines[i].trim();
        if (raw) count += raw.split(/\s+/).length;
    }
    const out = new Float64Array(count);
    let k = 0;
    for (let i = from; i < lines.length; i++) {
        const raw = lines[i].trim();
        if (!raw) continue;
        for (const w of raw.split(/\s+/)) {
            const v = Number(w);
            if (!Number.isFinite(v)) throw new BvhParseError(`Not a number in the motion data (line ${i + 1}): "${w}"`);
            out[k++] = v;
        }
    }
    return out;
}

function build(nodes: BvhNode[], values: Float64Array, channelCount: number, frameCount: number, frameTime: number, name: string): BvhParseResult {
    const nodeParents = new Map<number, number>();
    const nodeNames = new Map<number, string>();
    const nodeTransforms = new Map<number, mat4>();

    const rest = nodes.map(n => vec3.clone(n.offset));
    // A root whose OFFSET is zero carries its whole placement in its position channels, which leaves the
    // retarget no rest height to scale the hips travel by. Its rest is put where it stands in the zero pose
    // instead: straight up, as high as the lowest point of the skeleton below it (the feet).
    const restPos = restPositions(nodes);
    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.parent >= 0 || n.endSite || vec3.length(n.offset) > 1e-6) continue;
        let lowest = 0;
        for (let k = 0; k < nodes.length; k++) if (rootOf(nodes, k) === i) lowest = Math.min(lowest, restPos[k][1]);
        if (lowest < 0) vec3.set(rest[i], 0, -lowest, 0);
    }

    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        nodeNames.set(i, n.name);
        if (n.parent >= 0) nodeParents.set(i, n.parent);
        nodeTransforms.set(i, mat4.fromTranslation(mat4.create(), rest[i]));
    }

    // World rest (pure translations, since the zero pose has no rotation) and the bind it gives each joint.
    const world: vec3[] = [];
    for (let i = 0; i < nodes.length; i++) {
        const p = nodes[i].parent;
        world[i] = p >= 0 ? vec3.add(vec3.create(), world[p], rest[i]) : vec3.clone(rest[i]);
    }
    const joints: Joint[] = [];
    for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].endSite) continue;
        const bind = mat4.fromTranslation(mat4.create(), world[i]);
        joints.push({
            nodeIndex: i,
            inverseBindMatrix: mat4.invert(mat4.create(), bind) ?? mat4.create(),
            ...(nodes[i].parent >= 0 ? { parentIndex: nodes[i].parent } : {}),
        });
    }

    // ---- curves: a rotation per joint with rotation channels, a translation per joint with position ones.
    const times: number[] = [];
    for (let f = 0; f < frameCount; f++) times.push(f * frameTime);

    const samplers: AnimationSampler[] = [];
    const channels: AnimationChannel[] = [];
    const q = quat.create();
    let column = 0;
    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const first = column;
        column += n.channels.length;
        if (!n.channels.length) continue;
        const hasRot = n.channels.some(c => !c.position);
        const hasPos = n.channels.some(c => c.position);

        if (hasRot) {
            const out = new Array<number>(frameCount * 4);
            for (let f = 0; f < frameCount; f++) {
                const base = f * channelCount + first;
                quat.identity(q);
                // In the order the channels are listed: `Zrotation Xrotation Yrotation` is Rz·Rx·Ry.
                for (let c = 0; c < n.channels.length; c++) {
                    const ch = n.channels[c];
                    if (ch.position) continue;
                    const rad = values[base + c] * Math.PI / 180;
                    if (ch.axis === 0) quat.rotateX(q, q, rad);
                    else if (ch.axis === 1) quat.rotateY(q, q, rad);
                    else quat.rotateZ(q, q, rad);
                }
                quat.normalize(q, q);
                // Keep consecutive keys in one hemisphere, so a lerp between them never takes the long way.
                if (f > 0 && q[0] * out[(f - 1) * 4] + q[1] * out[(f - 1) * 4 + 1] + q[2] * out[(f - 1) * 4 + 2] + q[3] * out[(f - 1) * 4 + 3] < 0) {
                    quat.scale(q, q, -1);
                }
                out[f * 4] = q[0]; out[f * 4 + 1] = q[1]; out[f * 4 + 2] = q[2]; out[f * 4 + 3] = q[3];
            }
            channels.push({ samplerIndex: samplers.length, targetNodeIndex: i, targetPath: 'rotation' });
            samplers.push({ input: times.slice(), output: out, interpolation: 'LINEAR' });
        }

        if (hasPos) {
            // Position channels REPLACE the offset on the axes they name; an axis they leave out keeps it.
            const out = new Array<number>(frameCount * 3);
            for (let f = 0; f < frameCount; f++) {
                const base = f * channelCount + first;
                let x = n.offset[0], y = n.offset[1], z = n.offset[2];
                for (let c = 0; c < n.channels.length; c++) {
                    const ch = n.channels[c];
                    if (!ch.position) continue;
                    const v = values[base + c];
                    if (ch.axis === 0) x = v; else if (ch.axis === 1) y = v; else z = v;
                }
                out[f * 3] = x; out[f * 3 + 1] = y; out[f * 3 + 2] = z;
            }
            channels.push({ samplerIndex: samplers.length, targetNodeIndex: i, targetPath: 'translation' });
            samplers.push({ input: times.slice(), output: out, interpolation: 'LINEAR' });
        }
    }

    const roots = nodes.map((n, i) => (n.parent < 0 && !n.endSite ? i : -1)).filter(i => i >= 0);
    const skin: Skin = {
        name,
        joints,
        ...(roots.length ? { skeleton: roots[0] } : {}),
        nodeParents,
        nodeTransforms,
        nodeNames,
    };
    return { animations: [{ name, samplers, channels }], skin };
}

// Every node's position in the zero pose, relative to its own root.
function restPositions(nodes: BvhNode[]): vec3[] {
    const out: vec3[] = [];
    for (let i = 0; i < nodes.length; i++) {
        const p = nodes[i].parent;
        out[i] = p >= 0 ? vec3.add(vec3.create(), out[p], nodes[i].offset) : vec3.create();
    }
    return out;
}

function rootOf(nodes: BvhNode[], i: number): number {
    let n = i;
    for (let guard = 0; nodes[n].parent >= 0 && guard < nodes.length; guard++) n = nodes[n].parent;
    return n;
}
