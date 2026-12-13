/**
 * An FBX's blend shapes as the engine names and animates them: read from the binary FBX itself, because the
 * assimp route (FBX -> glTF2 -> the glTF reader) keeps each shape's deltas but drops its NAME, its default
 * weight and its animation (probed: the glTF2 export writes unnamed targets and no weights channels).
 *
 * The graph: a mesh `Geometry` <- `Deformer::BlendShape` <- `Deformer::BlendShapeChannel` (the name, a
 * `DeformPercent` 0..100, `FullWeights` for in-between shapes) <- `Geometry::Shape` (one per in-between);
 * the geometry hangs off a `Model` (the node name assimp keeps). A channel's animation is an
 * `AnimationCurveNode` on its `DeformPercent`, whose `AnimationCurve` holds KeyTime (FBX ticks) and
 * KeyValueFloat (percent), in an `AnimationLayer` of an `AnimationStack` (the take: assimp's clip name).
 *
 * Assimp makes one morph target per shape, channel by channel in connection order, which is the order this
 * reader lists them in; {@link applyFbxBlendShapes} names the glTF's targets by that order after checking the
 * counts, and leaves a mesh it cannot match alone.
 *
 * The DELTAS assimp writes cannot be trusted either: on a head with 175 shapes every one of its targets
 * came out as the same array, sized for the mesh before its export unwelded it, so a slider exploded the face. So
 * each `Shape`'s own `Indexes` (control points) and `Vertices` (their offsets) are read here too, and
 * {@link fbxMorphTargetsFor} carries them onto the converted vertices, matched to control points by position.
 */
import { child, decodeFbxArray, idOf, objectName, propertiesOf, readFbxRecords, type FbxArrayProp, type FbxNode } from './fbxEmbedded';
import { uniqueMorphNames, type MorphTargets } from '../../animation/morphTargets';
import type { Animation, AnimationCurve } from '../../animation/animatedModel';
import type { GltfParseResult } from './gltfLoader';

/** FBX time units per second. */
export const FBX_TICKS_PER_SECOND = 46186158000;

/** One `Shape`: the control points it moves and by how much, in the mesh geometry's space. */
export interface FbxShapeDeltas {
    /** Control point indices. */
    indexes: Int32Array;
    /** Their offsets, xyz, one per index. */
    deltas: Float32Array;
}

export interface FbxBlendShapeChannel {
    /** The channel's name, a `BlendShape.` prefix removed: the morph's name. */
    name: string;
    /** Its default weight, 0..1 (`DeformPercent` / 100). */
    weight: number;
    /** One per shape: the weight (0..1) at which that shape is reached; one shape at 1 when there are no in-betweens. */
    fullWeights: number[];
    /** The shapes' own deltas, one per entry of `fullWeights`, when the file has them. */
    shapes?: FbxShapeDeltas[];
}

export interface FbxBlendShapeMesh {
    /** The Model the mesh geometry hangs off (the node name assimp keeps), and the geometry's own name. */
    model: string;
    geometry: string;
    channels: FbxBlendShapeChannel[];
    /** The geometry's control points, xyz: what a converted vertex is matched to. */
    controlPoints?: Float32Array;
    /** Its `PolygonVertexIndex` (a polygon's last index stored as `~index`): which control points share a face. */
    polygons?: Int32Array;
}

export interface FbxBlendShapeTake {
    /** The take (AnimationStack) name: assimp names its clip after it. */
    name: string;
    curves: AnimationCurve[];
}

export interface FbxBlendShapeInfo {
    meshes: FbxBlendShapeMesh[];
    takes: FbxBlendShapeTake[];
}

/** The morph names a channel makes, one per shape: the final shape is the channel's name, in-betweens `name@50`. */
export function channelMorphNames(channel: FbxBlendShapeChannel): string[] {
    const n = channel.fullWeights.length;
    return channel.fullWeights.map((w, i) => (i === n - 1 ? channel.name : `${channel.name}@${Math.round(w * 100)}`));
}

/** Read the blend shapes of a binary FBX, or null when it has none (or is not a binary FBX). */
export async function readFbxBlendShapes(bytes: Uint8Array): Promise<FbxBlendShapeInfo | null> {
    const top = readFbxRecords(bytes, ['Objects', 'Connections'], true);
    const objects = top?.find(n => n.name === 'Objects');
    const connections = top?.find(n => n.name === 'Connections');
    if (!objects || !connections) return null;

    const byId = new Map<string, FbxNode>();
    for (const o of objects.children) byId.set(idOf(o.props[0]), o);
    const classOf = (o: FbxNode | undefined) => (o && typeof o.props[2] === 'string' ? o.props[2] : '');

    // Connections in file order: child -> parents, parent -> children (with the property for OP links).
    const parents = new Map<string, { id: string; prop?: string }[]>();
    const children = new Map<string, { id: string; prop?: string }[]>();
    for (const c of connections.children) {
        if (c.name !== 'C') continue;
        const from = idOf(c.props[1]), to = idOf(c.props[2]);
        const prop = typeof c.props[3] === 'string' ? c.props[3] : undefined;
        (parents.get(from) ?? parents.set(from, []).get(from)!).push({ id: to, prop });
        (children.get(to) ?? children.set(to, []).get(to)!).push({ id: from, prop });
    }
    const childrenOf = (id: string, kind: string, cls?: string) =>
        (children.get(id) ?? []).map(l => ({ ...l, node: byId.get(l.id) }))
            .filter(l => l.node?.name === kind && (cls === undefined || classOf(l.node) === cls));
    const parentsOf = (id: string, kind: string, cls?: string) =>
        (parents.get(id) ?? []).map(l => ({ ...l, node: byId.get(l.id) }))
            .filter(l => l.node?.name === kind && (cls === undefined || classOf(l.node) === cls));

    const arrayOf = async (node: FbxNode | undefined, name: string): Promise<number[] | null> => {
        const prop = node ? child(node, name)?.props[0] : undefined;
        return prop && typeof prop === 'object' && 'kind' in prop ? decodeFbxArray(prop as FbxArrayProp) : null;
    };

    // Meshes and their channels.
    const meshes: FbxBlendShapeMesh[] = [];
    const channelNames = new Map<string, string>();
    for (const geometry of objects.children) {
        if (geometry.name !== 'Geometry' || classOf(geometry) !== 'Mesh') continue;
        const gid = idOf(geometry.props[0]);
        const channels: FbxBlendShapeChannel[] = [];
        for (const blend of childrenOf(gid, 'Deformer', 'BlendShape')) {
            const prefix = objectName(blend.node!.props[1]);
            for (const ch of childrenOf(blend.id, 'Deformer', 'BlendShapeChannel')) {
                const node = ch.node!;
                const raw = objectName(node.props[1]);
                const name = raw.startsWith(`${prefix}.`) && raw.length > prefix.length + 1 ? raw.slice(prefix.length + 1) : raw;
                const props = propertiesOf(node);
                const percent = typeof props.DeformPercent === 'number' ? props.DeformPercent : 0;
                const shapeNodes = childrenOf(ch.id, 'Geometry', 'Shape');
                const shapes = shapeNodes.length || 1;
                const full = child(node, 'FullWeights')?.props[0];
                let fullWeights = full && typeof full === 'object' && 'kind' in full
                    ? (await decodeFbxArray(full as FbxArrayProp)).map(w => w / 100) : [];
                if (fullWeights.length !== shapes) fullWeights = Array.from({ length: shapes }, (_, i) => (i + 1) / shapes);
                const deltas: FbxShapeDeltas[] = [];
                for (const shape of shapeNodes) {
                    const indexes = await arrayOf(shape.node, 'Indexes'), offsets = await arrayOf(shape.node, 'Vertices');
                    if (!indexes || !offsets || offsets.length < indexes.length * 3) { deltas.length = 0; break; }
                    deltas.push({ indexes: Int32Array.from(indexes), deltas: Float32Array.from(offsets.slice(0, indexes.length * 3)) });
                }
                channels.push({ name: name || 'Morph', weight: percent / 100, fullWeights,
                                ...(deltas.length === shapeNodes.length && deltas.length ? { shapes: deltas } : {}) });
                channelNames.set(ch.id, name || 'Morph');
            }
        }
        if (!channels.length) continue;
        const model = parentsOf(gid, 'Model')[0]?.node;
        const points = await arrayOf(geometry, 'Vertices'), polygons = await arrayOf(geometry, 'PolygonVertexIndex');
        meshes.push({
            model: model ? objectName(model.props[1]) : '', geometry: objectName(geometry.props[1]), channels,
            ...(points ? { controlPoints: Float32Array.from(points) } : {}),
            ...(polygons ? { polygons: Int32Array.from(polygons) } : {}),
        });
    }
    if (!meshes.length) return null;

    // Takes: each stack's DeformPercent curves on the channels, in seconds from the take's start, 0..1.
    const takes: FbxBlendShapeTake[] = [];
    for (const stack of objects.children) {
        if (stack.name !== 'AnimationStack') continue;
        const sid = idOf(stack.props[0]);
        const start = Number(propertiesOf(stack).LocalStart ?? 0) / FBX_TICKS_PER_SECOND;
        const curves: AnimationCurve[] = [];
        const named = new Set<string>();
        for (const layer of childrenOf(sid, 'AnimationLayer')) {
            for (const curveNode of childrenOf(layer.id, 'AnimationCurveNode')) {
                const target = (parents.get(curveNode.id) ?? []).find(p => channelNames.has(p.id) && (!p.prop || /DeformPercent/i.test(p.prop)));
                if (!target) continue;
                const name = channelNames.get(target.id)!;
                const curve = childrenOf(curveNode.id, 'AnimationCurve')[0]?.node;
                if (!curve || named.has(name)) continue;
                const times = child(curve, 'KeyTime')?.props[0], values = child(curve, 'KeyValueFloat')?.props[0];
                if (!times || typeof times !== 'object' || !values || typeof values !== 'object') continue;
                const t = await decodeFbxArray(times as FbxArrayProp), v = await decodeFbxArray(values as FbxArrayProp);
                const n = Math.min(t.length, v.length);
                if (!n) continue;
                named.add(name);
                curves.push({
                    name,
                    input: t.slice(0, n).map(x => Math.max(0, x / FBX_TICKS_PER_SECOND - start)),
                    output: v.slice(0, n).map(x => x / 100),
                    interpolation: 'LINEAR',
                });
            }
        }
        if (curves.length) takes.push({ name: objectName(stack.props[1]), curves });
    }
    return { meshes, takes };
}

/** Morph names in the order assimp makes targets for a mesh. */
function orderedNames(mesh: FbxBlendShapeMesh): string[] {
    return uniqueMorphNames(mesh.channels.flatMap(channelMorphNames));
}

/**
 * Name the parse's morph targets after the FBX's channels and give them the channels' default weights, then put
 * each take's curves on the clip assimp made for it (by the take's name; the only clip when there is one) or on a
 * clip of curves alone. A mesh is matched to an FBX mesh by its node name, else by being the only candidate with
 * that many targets; one whose target count does not match keeps the names it has. Returns how many meshes were
 * named.
 */
export function applyFbxBlendShapes(parsed: GltfParseResult, info: FbxBlendShapeInfo): number {
    let named = 0;
    for (const d of parsed.meshes) {
        const morph = d.morph;
        if (!morph) continue;
        const count = morph.targets.names.length;
        const fits = info.meshes.filter(m => orderedNames(m).length === count);
        const byName = fits.filter(m => m.model && (d.name === m.model || d.name.startsWith(`${m.model}_`) || d.name === m.geometry));
        const match = byName[0] ?? (fits.length === 1 ? fits[0] : undefined)
            ?? (fits.length > 1 && fits.every(m => orderedNames(m).join('\u0000') === orderedNames(fits[0]).join('\u0000')) ? fits[0] : undefined);
        if (!match) continue;
        const names = orderedNames(match);
        const defaults: Record<string, number> = {};
        for (const ch of match.channels) if (ch.weight !== 0) defaults[ch.name] = ch.weight;
        d.morph = { targets: { ...morph.targets, names }, defaults: { ...morph.defaults, ...defaults } };
        named++;
    }
    applyFbxTakes(parsed.animations, info.takes);
    return named;
}

/**
 * An FBX's morphs made right on its converted parse, in place: each mesh's deltas rebuilt from the file's own
 * shapes (the ones the conversion writes are not the shapes: a head's 175 targets came out as one array, sized
 * for the mesh before it was unwelded), then their names, default weights and animation. A mesh none of whose
 * vertices any shape moves (a body split from its head) loses its morphs. Returns what could not be matched,
 * for the caller to report: meshes whose deltas stay as converted, and how many of the meshes with morphs
 * were named.
 */
export function applyFbxMorphs(parsed: GltfParseResult, shapes: FbxBlendShapeInfo): { unmatched: number; named: number; withMorphs: number } {
    let unmatched = 0;
    for (const d of parsed.meshes) {
        if (!d.morph) continue;
        const source = fbxMeshFor(d.name, shapes);
        const rebuilt = source ? fbxMorphTargetsFor(source, d.geometry.positions, d.geometry.indices ?? null) : null;
        if (!rebuilt) { unmatched++; continue; }
        if (rebuilt.targets.vertices.length === 0) { d.morph = undefined; continue; }
        d.morph = { targets: rebuilt.targets, defaults: d.morph.defaults };
    }
    const named = applyFbxBlendShapes(parsed, shapes);
    return { unmatched, named, withMorphs: parsed.meshes.filter(m => m.morph).length };
}

/**
 * Put each take's morph curves on the clip made for it (by the take's name; the only clip when there is one take
 * and one clip), or on a new clip of curves alone. In place.
 */
export function applyFbxTakes(animations: Animation[], takes: readonly FbxBlendShapeTake[]): void {
    for (const take of takes) {
        const clip = animations.find(a => a.name === take.name || a.name.endsWith(`|${take.name}`))
            ?? (animations.length === 1 && takes.length === 1 ? animations[0] : undefined);
        if (clip) {
            const have = new Set((clip.curves ?? []).map(c => c.name));
            clip.curves = [...(clip.curves ?? []), ...take.curves.filter(c => !have.has(c.name))];
        } else {
            animations.push({ name: take.name || 'Morphs', samplers: [], channels: [], curves: take.curves });
        }
    }
}

/**
 * The FBX mesh a converted mesh came from: by its node name (assimp keeps the Model's name, suffixing the parts a
 * multi-material mesh splits into), else the file's only mesh with blend shapes.
 */
export function fbxMeshFor(name: string, info: FbxBlendShapeInfo): FbxBlendShapeMesh | undefined {
    const byName = info.meshes.find(m => m.model && (name === m.model || name.startsWith(`${m.model}_`) || name === m.geometry));
    return byName ?? (info.meshes.length === 1 ? info.meshes[0] : undefined);
}

/** Below this share of a converted mesh's vertices found among the control points, the match is not trusted. */
const MIN_MATCHED = 0.95;

/**
 * `mesh`'s blend shapes as morph targets of a CONVERTED mesh (`positions`, xyz; `indices`, triangles): each
 * converted vertex is matched to the control point at its position (a converted vertex is a copy of one, so the
 * floats are equal), and takes that control point's offset in every shape. Where several control points share a
 * position (a seam, lips that touch), the one sharing a polygon with the triangle's other corners is taken. A mesh
 * whose positions do not match (a geometric transform baked in) is tried mirrored in x, then given up: null.
 * Names as {@link channelMorphNames}; normal deltas are left for the import to derive.
 */
export function fbxMorphTargetsFor(mesh: FbxBlendShapeMesh, positions: ArrayLike<number>,
                                   indices: ArrayLike<number> | null): { targets: MorphTargets; mirrored: boolean } | null {
    const points = mesh.controlPoints;
    if (!points || !mesh.channels.every(c => c.shapes?.length === c.fullWeights.length)) return null;
    const vertexCount = Math.floor(positions.length / 3);
    if (!vertexCount) return null;

    for (const mirrored of [false, true]) {
        const pointOf = matchControlPoints(points, mesh.polygons ?? null, positions, indices, mirrored);
        let matched = 0;
        for (let v = 0; v < vertexCount; v++) if (pointOf[v] >= 0) matched++;
        if (matched < vertexCount * MIN_MATCHED) continue;
        return { targets: buildTargets(mesh, pointOf, points.length / 3, mirrored), mirrored };
    }
    return null;
}

/** Per converted vertex, its control point (-1: none at that position). */
function matchControlPoints(points: Float32Array, polygons: Int32Array | null, positions: ArrayLike<number>,
                            indices: ArrayLike<number> | null, mirrored: boolean): Int32Array {
    const sign = mirrored ? -1 : 1;
    const key = (x: number, y: number, z: number) => `${Math.fround(x)},${Math.fround(y)},${Math.fround(z)}`;
    const at = new Map<string, number[]>();
    for (let c = 0; c * 3 + 2 < points.length; c++) {
        const k = key(sign * points[c * 3], points[c * 3 + 1], points[c * 3 + 2]);
        const list = at.get(k);
        if (list) list.push(c); else at.set(k, [c]);
    }
    const vertexCount = Math.floor(positions.length / 3);
    const candidates: (number[] | undefined)[] = new Array(vertexCount);
    for (let v = 0; v < vertexCount; v++) candidates[v] = at.get(key(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]));

    // Which polygons each control point is a corner of, for telling apart control points that share a position.
    let polysOf: ((c: number) => readonly number[]) | null = null;
    if (polygons) {
        const lists = new Map<number, number[]>();
        let poly = 0;
        for (let i = 0; i < polygons.length; i++) {
            const raw = polygons[i], c = raw < 0 ? ~raw : raw;
            const list = lists.get(c);
            if (list) { if (list[list.length - 1] !== poly) list.push(poly); } else lists.set(c, [poly]);
            if (raw < 0) poly++;
        }
        polysOf = c => lists.get(c) ?? [];
    }
    const share = (a: number, b: number): boolean => {
        if (!polysOf) return false;
        const pa = polysOf(a), pb = polysOf(b);
        for (const x of pa) if (pb.includes(x)) return true;
        return false;
    };

    // The first triangle each vertex is a corner of (the converted meshes are unwelded: a vertex is in one).
    const triangleOf = new Int32Array(vertexCount).fill(-1);
    const corners = indices ? indices.length - (indices.length % 3) : 0;
    for (let i = 0; i < corners; i++) { const v = indices![i]; if (v < vertexCount && triangleOf[v] < 0) triangleOf[v] = i - (i % 3); }

    const out = new Int32Array(vertexCount).fill(-1);
    for (let v = 0; v < vertexCount; v++) {
        const list = candidates[v];
        if (!list) continue;
        out[v] = list[0];
        if (list.length === 1 || !indices || !polysOf) continue;
        // The control point among `list` that shares a polygon with the candidates of both other corners.
        const t = triangleOf[v];
        if (t < 0) continue;
        const others = [indices[t], indices[t + 1], indices[t + 2]].filter(x => x !== v);
        const pick = list.find(c => others.every(o => (candidates[o] ?? []).some(oc => share(c, oc))));
        if (pick !== undefined) out[v] = pick;
    }
    return out;
}

/** The morph targets, one per shape in file order, from each control point's offsets onto its converted vertices. */
function buildTargets(mesh: FbxBlendShapeMesh, pointOf: Int32Array, pointCount: number, mirrored: boolean): MorphTargets {
    // Converted vertices per control point (CSR).
    const start = new Uint32Array(pointCount + 1);
    for (const c of pointOf) if (c >= 0 && c < pointCount) start[c + 1]++;
    for (let c = 0; c < pointCount; c++) start[c + 1] += start[c];
    const fill = start.slice(0, pointCount);
    const verts = new Uint32Array(start[pointCount]);
    for (let v = 0; v < pointOf.length; v++) { const c = pointOf[v]; if (c >= 0 && c < pointCount) verts[fill[c]++] = v; }

    // Exporters list nearly every control point in every shape, most moved by float noise (one head's jaw-open
    // listed 9,803 of 10,302 vertices, the body's 5,359 at 0.00 cm): an offset under a hundred-thousandth
    // of the mesh's size moves nothing and is left out.
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    const points = mesh.controlPoints!;
    for (let i = 0; i + 2 < points.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], points[i + a]); hi[a] = Math.max(hi[a], points[i + a]); }
    const epsilon = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 0) * 1e-5;

    const names: string[] = [];
    const offsets: number[] = [0];
    const vertices: number[] = [];
    const deltas: number[] = [];
    const sign = mirrored ? -1 : 1;
    for (const channel of mesh.channels) {
        const shapeNames = channelMorphNames(channel);
        channel.shapes!.forEach((shape, s) => {
            names.push(shapeNames[s]);
            const entries: [number, number, number, number][] = [];
            for (let i = 0; i < shape.indexes.length; i++) {
                const c = shape.indexes[i];
                if (c < 0 || c >= pointCount) continue;
                const dx = sign * shape.deltas[i * 3], dy = shape.deltas[i * 3 + 1], dz = shape.deltas[i * 3 + 2];
                if (Math.abs(dx) <= epsilon && Math.abs(dy) <= epsilon && Math.abs(dz) <= epsilon) continue;
                for (let k = start[c]; k < start[c + 1]; k++) entries.push([verts[k], dx, dy, dz]);
            }
            entries.sort((a, b) => a[0] - b[0]);
            for (const [v, dx, dy, dz] of entries) { vertices.push(v); deltas.push(dx, dy, dz); }
            offsets.push(vertices.length);
        });
    }
    return {
        names: uniqueMorphNames(names),
        offsets: Uint32Array.from(offsets),
        vertices: Uint32Array.from(vertices),
        deltas: Float32Array.from(deltas),
        normalDeltas: null,
    };
}
