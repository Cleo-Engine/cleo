import { describe, it, expect } from 'vitest';
import { deflateSync } from 'node:zlib';
import { applyFbxBlendShapes, channelMorphNames, readFbxBlendShapes, FBX_TICKS_PER_SECOND } from '../src/graphics/utils/fbxBlendShapes';
import { morphTargetsFromDense } from '../src/animation/morphTargets';
import type { GltfParseResult } from '../src/graphics/utils/gltfLoader';

/**
 * An FBX's blend shapes, read from the binary itself (the assimp route keeps only the deltas): channel names (a
 * `blendShape1.` prefix removed), default weights, in-between shapes, and the DeformPercent animation of each
 * take, deflated arrays included. Built as a binary FBX in memory.
 */

type Prop = { t: 'I'; v: number } | { t: 'L'; v: number } | { t: 'D'; v: number } | { t: 'S'; v: string }
    | { t: 'd' | 'f' | 'l'; v: number[]; deflate?: boolean };
interface Rec { name: string; props: Prop[]; children?: Rec[] }

const I = (v: number): Prop => ({ t: 'I', v }), L = (v: number): Prop => ({ t: 'L', v }), D = (v: number): Prop => ({ t: 'D', v });
const S = (v: string): Prop => ({ t: 'S', v });
const name = (n: string, cls: string) => S(`${n}\u0000\u0001${cls}`);

function propBytes(p: Prop): Uint8Array {
    const enc = new TextEncoder();
    const out: number[] = [p.t.charCodeAt(0)];
    const push = (b: ArrayBuffer | Uint8Array) => out.push(...new Uint8Array(b instanceof Uint8Array ? b : b));
    if (p.t === 'I') { const b = new DataView(new ArrayBuffer(4)); b.setInt32(0, p.v, true); push(b.buffer); }
    else if (p.t === 'L') { const b = new DataView(new ArrayBuffer(8)); b.setBigInt64(0, BigInt(Math.round(p.v)), true); push(b.buffer); }
    else if (p.t === 'D') { const b = new DataView(new ArrayBuffer(8)); b.setFloat64(0, p.v, true); push(b.buffer); }
    else if (p.t === 'S') { const s = enc.encode(p.v); const b = new DataView(new ArrayBuffer(4)); b.setUint32(0, s.length, true); push(b.buffer); push(s); }
    else {
        const size = p.t === 'f' ? 4 : 8;
        const raw = new DataView(new ArrayBuffer(p.v.length * size));
        p.v.forEach((x, i) => p.t === 'f' ? raw.setFloat32(i * size, x, true) : p.t === 'd' ? raw.setFloat64(i * size, x, true) : raw.setBigInt64(i * size, BigInt(Math.round(x)), true));
        const data = p.deflate ? new Uint8Array(deflateSync(new Uint8Array(raw.buffer))) : new Uint8Array(raw.buffer);
        const head = new DataView(new ArrayBuffer(12));
        head.setUint32(0, p.v.length, true); head.setUint32(4, p.deflate ? 1 : 0, true); head.setUint32(8, data.length, true);
        push(head.buffer); push(data);
    }
    return Uint8Array.from(out);
}

/** FBX 7400 (32-bit record headers): records at `offset`, a null record closing every child list. */
function writeRecords(records: Rec[], offset: number, closeWithNull: boolean): Uint8Array {
    const parts: Uint8Array[] = [];
    let at = offset;
    for (const r of records) {
        const props = r.props.map(propBytes);
        const propLen = props.reduce((n, p) => n + p.length, 0);
        const nameBytes = new TextEncoder().encode(r.name);
        const headLen = 13 + nameBytes.length;
        const kids = r.children?.length ? writeRecords(r.children, at + headLen + propLen, true) : new Uint8Array(0);
        const end = at + headLen + propLen + kids.length;
        const head = new DataView(new ArrayBuffer(13));
        head.setUint32(0, end, true); head.setUint32(4, props.length, true); head.setUint32(8, propLen, true); head.setUint8(12, nameBytes.length);
        parts.push(new Uint8Array(head.buffer), nameBytes, ...props, kids);
        at = end;
    }
    if (closeWithNull) parts.push(new Uint8Array(13));
    const total = parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
}

function fbx(records: Rec[]): Uint8Array {
    const header = new Uint8Array(27);
    header.set(new TextEncoder().encode('Kaydara FBX Binary  '), 0);
    header[20] = 0; header[21] = 0x1a; header[22] = 0;
    new DataView(header.buffer).setUint32(23, 7400, true);
    const body = writeRecords(records, 27, true);
    const out = new Uint8Array(header.length + body.length);
    out.set(header); out.set(body, header.length);
    return out;
}

const T = FBX_TICKS_PER_SECOND;
const p70 = (...ps: Prop[][]): Rec => ({ name: 'Properties70', props: [], children: ps.map(props => ({ name: 'P', props })) });
const C = (kind: string, from: number, to: number, prop?: string): Rec => ({ name: 'C', props: [S(kind), L(from), L(to), ...(prop ? [S(prop)] : [])] });

function head(): Uint8Array {
    return fbx([
        { name: 'Objects', props: [], children: [
            { name: 'Geometry', props: [L(10), name('Head', 'Geometry'), S('Mesh')] },
            { name: 'Model', props: [L(20), name('Head', 'Model'), S('Mesh')] },
            { name: 'Deformer', props: [L(30), name('blendShape1', 'Deformer'), S('BlendShape')] },
            { name: 'Deformer', props: [L(31), name('blendShape1.jawOpen', 'SubDeformer'), S('BlendShapeChannel')], children: [
                p70([S('DeformPercent'), S('Number'), S(''), S('A'), D(25)]),
                { name: 'FullWeights', props: [{ t: 'd', v: [100] }] },
            ] },
            { name: 'Deformer', props: [L(32), name('smile', 'SubDeformer'), S('BlendShapeChannel')], children: [
                { name: 'FullWeights', props: [{ t: 'd', v: [50, 100] }] },
            ] },
            { name: 'Geometry', props: [L(40), name('jawOpen', 'Geometry'), S('Shape')] },
            { name: 'Geometry', props: [L(41), name('smile_half', 'Geometry'), S('Shape')] },
            { name: 'Geometry', props: [L(42), name('smile', 'Geometry'), S('Shape')] },
            { name: 'AnimationStack', props: [L(50), name('Take 001', 'AnimStack'), S('')], children: [
                p70([S('LocalStart'), S('KTime'), S('Time'), S(''), L(T)]),
            ] },
            { name: 'AnimationLayer', props: [L(51), name('BaseLayer', 'AnimLayer'), S('')] },
            { name: 'AnimationCurveNode', props: [L(52), name('DeformPercent', 'AnimCurveNode'), S('')] },
            { name: 'AnimationCurve', props: [L(53), name('', 'AnimCurve'), S('')], children: [
                { name: 'KeyTime', props: [{ t: 'l', v: [T, 2 * T, 3 * T] }] },
                { name: 'KeyValueFloat', props: [{ t: 'f', v: [0, 100, 50], deflate: true }] },
            ] },
        ] },
        { name: 'Connections', props: [], children: [
            C('OO', 10, 20), C('OO', 30, 10), C('OO', 31, 30), C('OO', 32, 30),
            C('OO', 40, 31), C('OO', 41, 32), C('OO', 42, 32),
            C('OO', 51, 50), C('OO', 52, 51), C('OP', 52, 31, 'DeformPercent'), C('OP', 53, 52, 'd|DeformPercent'),
        ] },
    ]);
}

describe('FBX blend shapes', () => {
    it('reads channels with their names, default weights and in-betweens', async () => {
        const info = (await readFbxBlendShapes(head()))!;
        expect(info.meshes).toHaveLength(1);
        const mesh = info.meshes[0];
        expect(mesh.model).toBe('Head');
        expect(mesh.channels.map(c => c.name)).toEqual(['jawOpen', 'smile']);
        expect(mesh.channels[0].weight).toBeCloseTo(0.25, 6);
        expect(mesh.channels[1].fullWeights).toEqual([0.5, 1]);
        expect(mesh.channels.flatMap(channelMorphNames)).toEqual(['jawOpen', 'smile@50', 'smile']);
    });

    it('reads a take’s DeformPercent curves (deflated keys too), in seconds from the take’s start, 0..1', async () => {
        const info = (await readFbxBlendShapes(head()))!;
        expect(info.takes).toHaveLength(1);
        const curve = info.takes[0].curves[0];
        expect(info.takes[0].name).toBe('Take 001');
        expect(curve.name).toBe('jawOpen');
        expect(curve.input.map(t => Math.round(t * 1000) / 1000)).toEqual([0, 1, 2]);
        expect(curve.output).toEqual([0, 1, 0.5]);
    });

    it('names the matching mesh’s targets, gives defaults, and puts the curves on the take’s clip', async () => {
        const info = (await readFbxBlendShapes(head()))!;
        const targets = morphTargetsFromDense(['Head_0', 'Head_1', 'Head_2'],
            [new Float32Array([0, 1, 0]), new Float32Array([1, 0, 0]), new Float32Array([2, 0, 0])], null, 1);
        const parsed = {
            meshes: [{ name: 'Head', materialIndex: 0, geometry: {} as any, morph: { targets, defaults: {} } },
                     { name: 'Other', materialIndex: 0, geometry: {} as any, morph: { targets: morphTargetsFromDense(['x'], [new Float32Array(3)], null, 1), defaults: {} } }],
            animations: [{ name: 'Take 001', samplers: [], channels: [] }],
            materials: [], images: [], skins: [],
        } as unknown as GltfParseResult;
        expect(applyFbxBlendShapes(parsed, info)).toBe(1);
        expect(parsed.meshes[0].morph!.targets.names).toEqual(['jawOpen', 'smile@50', 'smile']);
        expect(parsed.meshes[0].morph!.defaults).toEqual({ jawOpen: 0.25 });
        expect(parsed.meshes[1].morph!.targets.names).toEqual(['x']);       // one target: no FBX mesh has that many
        expect(parsed.animations[0].curves!.map(c => c.name)).toEqual(['jawOpen']);
    });

    it('makes a clip of curves alone for a take assimp made no clip for, and reads nothing from a non-FBX', async () => {
        const info = (await readFbxBlendShapes(head()))!;
        const parsed = { meshes: [], animations: [{ name: 'Walk', samplers: [], channels: [] }, { name: 'Run', samplers: [], channels: [] }],
            materials: [], images: [], skins: [] } as unknown as GltfParseResult;
        applyFbxBlendShapes(parsed, info);
        expect(parsed.animations.map(a => a.name)).toEqual(['Walk', 'Run', 'Take 001']);
        expect(await readFbxBlendShapes(new Uint8Array(64))).toBeNull();
    });
});
