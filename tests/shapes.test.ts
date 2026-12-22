import { beforeAll, describe, expect, it } from 'vitest';
import { Geometry } from '../src/core/geometry';
import { Model, parseGeometry, serializeGeometry } from '../src/graphics/model';
import { Material } from '../src/graphics/material';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { ClothNode } from '../src/core/scene/nodes/clothNode';
import { Scene } from '../src/core/scene/scene';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { keyableProperties } from '../src/sequencer/keyable';
import { shownProperties } from '../src/properties';
import { SHAPE_PARAMS, type MeshShapeParam, type MeshShapeParams, type MeshShapeValue } from '../src/core/shapes/shapeParams';
import { buildMeshShape, isFlatShape, parseMeshShape, recognizeMeshShape, meshShape, meshShapeParam, MESH_SHAPES, type MeshShape, type MeshShapeKind } from '../src/core/shapes/shapes';

/** What each shape was before shapes had parameters: the meshes projects are full of. */
const PLACED: Record<MeshShapeKind, () => Geometry> = {
    cube: () => Geometry.Cube(),
    roundedCube: () => Geometry.RoundedCube(1, 1, 1, 0.1, 4),
    sphere: () => Geometry.Sphere(),
    geodesicSphere: () => Geometry.Icosphere(3, 0.5),
    hemisphere: () => Geometry.Hemisphere(32, 0.5),
    capsule: () => Geometry.Capsule(24, 0.25, 0.5),
    cylinder: () => Geometry.Cylinder(16),
    cone: () => Geometry.Cone(24, 0.5, 1),
    frustum: () => Geometry.Frustum(24, 0.25, 0.5, 1),
    torus: () => Geometry.Torus(32, 16, 0.35, 0.15),
    pyramid: () => Geometry.Pyramid(1, 1),
    triangularPrism: () => Geometry.Prism(3, 1 / Math.sqrt(3), 1),
    hexagonalPrism: () => Geometry.Prism(6, 0.5, 1),
    tetrahedron: () => Geometry.Tetrahedron(0.5),
    octahedron: () => Geometry.Octahedron(0.5),
    dodecahedron: () => Geometry.Dodecahedron(0.5),
    icosahedron: () => Geometry.Icosahedron(0.5),
    quad: () => Geometry.Quad(),
    circle: () => Geometry.Circle(1, 32),
    ring: () => Geometry.Ring(1, 0.5, 32),
    triangle: () => Geometry.Triangle(),
    ramp: () => Geometry.Ramp(1, 1, 1),
    cornerRamp: () => Geometry.CornerRamp(1, 1, 1),
    stairs: () => Geometry.Stairs(8, 1, 1, 1),
    spiralStairs: () => Geometry.SpiralStairs(12, 0.12, 0.5, 1),
    quarterPipe: () => Geometry.QuarterPipe(16, 1, 0.8, 0.2),
    arch: () => Geometry.Arch(24, 0.5, 0.15, 0.3),
    doorway: () => Geometry.Wall(1, 1, 0.1, { width: 0.4, height: 0.8, bottom: 0 }),
    windowWall: () => Geometry.Wall(1, 1, 0.1, { width: 0.5, height: 0.4, bottom: 0.35 }),
    curvedWall: () => Geometry.CurvedWall(16, 1, 0.1, 1),
    column: () => Geometry.Column(16, 0.15, 1, 0.1, 0.4),
    hollowBox: () => Geometry.HollowBox(1, 1, 1, 0.1),
    tube: () => Geometry.Tube(32, 0.5, 0.35, 1),
    pipeBend: () => Geometry.PipeBend(16, 16, 0.5, 0.15),
    ladder: () => Geometry.Ladder(6, 0.5, 1, 0.05, 0.05),
    railing: () => Geometry.Railing(3, 1, 1, 0.06, 0.06),
    spring: () => Geometry.Spring(4, 0.35, 0.05, 1),
    torusKnot: () => Geometry.TorusKnot(128, 12, 0.35, 0.08),
    gear: () => Geometry.Gear(12, 0.5, 0.4, 0.2, 0.1),
    star: () => Geometry.Star(5, 0.5, 0.2, 0.2),
};

interface Faults { problems: string[]; volume: number; open: number; area: number }

/** Everything wrong with a mesh, and what it encloses: any correct one has no problems and, closed, opens onto nothing. */
function inspect(g: Geometry, poles: boolean): Faults {
    const { positions: p, normals: n, uvs, indices } = g, problems = new Set<string>(), count = p.length / 3;
    const finite = (a: Float32Array, name: string) => { for (const v of a) if (!Number.isFinite(v)) { problems.add(`${name} not finite`); return; } };
    finite(p, 'positions'); finite(n, 'normals'); finite(uvs, 'uvs'); finite(g.tangents, 'tangents');
    if (!indices.length) problems.add('empty');
    if (n.length !== p.length || uvs.length !== count * 2) problems.add('attributes of different lengths');
    for (let i = 0; i < count; i++) if (Math.abs(Math.hypot(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]) - 1) > 1e-3) problems.add('normal not unit');
    let volume = 0, area = 0;
    const sum = [0, 0, 0];
    for (let t = 0; t < indices.length; t += 3) {
        const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
        if (Math.max(a, b, c) >= p.length) { problems.add('index past the last vertex'); continue; }
        const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
        const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(f[0], f[1], f[2]);
        if (l < 1e-13) { if (!poles) problems.add('triangle without area'); continue; }
        for (const k of [a, b, c]) if ((f[0] * n[k] + f[1] * n[k + 1] + f[2] * n[k + 2]) / l < (poles ? -1e-3 : 1e-4)) problems.add('faces away from its normal');
        volume += (p[a] * f[0] + p[a + 1] * f[1] + p[a + 2] * f[2]) / 6;
        area += l / 2;
        for (let k = 0; k < 3; k++) sum[k] += f[k] / 2;
    }
    return { problems: [...problems], volume, area, open: Math.hypot(sum[0], sum[1], sum[2]) / area };
}

/** Geometry's own Sphere and Capsule draw triangles without area at their poles. */
const poles = (kind: MeshShapeKind) => kind === 'sphere' || kind === 'capsule';

/** The ends of a parameter's range, short of the thousands of triangles a count can reach. */
function ends(kind: MeshShapeKind, key: MeshShapeParam): MeshShapeValue[] {
    const spec = meshShapeParam(kind, key)!;
    switch (spec.type) {
        case 'switch': return [!spec.value];
        case 'choice': return spec.values.filter(v => v !== spec.value);
        case 'length': {
            const v = spec.value as number;
            if (key === 'openingOffset') return [-0.2, 0.15, 5];
            return [...new Set([v / 4, v * 3, v || 0.1, spec.min])];
        }
        case 'count': return [spec.min, Math.min(spec.max, (spec.value as number) + 3)];
        default: return [spec.min, (spec.min + spec.max) / 2, spec.max];
    }
}

/** A shape that is one closed surface: not flat, nor with its ends taken off. */
const closed = (s: MeshShape) => !isFlatShape(s.kind) && s.caps !== false && s.base !== false;

function check(kind: MeshShapeKind, params: MeshShapeParams): void {
    const shape = meshShape(kind, params), what = JSON.stringify(params);
    const { problems, volume, open } = inspect(buildMeshShape(shape), poles(kind));
    expect(problems, what).toEqual([]);
    if (!closed(shape)) return;
    expect(open, `${what} closed`).toBeLessThan(1e-4);
    expect(volume, `${what} volume`).toBeGreaterThan(0);
}

const paramsOf = (kind: MeshShapeKind) => (Object.keys(SHAPE_PARAMS) as MeshShapeParam[]).filter(k => meshShapeParam(kind, k));

describe.each(MESH_SHAPES)('the shape %s', kind => {
    it('is the mesh it was before, and is known in a project saved then', () => {
        const before = PLACED[kind]();
        const shape = recognizeMeshShape(parseGeometry(serializeGeometry(before)));
        expect(shape?.kind).toBe(kind);
        const now = buildMeshShape(shape!);
        expect(Array.from(now.indices)).toEqual(Array.from(before.indices));
        for (const key of ['positions', 'normals', 'uvs'] as const) {
            expect(now[key].length).toBe(before[key].length);
            expect(now[key].every((v, i) => Math.abs(v - before[key][i]) < 1e-6), key).toBe(true);
        }
    });

    it('holds at the ends of each parameter', () => {
        for (const key of paramsOf(kind)) for (const value of ends(kind, key)) check(kind, { [key]: value });
    });

    it('holds at a part of its turn with every other parameter changed', () => {
        if (!meshShapeParam(kind, 'sweep')) return;
        for (const key of paramsOf(kind)) if (key !== 'sweep') for (const value of ends(kind, key)) check(kind, { sweep: 75, [key]: value });
    });

    it('holds at any mix of parameters', () => {
        // The same mixes each run: a small multiplicative generator.
        let seed = 7;
        const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
        const between = (a: number, b: number) => a + (b - a) * next();
        for (let i = 0; i < 60; i++) {
            const params: Record<string, MeshShapeValue> = {};
            for (const key of paramsOf(kind)) {
                const spec = meshShapeParam(kind, key)!;
                if (next() < 0.4) continue;
                if (spec.type === 'switch') params[key] = next() < 0.5;
                else if (spec.type === 'choice') params[key] = spec.values[Math.floor(next() * spec.values.length)];
                else if (spec.type === 'length') params[key] = key === 'openingOffset' ? between(-1, 1) : between(0.02, 2);
                else params[key] = between(spec.min, spec.type === 'count' ? Math.min(spec.max, spec.min + 20) : spec.max);
            }
            check(kind, params);
        }
    });

    it('stands on its foot when its origin is at the bottom', () => {
        const middle = buildMeshShape(meshShape(kind)).boundingBox, foot = buildMeshShape(meshShape(kind, { origin: 'bottom' })).boundingBox;
        expect(foot.min[1]).toBeCloseTo(0, 5);
        expect(foot.max[1] - foot.min[1]).toBeCloseTo(middle.max[1] - middle.min[1], 5);
        expect(foot.min[0]).toBeCloseTo(middle.min[0], 5);
    });
});

const sizeOf = (kind: MeshShapeKind, params: MeshShapeParams) => {
    const { min, max } = buildMeshShape(meshShape(kind, params)).boundingBox;
    return [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
};
const volumeOf = (kind: MeshShapeKind, params: MeshShapeParams) => inspect(buildMeshShape(meshShape(kind, params)), true).volume;

describe('a shape is as large as its parameters say', () => {
    it.each<[MeshShapeKind, MeshShapeParams, [number, number, number]]>([
        ['cube', { width: 2, height: 3, depth: 4, widthSegments: 3, heightSegments: 2, depthSegments: 5 }, [2, 3, 4]],
        ['sphere', { radius: 2, topCut: 0.25 }, [4, 3, 4]],
        ['hemisphere', { radius: 2, rings: 5 }, [4, 2, 4]],
        ['capsule', { radius: 0.5, height: 3 }, [1, 3, 1]],
        ['cylinder', { radius: 1, height: 2, heightSegments: 4 }, [2, 2, 2]],
        ['frustum', { topRadius: 0, bottomRadius: 1, height: 2 }, [2, 2, 2]],
        ['pyramid', { width: 2, depth: 3, height: 4, topSize: 0.5 }, [2, 4, 3]],
        ['ramp', { width: 2, height: 3, depth: 4, lowHeight: 1 }, [2, 3, 4]],
        ['cornerRamp', { width: 2, height: 3, depth: 4, inside: true }, [2, 3, 4]],
        ['stairs', { steps: 5, width: 2, height: 3, depth: 4, underside: 'sloped' }, [2, 3, 4]],
        ['arch', { radius: 1, depth: 0.5, legHeight: 2 }, [2, 3, 0.5]],
        ['doorway', { width: 6, height: 3, thickness: 0.2, openings: 3, openingWidth: 1, openingHeight: 2 }, [6, 3, 0.2]],
        ['column', { height: 4, baseWidth: 1, capitalWidth: 0.6 }, [1, 4, 1]],
        ['hollowBox', { width: 2, height: 3, depth: 4, ceiling: true, front: false }, [2, 3, 4]],
        ['tube', { outerRadius: 1, innerRadius: 0.5, height: 2, shading: 'smooth' }, [2, 2, 2]],
        ['ladder', { width: 1, height: 3, rungThickness: 0.02 }, [1, 3, 0.05]],
        ['railing', { length: 4, height: 1, midRails: 3 }, [4, 1, 0.06]],
        ['ring', { outerRadius: 2, innerRadius: 1, rings: 3 }, [4, 4, 0]],
        ['star', { points: 4, outerRadius: 1, depth: 0.2, centerHeight: 0.1 }, [2, 2, 0.4]],
    ])('%s %o', (kind, params, size) => {
        sizeOf(kind, params).forEach((v, i) => expect(v).toBeCloseTo(size[i], 4));
    });

    it('and holds as much', () => {
        const wedge = volumeOf('cylinder', { radius: 1, height: 2, segments: 90, sweep: 90 });
        expect(wedge).toBeCloseTo(Math.PI / 2, 2);
        expect(volumeOf('sphere', { radius: 1, bottomCut: 0.5, segments: 96, rings: 96 })).toBeCloseTo((2 / 3) * Math.PI, 2);
        expect(volumeOf('cornerRamp', { inside: true })).toBeCloseTo(2 / 3, 5);
        expect(volumeOf('ramp', { lowHeight: 0.5 })).toBeCloseTo(0.75, 5);
        expect(volumeOf('pyramid', { topSize: 1 })).toBeCloseTo(1, 5);
        // A 6 x 3 wall with three 1 x 2 doorways.
        expect(volumeOf('doorway', { width: 6, height: 3, thickness: 0.5, openings: 3, openingWidth: 1, openingHeight: 2, spacing: 0.5 })).toBeCloseTo((18 - 6) * 0.5, 4);
        expect(volumeOf('stairs', { steps: 4, underside: 'open', treadThickness: 0.1 })).toBeCloseTo(0.1, 5);
        // Closed on every side: the box less the room in it.
        expect(volumeOf('hollowBox', { ceiling: true })).toBeCloseTo(1 - 0.8 ** 3, 4);
        expect(volumeOf('icosahedron', { radius: 1, detail: 4 })).toBeCloseTo((4 / 3) * Math.PI, 1);
    });
});

describe('a shape\'s parameters', () => {
    it('are held to their ranges, and what a shape has not is left out', () => {
        const s = meshShape('sphere', { radius: -1, segments: 1e6, rings: 7.6, topCut: NaN, teeth: 4, shading: 'shiny' as never });
        expect(s).toEqual({ kind: 'sphere', radius: 0.001, segments: 128, rings: 8, topCut: 0, bottomCut: 0, sweep: 360, shading: 'smooth', origin: 'center' });
    });

    it('are read back as saved, and a shape this engine does not know is none', () => {
        const s = meshShape('gear', { teeth: 20, holeRadius: 0 });
        expect(parseMeshShape(JSON.parse(JSON.stringify(s)))).toEqual(s);
        expect(parseMeshShape({ kind: 'teapot' })).toBeNull();
        expect(parseMeshShape({ kind: 'toString' })).toBeNull();
        expect(parseMeshShape(undefined)).toBeNull();
    });

    it('never make a mesh too heavy to edit', () => {
        for (const kind of MESH_SHAPES) {
            const most: MeshShapeParams = {};
            for (const key of paramsOf(kind)) {
                const spec = meshShapeParam(kind, key)!;
                if (spec.type === 'count') (most as Record<string, number>)[key] = spec.max;
            }
            expect(buildMeshShape(meshShape(kind, most)).indices.length / 3, kind).toBeLessThanOrEqual(130_000);
        }
    });
});

describe('a mesh of its own', () => {
    it('is no built-in shape', () => {
        const cube = Geometry.Cube();
        const pulled = new Float32Array(cube.positions);
        pulled[0] -= 0.3;
        expect(recognizeMeshShape(new Geometry(pulled, cube.normals, cube.uvs, cube.tangents, cube.bitangents, cube.indices))).toBeNull();
        expect(recognizeMeshShape(Geometry.Cube(2, 1, 1))).toBeNull();
        expect(recognizeMeshShape(new Geometry())).toBeNull();
    });
});

describe('a node that is a shape', () => {
    // A model makes its GPU buffers as it is made: here on a context that does nothing.
    beforeAll(() => {
        const gl = new Proxy({}, { get: (_t, key: string) => (/^[A-Z]/.test(key) ? 1 : key.startsWith('create') ? () => ({}) : () => undefined) });
        setGLContext(gl as never);
        setDevice(new WebGL2Device(gl as never));
    });

    const node = (kind: MeshShapeKind, params?: MeshShapeParams) => new ModelNode(kind, Model.fromShape(meshShape(kind, params)));
    const reread = async (n: ModelNode): Promise<ModelNode> => {
        const scene = new Scene();
        ModelNode.parse(scene.root, JSON.parse(JSON.stringify(await n.serialize(), (_k, v) => (ArrayBuffer.isView(v) ? Array.from(v as unknown as ArrayLike<number>) : v))));
        return scene.root.children[0] as ModelNode;
    };

    it('is made again when a parameter changes, with its material, place and children kept', () => {
        const stairs = node('stairs'), child = node('cube'), material = Material.PBR({ roughness: 0.2 });
        stairs.model.material = material;
        stairs.setPosition([1, 2, 3]).addChild(child);
        const before = stairs.model.geometry, version = stairs.model.geometryVersion;
        expect(stairs.getBoundingBox().max[1]).toBeCloseTo(0.5, 5);
        stairs.setShape({ steps: 3, height: 2 });
        expect(stairs.shape).toMatchObject({ kind: 'stairs', steps: 3, height: 2, width: 1 });
        expect(stairs.model.geometry).not.toBe(before);
        expect(stairs.model.geometryVersion).toBe(version + 1);
        expect(stairs.model.geometry.boundingBox.max[1]).toBeCloseTo(1, 5);
        // Its bounds follow, which it had asked for already.
        expect(stairs.getBoundingBox().max[1]).toBeCloseTo(1, 5);
        expect(stairs.model.material).toBe(material);
        expect(Array.from(stairs.position)).toEqual([1, 2, 3]);
        expect(stairs.children).toContain(child);
    });

    it('keeps its mesh when nothing changes, and what it has no parameter for is passed over', () => {
        const gear = node('gear'), before = gear.model.geometry;
        gear.setShape({ teeth: 12, steps: 4 });
        expect(gear.model.geometry).toBe(before);
    });

    it('is saved and read back with its parameters', async () => {
        const back = await reread(node('sphere', { radius: 2, sweep: 180, origin: 'bottom' }));
        expect(back.shape).toEqual(meshShape('sphere', { radius: 2, sweep: 180, origin: 'bottom' }));
        expect(back.model.geometry.boundingBox.min[1]).toBeCloseTo(0, 5);
    });

    it('is known without them, as projects from before have it, and saved with them once it changes', async () => {
        const old = await reread(new ModelNode('sphere', new Model(Geometry.Sphere(), Material.Default())));
        expect(old.model.shape).toBeNull();
        expect((await old.serialize()).model.shape).toBeUndefined();
        expect(old.shape).toEqual(meshShape('sphere', { radius: 1 }));
        old.setShape({ segments: 16 });
        expect((await old.serialize()).model.shape).toMatchObject({ kind: 'sphere', radius: 1, segments: 16 });
    });

    it('is none once a script gives it a mesh of its own', () => {
        const cube = node('cube');
        (cube.model as Model).setGeometry(Geometry.Cube(2, 1, 1));
        expect(cube.shape).toBeNull();
        cube.setShape({ width: 4 });
        expect(cube.model.geometry.boundingBox.max[0]).toBe(1);
    });

    it('shows a row for each parameter that does something, and none is a Sequencer track', () => {
        const keys = (n: ModelNode) => shownProperties(n).filter(r => r.decl.title === 'Shape').map(r => r.prop.key.slice('shape.'.length));
        const stairs = node('stairs');
        expect(keys(stairs)).toEqual(['steps', 'width', 'height', 'depth', 'underside', 'origin']);
        stairs.setShape({ underside: 'open' });
        expect(keys(stairs)).toContain('treadThickness');
        expect(keys(node('icosahedron'))).toEqual(['radius', 'detail', 'origin']);
        expect(keys(new ClothNode('cloth'))).toEqual([]);
        expect(keyableProperties(stairs).filter(p => p.path.startsWith('shape'))).toEqual([]);
    });
});
