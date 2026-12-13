import { describe, expect, it } from 'vitest';
import { Geometry } from '../src/core/geometry';
import { parseGeometry, serializeGeometry } from '../src/graphics/model';
import { compactRanges } from '../src/graphics/modelSplit';
import { GLTFLoader } from '../src/graphics/utils/gltfLoader';
import { lightmapUvLayout, geometryAttributesFor, LIGHTMAP_UV_ATTRIBUTE } from '../src/graphics/rhi/vertexLayouts';
import { packObjectRecord, OBJECT_RECORD_FLOATS } from '../src/graphics/objectData';
import { simplify } from '../applications/app-kit/src/geometry/simplify';

/**
 * A mesh's LIGHTMAP uv set (Geometry.lightmapUVs): read from a file's second uv set, kept through every tool that
 * rebuilds a mesh, saved only when present, uploaded in a buffer of its own and pointed into the baked occlusion
 * atlas by the object's record.
 */

const quad = () => new Geometry(
    new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), undefined, undefined, new Uint32Array([0, 1, 2, 0, 2, 3]));
const LM = new Float32Array([0.1, 0.1, 0.9, 0.1, 0.9, 0.9, 0.1, 0.9]);

describe('the lightmap uv set', () => {
    it('is set only when it lines up with the vertices, and saved only when present', () => {
        const g = quad();
        expect(g.hasLightmapUVs).toBe(false);
        expect(serializeGeometry(g).lightmapUVs).toBeUndefined();
        g.setLightmapUVs(new Float32Array(6));
        expect(g.hasLightmapUVs).toBe(false);
        g.setLightmapUVs(LM);
        expect(g.hasLightmapUVs).toBe(true);
        const back = parseGeometry(serializeGeometry(g));
        expect([...back.lightmapUVs]).toEqual([...LM]);
        // Interleaved only when asked for: no program's packed stride depends on it.
        expect(g.getData(['position', 'uv']).length).toBe(4 * 5);
        expect(g.getData(['uv2']).length).toBe(8);
    });

    it('survives a weld (in its key: a lightmap seam stays split), a split and a decimation', () => {
        const g = quad().setLightmapUVs(LM);
        const welded = g.weldSmooth(45);
        expect(welded.hasLightmapUVs).toBe(true);
        expect(welded.vertexCount).toBe(4);
        const split = compactRanges(g, [{ start: 3, count: 3 }]);
        expect([...split.lightmapUVs].map(v => +v.toFixed(3))).toEqual([0.1, 0.1, 0.9, 0.9, 0.1, 0.9]);
        const reduced = simplify({ positions: g.positions, normals: g.normals, uvs: g.uvs, tangents: g.tangents, bitangents: g.bitangents,
                                          indices: g.indices, lightmapUVs: g.lightmapUVs }, 1);
        expect(reduced.lightmapUVs?.length).toBe(reduced.positions.length / 3 * 2);
    });

    it('is kept by a merge only when every part has one, each part in a cell of its own', () => {
        const a = quad().setLightmapUVs(LM), b = quad().setLightmapUVs(LM);
        const merged = Geometry.merge([a, b]).geometry;
        expect(merged.hasLightmapUVs).toBe(true);
        const L = merged.lightmapUVs;
        // Two parts: a 2 x 2 grid, the first in [0, 0.5) and the second beside it.
        expect(Math.max(...[0, 2, 4, 6].map(i => L[i]))).toBeLessThanOrEqual(0.5);
        expect(Math.min(...[8, 10, 12, 14].map(i => L[i]))).toBeGreaterThanOrEqual(0.5);
        expect(Geometry.merge([quad().setLightmapUVs(LM), quad()]).geometry.hasLightmapUVs).toBe(false);
    });

    it('rides in its own vertex buffer, and the object record points into the atlas', () => {
        const attrs = [{ name: 'a_position', location: 0 }, { name: LIGHTMAP_UV_ATTRIBUTE, location: 5 }];
        expect(lightmapUvLayout(attrs)).toMatchObject({ arrayStride: 8, attributes: [{ shaderLocation: 5, format: 'float32x2' }] });
        expect(lightmapUvLayout([{ name: 'a_position', location: 0 }])).toBeNull();
        expect(geometryAttributesFor(attrs)).toEqual(['position']);
        const out = new Float32Array(OBJECT_RECORD_FLOATS);
        packObjectRecord(out, 0, new Float32Array(16), 0, false, 0, 1, 1, 0, 0, [0.25, 0.5, 0.125, 0.75, 3]);
        expect([...out.subarray(24, 29)]).toEqual([0.25, 0.5, 0.125, 0.75, 3]);
        packObjectRecord(out, 0, new Float32Array(16), 0, false, 0);
        expect([...out.subarray(24, 32)].every(v => v === 0)).toBe(true);
    });

    it('is read from a glTF\'s TEXCOORD_1, V flipped like the uvs', async () => {
        const floats = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0.25, 0.25, 0.75, 0.25, 0.25, 0.75]);
        const json = {
            asset: { version: '2.0' },
            buffers: [{ uri: `data:application/octet-stream;base64,${Buffer.from(floats.buffer).toString('base64')}`, byteLength: floats.byteLength }],
            bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 36 },
                          { buffer: 0, byteOffset: 72, byteLength: 24 }, { buffer: 0, byteOffset: 96, byteLength: 24 }],
            accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
                        { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
                        { bufferView: 2, componentType: 5126, count: 3, type: 'VEC2' },
                        { bufferView: 3, componentType: 5126, count: 3, type: 'VEC2' }],
            meshes: [{ name: 'Tri', primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, TEXCOORD_1: 3 } }] }],
            nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }],
        };
        const parsed = await new GLTFLoader().parseDescriptorsFromFiles([new File([JSON.stringify(json)], 'tri.gltf')], false);
        const lm = parsed.meshes[0].geometry.lightmapUVs!;
        expect([...lm].map(v => +v.toFixed(3))).toEqual([0.25, 0.75, 0.75, 0.75, 0.25, 0.25]);
    });
});
