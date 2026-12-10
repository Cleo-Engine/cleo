import { describe, it, expect } from 'vitest';
import { mat4, quat, vec3 } from 'gl-matrix';
import { GLTFLoader } from '../src/graphics/utils/gltfLoader';
import { eulerFromQuatDeg } from '../src/core/math';

/**
 * Where each part of a multi-mesh glTF lands. A Sketchfab download is a root node turning Z-up into Y-up with the
 * scene's objects under it, each turned about its own up axis; a city's buildings sit at quarter turns. Studio
 * places each part with `setRotation(euler)` (Node.serialize keeps only the eulers), so two steps must be exact:
 *
 * - the quaternion -> euler conversion at a quarter turn about Y, the pole of quat.fromEuler's order. Studio's
 *   import had its own copy of the textbook formula, which reads atan2(~0, ~0) there: the buildings at 90 and
 *   270 degrees lost the root's Z-up turn entirely, or leaned by whatever angle float noise picked.
 * - the world matrix -> TRS split for a MIRRORED part. mat4.getScaling reports every scale positive, so a
 *   building flipped with a -1 scale came back as an unrelated rotation. The mirror now goes into its vertices.
 */

const pad4 = (n: number) => (n + 3) & ~3;

function makeGlb(json: object, bin: Uint8Array): File {
    const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
    const jsonLen = pad4(jsonBytes.length), binLen = pad4(bin.length);
    const total = 12 + 8 + jsonLen + 8 + binLen;
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x46546C67, true); view.setUint32(4, 2, true); view.setUint32(8, total, true);
    view.setUint32(12, jsonLen, true); view.setUint32(16, 0x4E4F534A, true);
    out.fill(0x20, 20, 20 + jsonLen); out.set(jsonBytes, 20);
    const b = 20 + jsonLen;
    view.setUint32(b, binLen, true); view.setUint32(b + 4, 0x004E4942, true);
    out.set(bin, b + 8);
    return new File([out], 'city.glb');
}

// A "building": one triangle facing +Z (its up, in the file's Z-up), off-centre so a wrong turn moves it.
const POSITIONS = [0.2, 0, 0, 1, 0.1, 0, 0.3, 0.8, 0];
const NORMALS = [0, 0, 1, 0, 0, 1, 0, 0, 1];

const axisAngle = (axis: [number, number, number], deg: number) =>
    Array.from(quat.setAxisAngle(quat.create(), axis, (deg * Math.PI) / 180)) as [number, number, number, number];

const ROOT_ROTATION = axisAngle([1, 0, 0], -90);   // Sketchfab_model: Z-up -> Y-up
const BUILDINGS: { name: string; rotation: [number, number, number, number]; scale?: [number, number, number] }[] = [
    { name: 'b0', rotation: axisAngle([0, 0, 1], 0) },
    { name: 'b15', rotation: axisAngle([0, 0, 1], 15) },
    { name: 'b90', rotation: axisAngle([0, 0, 1], 90) },
    { name: 'b180', rotation: axisAngle([0, 0, 1], 180) },
    { name: 'b270', rotation: axisAngle([0, 0, 1], 270) },
    { name: 'mirrored', rotation: axisAngle([0, 0, 1], 30), scale: [-1, 1, 1] },
    { name: 'stretched', rotation: axisAngle([0, 0, 1], 90), scale: [2, 0.5, 3] },
];

function city(): File {
    const floats = new Float32Array([...POSITIONS, ...NORMALS]);
    return makeGlb({
        asset: { version: '2.0' },
        buffers: [{ byteLength: 72 }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 36 }],
        accessors: [
            { bufferView: 0, byteOffset: 0, componentType: 5126, count: 3, type: 'VEC3' },
            { bufferView: 1, byteOffset: 0, componentType: 5126, count: 3, type: 'VEC3' },
        ],
        meshes: [{ name: 'Building', primitives: [{ attributes: { POSITION: 0, NORMAL: 1 } }] }],
        nodes: [
            { name: 'Sketchfab_model', rotation: ROOT_ROTATION, children: BUILDINGS.map((_, i) => i + 1) },
            ...BUILDINGS.map((b, i) => ({ name: b.name, mesh: 0, translation: [i * 3, 0, 1], rotation: b.rotation, ...(b.scale ? { scale: b.scale } : {}) })),
        ],
        scenes: [{ nodes: [0] }],
    }, new Uint8Array(floats.buffer));
}

/** The world matrix the file gives building `i`. */
function fileWorld(i: number): mat4 {
    const root = mat4.fromQuat(mat4.create(), ROOT_ROTATION);
    const b = BUILDINGS[i];
    const local = mat4.fromRotationTranslationScale(mat4.create(), b.rotation, [i * 3, 0, 1], b.scale ?? [1, 1, 1]);
    return mat4.multiply(mat4.create(), root, local);
}

/** Where Studio puts a part: its euler rotation (what Node.serialize keeps) composed back through quat.fromEuler. */
function placed(t: { translation: number[]; rotation: number[]; scale: number[] }): mat4 {
    const e = eulerFromQuatDeg(vec3.create(), quat.fromValues(t.rotation[0], t.rotation[1], t.rotation[2], t.rotation[3]));
    const q = quat.fromEuler(quat.create(), e[0], e[1], e[2]);
    return mat4.fromRotationTranslationScale(mat4.create(), q, t.translation as any, t.scale as any);
}

const at = (a: ArrayLike<number>, i: number): vec3 => vec3.fromValues(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]);

describe('GLTFLoader places every part of a multi-mesh scene as the file does', () => {
    it('lands every vertex where the file puts it, quarter turns, mirrors and stretches included', async () => {
        const parsed = await new GLTFLoader().parseDescriptorsFromFiles([city()], false);
        expect(parsed.meshes.map(m => m.name)).toEqual(BUILDINGS.map(b => b.name));

        parsed.meshes.forEach((mesh, i) => {
            const t = mesh.transform!;
            // Always a positive scale: a negative one would draw the mesh inside out.
            for (const s of t.scale) expect(s).toBeGreaterThan(0);
            const ours = placed(t), theirs = fileWorld(i);
            for (let v = 0; v < 3; v++) {
                const got = vec3.transformMat4(vec3.create(), at(mesh.geometry.positions, mesh.geometry.indices[v]), ours);
                // The triangle may be wound the other way round (a mirror), so match it as a set of corners.
                const want = [0, 1, 2].map(k => vec3.transformMat4(vec3.create(), at(POSITIONS, k), theirs));
                const nearest = Math.min(...want.map(w => vec3.distance(w, got)));
                expect(nearest, `${mesh.name}: corner ${v} lands ${nearest} away`).toBeLessThan(2e-3);
            }
        });
    });

    it('keeps every front face facing its normal, a mirrored part included', async () => {
        const parsed = await new GLTFLoader().parseDescriptorsFromFiles([city()], false);
        for (const mesh of parsed.meshes) {
            const m = placed(mesh.transform!);
            const [a, b, c] = [0, 1, 2].map(k => vec3.transformMat4(vec3.create(), at(mesh.geometry.positions, mesh.geometry.indices[k]), m));
            const face = vec3.cross(vec3.create(), vec3.sub(vec3.create(), b, a), vec3.sub(vec3.create(), c, a));
            const normal = vec3.transformMat3(vec3.create(), at(mesh.geometry.normals, mesh.geometry.indices[0]),
                mat3NormalOf(m));
            expect(vec3.dot(face, normal), `${mesh.name} is wound against its normal`).toBeGreaterThan(0);
        }
    });

    it('bakes a mirrored part\'s flip into a copy of its vertices, leaving the shared mesh alone', async () => {
        const parsed = await new GLTFLoader().parseDescriptorsFromFiles([city()], false);
        const plain = parsed.meshes.find(m => m.name === 'b0')!.geometry;
        const mirrored = parsed.meshes.find(m => m.name === 'mirrored')!.geometry;
        expect(Array.from(plain.positions)).toEqual(Array.from(new Float32Array(POSITIONS)));
        expect(mirrored.positions[0]).toBeCloseTo(-POSITIONS[0], 6);
        expect(Array.from(mirrored.indices)).toEqual([0, 2, 1]);
        expect(Array.from(plain.indices)).toEqual([0, 1, 2]);
    });
});

function mat3NormalOf(m: mat4) {
    const n = mat4.invert(mat4.create(), m)!;
    mat4.transpose(n, n);
    return [n[0], n[1], n[2], n[4], n[5], n[6], n[8], n[9], n[10]] as unknown as import('gl-matrix').mat3;
}
