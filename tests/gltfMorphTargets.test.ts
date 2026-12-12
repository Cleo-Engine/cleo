import { describe, it, expect } from 'vitest';
import { GLTFLoader, type GltfParseResult } from '../src/graphics/utils/gltfLoader';
import type { MorphTargets } from '../src/animation/morphTargets';

/**
 * glTF morph targets (primitive `targets`): read dense or SPARSE (the usual export: a few moved vertices of many,
 * no base bufferView), quantized or not, named from `extras.targetNames` (else `<mesh>_<k>`), default weights
 * from the node (else the mesh), mirrored with a mirrored node, and `weights` animation channels turned into
 * named curves on the clip. Built as .glb files in memory, like tests/gltfGlb.test.ts.
 */

const pad4 = (n: number) => (n + 3) & ~3;

class Glb {
    private chunks: Uint8Array[] = [];
    private length = 0;
    bufferViews: object[] = [];
    accessors: object[] = [];

    view(data: ArrayBufferView): number {
        const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        const offset = this.length;
        this.chunks.push(bytes);
        this.length += bytes.length;
        const pad = pad4(this.length) - this.length;
        if (pad) { this.chunks.push(new Uint8Array(pad)); this.length += pad; }
        this.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length });
        return this.bufferViews.length - 1;
    }
    accessor(data: Float32Array | Int8Array | Uint16Array, type: string, componentType = 5126, extra: object = {}): number {
        const size = type === 'SCALAR' ? 1 : type === 'VEC2' ? 2 : 3;
        this.accessors.push({ bufferView: this.view(data), componentType, count: data.length / size, type, ...extra });
        return this.accessors.length - 1;
    }
    /** A VEC3 float accessor of `count` zeros with `values` at `indices` — no base bufferView. */
    sparse(count: number, indices: number[], values: number[]): number {
        this.accessors.push({ componentType: 5126, count, type: 'VEC3', sparse: {
            count: indices.length,
            indices: { bufferView: this.view(new Uint16Array(indices.length % 2 ? [...indices, 0] : indices)), componentType: 5123 },
            values: { bufferView: this.view(new Float32Array(values)) },
        } });
        return this.accessors.length - 1;
    }
    file(json: object): File {
        const bin = new Uint8Array(this.length);
        let o = 0;
        for (const c of this.chunks) { bin.set(c, o); o += c.length; }
        const doc = { asset: { version: '2.0' }, buffers: [{ byteLength: bin.length }], bufferViews: this.bufferViews, accessors: this.accessors, ...json };
        const jsonBytes = new TextEncoder().encode(JSON.stringify(doc));
        const jsonLen = pad4(jsonBytes.length), binLen = pad4(bin.length);
        const total = 12 + 8 + jsonLen + 8 + binLen;
        const out = new Uint8Array(total);
        const v = new DataView(out.buffer);
        v.setUint32(0, 0x46546C67, true); v.setUint32(4, 2, true); v.setUint32(8, total, true);
        v.setUint32(12, jsonLen, true); v.setUint32(16, 0x4E4F534A, true);
        out.fill(0x20, 20, 20 + jsonLen); out.set(jsonBytes, 20);
        const b = 20 + jsonLen;
        v.setUint32(b, binLen, true); v.setUint32(b + 4, 0x004E4942, true);
        out.set(bin, b + 8);
        return new File([out], 'morphs.glb');
    }
}

const TRI = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
const entries = (m: MorphTargets, name: string) => {
    const k = m.names.indexOf(name);
    const out: [number, number[]][] = [];
    for (let e = m.offsets[k]; e < m.offsets[k + 1]; e++) out.push([m.vertices[e], Array.from(m.deltas.subarray(e * 3, e * 3 + 3))]);
    return out;
};

/** The scene every test reads; see each `it` for the part it checks. */
function scene(): File {
    const g = new Glb();
    const pos = g.accessor(TRI, 'VEC3');
    // Face, primitive 0: jawOpen dense (vertex 1 down), smile sparse with a normal delta (vertex 2).
    const jaw0 = g.accessor(new Float32Array([0, 0, 0, 0, -0.5, 0, 0, 0, 0]), 'VEC3');
    const smile0 = g.sparse(3, [2], [0.25, 0, 0]);
    const smileN0 = g.sparse(3, [2], [0, 0.1, 0]);
    // Face, primitive 1: jawOpen sparse only.
    const jaw1 = g.sparse(3, [0], [0, -1, 0]);
    // Plain: one target, quantized (normalized BYTE), no names.
    const quant = g.accessor(new Int8Array([127, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 'VEC3', 5120, { normalized: true, count: 3 });
    // Animation keys.
    const t = g.accessor(new Float32Array([0, 1]), 'SCALAR');
    const faceKeys = g.accessor(new Float32Array([0, 0, 1, 0.5]), 'SCALAR');
    const plainKeys = g.accessor(new Float32Array([0.2, 0.8]), 'SCALAR');
    const move = g.accessor(new Float32Array([0, 0, 0, 1, 0, 0]), 'VEC3');
    const cubicKeys = g.accessor(new Float32Array([0, 0, 0, 0, 0, 0,  0, 0, 1, 1, 0, 0]), 'SCALAR');
    return g.file({
        meshes: [
            { name: 'Face', weights: [0.25, 0], extras: { targetNames: ['jawOpen', 'smile'] }, primitives: [
                { attributes: { POSITION: pos }, targets: [{ POSITION: jaw0 }, { POSITION: smile0, NORMAL: smileN0 }] },
                { attributes: { POSITION: pos }, targets: [{ POSITION: jaw1 }, {}] },
            ] },
            { name: 'Plain', primitives: [{ attributes: { POSITION: pos }, targets: [{ POSITION: quant }] }] },
        ],
        nodes: [
            { name: 'FaceNode', mesh: 0, weights: [0.5, 0] },
            { name: 'PlainNode', mesh: 1 },
            { name: 'Mirrored', mesh: 1, scale: [-1, 1, 1] },
        ],
        scenes: [{ nodes: [0, 1, 2] }],
        animations: [
            { name: 'Talk',
              samplers: [{ input: t, output: move }, { input: t, output: faceKeys }, { input: t, output: plainKeys, interpolation: 'STEP' }],
              channels: [{ sampler: 0, target: { node: 0, path: 'translation' } },
                         { sampler: 1, target: { node: 0, path: 'weights' } },
                         { sampler: 2, target: { node: 1, path: 'weights' } }] },
            { name: 'Cubic', samplers: [{ input: t, output: cubicKeys, interpolation: 'CUBICSPLINE' }],
              channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }] },
        ],
    });
}

const parse = (animated = true): Promise<GltfParseResult> => new GLTFLoader().parseDescriptorsFromFiles([scene()], animated);

describe('glTF morph targets: geometry', () => {
    it('reads dense and sparse targets, named from targetNames, normals where given', async () => {
        const { meshes } = await parse();
        const face0 = meshes[0].morph!.targets;
        expect(face0.names).toEqual(['jawOpen', 'smile']);
        expect(entries(face0, 'jawOpen')).toEqual([[1, [0, -0.5, 0]]]);
        expect(entries(face0, 'smile')).toEqual([[2, [0.25, 0, 0]]]);
        expect(Array.from(face0.normalDeltas!.subarray(3, 6))).toEqual([0, expect.closeTo(0.1, 6), 0] as any);
        const face1 = meshes[1].morph!.targets;
        expect(face1.names).toEqual(['jawOpen', 'smile']);
        expect(entries(face1, 'jawOpen')).toEqual([[0, [0, -1, 0]]]);
        expect(entries(face1, 'smile')).toEqual([]);
    });

    it('takes default weights from the node over the mesh', async () => {
        const { meshes } = await parse();
        expect(meshes[0].morph!.defaults).toEqual({ jawOpen: 0.5 });
        expect(meshes[2].morph!.defaults).toEqual({});
    });

    it('names unnamed targets <mesh>_<k>, de-quantizes, and mirrors a mirrored node', async () => {
        const { meshes } = await parse();
        expect(meshes[2].morph!.targets.names).toEqual(['Plain_0']);
        expect(entries(meshes[2].morph!.targets, 'Plain_0')).toEqual([[0, [1, 0, 0]]]);
        expect(entries(meshes[3].morph!.targets, 'Plain_0')).toEqual([[0, [-1, 0, 0]]]);
    });

    it('gives meshes with morphs and no skin one shared stand-in skeleton per file', async () => {
        const { meshes, skins } = await parse();
        const indices = new Set(meshes.map(m => m.skinIndex));
        expect(indices.size).toBe(1);
        const skin = skins[meshes[0].skinIndex!]!;
        expect(skin.morphOnly).toBe(true);
        expect(skin.joints).toHaveLength(1);
        expect(meshes[0].jointIndices!.length).toBe(12);
        expect(Array.from(meshes[0].jointWeights!.subarray(0, 4))).toEqual([1, 0, 0, 0]);
        expect(meshes[2].transform).toBeDefined();          // still placed by its node
    });

    it('reads no morphs in static mode, and lists their buffers for a worker transfer', async () => {
        expect((await parse(false)).meshes.every(m => !m.morph)).toBe(true);
        const result = await parse();
        const transfer = GLTFLoader.parseResultTransferables(result);
        expect(transfer).toContain(result.meshes[0].morph!.targets.deltas.buffer);
    });
});

describe('glTF morph targets: weights channels become named curves', () => {
    it('splits a weights channel into one curve per morph and drops the channel and its sampler', async () => {
        const talk = (await parse()).animations.find(a => a.name === 'Talk')!;
        expect(talk.channels.map(c => c.targetPath)).toEqual(['translation']);
        expect(talk.samplers).toHaveLength(1);
        expect(talk.channels[0].samplerIndex).toBe(0);
        const curve = (n: string) => talk.curves!.find(c => c.name === n)!;
        expect(talk.curves!.map(c => c.name)).toEqual(['jawOpen', 'smile', 'Plain_0']);
        expect(curve('jawOpen')).toMatchObject({ input: [0, 1], output: [0, 1], interpolation: 'LINEAR' });
        expect(curve('smile').output).toEqual([0, 0.5]);
        expect(curve('Plain_0')).toMatchObject({ output: [expect.closeTo(0.2, 6), expect.closeTo(0.8, 6)], interpolation: 'STEP' });
    });

    it('bakes a cubic weights channel to linear keys first', async () => {
        const cubic = (await parse()).animations.find(a => a.name === 'Cubic')!;
        expect(cubic.channels).toHaveLength(0);
        const jaw = cubic.curves!.find(c => c.name === 'jawOpen')!;
        expect(jaw.input.length).toBeGreaterThan(2);
        expect(jaw.output[0]).toBe(0);
        expect(jaw.output[jaw.output.length - 1]).toBe(1);
        expect(jaw.interpolation).toBe('LINEAR');
    });
});
