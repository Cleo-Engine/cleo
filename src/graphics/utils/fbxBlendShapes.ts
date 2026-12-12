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
 */
import { child, decodeFbxArray, idOf, objectName, propertiesOf, readFbxRecords, type FbxArrayProp, type FbxNode } from './fbxEmbedded';
import { uniqueMorphNames } from '../../animation/morphTargets';
import type { Animation, AnimationCurve } from '../../animation/animatedModel';
import type { GltfParseResult } from './gltfLoader';

/** FBX time units per second. */
export const FBX_TICKS_PER_SECOND = 46186158000;

export interface FbxBlendShapeChannel {
    /** The channel's name, a `BlendShape.` prefix removed: the morph's name. */
    name: string;
    /** Its default weight, 0..1 (`DeformPercent` / 100). */
    weight: number;
    /** One per shape: the weight (0..1) at which that shape is reached; one shape at 1 when there are no in-betweens. */
    fullWeights: number[];
}

export interface FbxBlendShapeMesh {
    /** The Model the mesh geometry hangs off (the node name assimp keeps), and the geometry's own name. */
    model: string;
    geometry: string;
    channels: FbxBlendShapeChannel[];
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
                const shapes = childrenOf(ch.id, 'Geometry', 'Shape').length || 1;
                const full = child(node, 'FullWeights')?.props[0];
                let fullWeights = full && typeof full === 'object' && 'kind' in full
                    ? (await decodeFbxArray(full as FbxArrayProp)).map(w => w / 100) : [];
                if (fullWeights.length !== shapes) fullWeights = Array.from({ length: shapes }, (_, i) => (i + 1) / shapes);
                channels.push({ name: name || 'Morph', weight: percent / 100, fullWeights });
                channelNames.set(ch.id, name || 'Morph');
            }
        }
        if (!channels.length) continue;
        const model = parentsOf(gid, 'Model')[0]?.node;
        meshes.push({ model: model ? objectName(model.props[1]) : '', geometry: objectName(geometry.props[1]), channels });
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
