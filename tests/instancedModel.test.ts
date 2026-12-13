import { describe, expect, it, beforeAll } from 'vitest';
import { mat4, quat, vec3 } from 'gl-matrix';
import './helpers/features';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Scene } from '../src/core/scene/scene';
import { Node } from '../src/core/scene/nodes/node';
import { InstancedModelNode, type InstancedModelPrototype } from '../src/core/scene/nodes/instancedModelNode';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { Raycaster } from '../src/core/raycaster';
import { Model } from '../src/graphics/model';
import { Geometry } from '../src/core/geometry';
import { Material } from '../src/graphics/material';
import { FoliageLayer, foliageEffectiveCull } from '../src/terrain/foliage';
import { collectFoliageLayers } from '../src/graphics/render/foliageLayers';
import { usageFromSceneJson } from '../src/graphics/programUsage';
import { featureOfNodeType, enabledFeatures } from '../src/modules/catalog';

// The Instanced Model (core/scene/nodes/instancedModelNode.ts): many copies of one model, hand-placed, drawn through
// the foliage renderer. What it saves, how its node-space instances reach the layer the renderer draws (the node's
// world transform folded in, about the prototype's pivot), how a ray finds one instance, and how a placed foliage
// layer differs from a landscape's plants.

beforeAll(() => {
    let n = 0;
    const constants: Record<string, number> = {
        UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
        ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    };
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
    const gl = new Proxy({}, {
        get: (_t, key: string) => (key in constants ? constants[key]
            : objects.has(key) ? () => ({ id: ++n })
            : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

/** A 1 m box standing on its base, offset 2 m along +x from its own origin (so the pivot matters). */
const boxJson = () => {
    const g = Geometry.Cube();
    const p = g.positions;
    for (let i = 0; i < p.length; i += 3) { p[i] += 2; p[i + 1] += 0.5; }
    return new Model(g, Material.Basic({ color: [1, 1, 1] })).serialize();
};

const prototype = (pivot: [number, number, number] = [2, 0, 0]): InstancedModelPrototype =>
    ({ kind: 'mesh', name: 'Box', modelId: 'box-1', models: [boxJson()], pivot, sourceHash: 'h1' });

function node(): InstancedModelNode {
    const n = new InstancedModelNode('Rocks');
    n.modelId = 'box-1';
    n.setPrototype(prototype());
    return n;
}

/** What instance `i` should draw its prototype with: N · T(p) · R(q) · s · T(−pivot). */
function expected(n: InstancedModelNode, i: number): mat4 {
    const inst = n.getInstance(i)!;
    const m = mat4.fromRotationTranslationScale(mat4.create(), inst.rotation, inst.position, [inst.scale, inst.scale, inst.scale]);
    mat4.multiply(m, n.worldTransform, m);
    const pv = n.prototype!.pivot!;
    return mat4.translate(m, m, [-pv[0], -pv[1], -pv[2]]);
}

/** The matrix the layer will draw instance `i` with (cells hold them in a hashed order; find by position). */
function drawn(layer: FoliageLayer, at: ArrayLike<number>): Float32Array | null {
    for (const c of layer.cells)
        for (let j = 0; j < c.count; j++) {
            const m = c.matrices.subarray(j * 16, j * 16 + 16);
            if (Math.hypot(m[12] - at[0], m[13] - at[1], m[14] - at[2]) < 1e-4) return m;
        }
    return null;
}

const close = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-4) => {
    for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i], Math.round(-Math.log10(eps)));
};

describe('the Instanced Model node', () => {
    it('saves its model, prototype, instances and settings, and reads them back', () => {
        const n = node();
        n.addInstance([1, 0, 2], quat.setAxisAngle(quat.create(), [0, 1, 0], 0.7), 1.5);
        n.addInstance([-3, 1, 0]);
        n.castShadows = false;
        n.cullDistance = 80;
        n.collision = { shape: 'cylinder', radius: 0.4, height: 2 };
        const json = (n as any)._serializePayload();
        expect(json.instancedModel.modelId).toBe('box-1');
        // By reference: a snapshot does not copy the geometry.
        expect(json.instancedModel.prototype).toBe(n.prototype);
        expect(typeof json.instancedModel.instances).toBe('string');

        const parent = new Node('root');
        InstancedModelNode.parse(parent, { name: 'Rocks', id: 'r1', type: 'instancedModel', ...json });
        const back = parent.children[0] as InstancedModelNode;
        expect(back).toBeInstanceOf(InstancedModelNode);
        expect(back.instanceCount).toBe(2);
        expect(Array.from(back.getRecords())).toEqual(Array.from(n.getRecords()));
        expect(back.castShadows).toBe(false);
        expect(back.cullDistance).toBe(80);
        expect(back.collision?.shape).toBe('cylinder');
        expect(back.modelId).toBe('box-1');
    });

    it('is parsed by type through the installed feature', () => {
        const parent = new Node('root');
        const n = node();
        n.addInstance([0, 0, 0]);
        parseNodeJson(parent, { name: 'R', id: 'r2', type: 'instancedModel', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
            children: [], ...(n as any)._serializePayload() });
        expect(parent.children[0]).toBeInstanceOf(InstancedModelNode);
        expect(featureOfNodeType('instancedModel')?.id).toBe('instancing');
    });

    it('folds its world transform into each instance, turning about the pivot', () => {
        const n = node();
        n.setPosition([10, 0, -4]);
        n.setRotation([0, 30, 0]);
        n.setScale([2, 2, 2]);
        n.updateTransforms();
        n.addInstance([1, 0, 0], quat.setAxisAngle(quat.create(), [0, 0, 1], 0.5), 0.75);
        n.addInstance([-2, 0, 3], quat.create(), 1.25);
        const layer = n.foliageLayer!;
        expect(layer.count).toBe(2);
        expect(layer.explicitRotations).toBe(true);
        expect(layer.placed).toBe(true);
        for (let i = 0; i < 2; i++) {
            const want = expected(n, i);
            const got = drawn(layer, [want[12], want[13], want[14]]);
            expect(got, `instance ${i}`).not.toBeNull();
            close(got!, want);
        }
        // The instance's pivot is where it stands, in the world.
        const frame = mat4.create();
        n.instanceFrame(0, frame);
        const pivot = vec3.transformMat4(vec3.create(), [1, 0, 0], n.worldTransform);
        close([frame[12], frame[13], frame[14]], pivot);
    });

    it('re-bakes only when its instances or its transform change', () => {
        const n = node();
        n.addInstance([0, 0, 0]);
        const v0 = n.foliageLayer!.version;
        expect(n.foliageLayer!.version).toBe(v0);
        n.setPosition([5, 0, 0]);
        n.updateTransforms();
        const v1 = n.foliageLayer!.version;
        expect(v1).toBeGreaterThan(v0);
        n.setInstance(0, [1, 0, 0]);
        expect(n.foliageLayer!.version).toBeGreaterThan(v1);
    });

    it('takes its draw distance as its instances’ cull, never as the whole node’s', () => {
        const n = node();
        n.drawDistance = 120;
        expect(n.cullDistance).toBe(120);
        expect(n.foliageLayer!.cullDistance).toBe(120);
        const json = (n as any)._serializePayload();
        expect(json.instancedModel.cullDistance).toBe(120);
        // A placed layer with no cull of its own is never culled by distance (a plant layer would be at the scene's).
        n.drawDistance = 0;
        expect(foliageEffectiveCull(n.foliageLayer!, 65)).toBe(0);
    });

    it('is hit by a ray on an instance, and not in the empty space its bounds span', () => {
        const n = node();
        n.addInstance([0, 0, 0]);
        n.addInstance([20, 0, 0]);
        n.updateTransforms();
        // The box stands 1.5..2.5 m along x from each instance's pivot... minus the pivot (2): -0.5..0.5 round it.
        const down = { origin: vec3.fromValues(0, 10, 0), direction: vec3.fromValues(0, -1, 0) };
        const hit = Raycaster.raycast(down, [n])[0];
        expect(hit?.node).toBe(n);
        expect(hit?.instance).toBe(0);
        const between = { origin: vec3.fromValues(10, 10, 0), direction: vec3.fromValues(0, -1, 0) };
        expect(Raycaster.raycast(between, [n])).toHaveLength(0);
        const box = n.getBoundingBox();
        expect(box.min[0]).toBeLessThan(0);
        expect(box.max[0]).toBeGreaterThan(20);
    });

    it('is listed by the scene, its layer collected with the landscapes’', () => {
        const scene = new Scene();
        const n = node();
        n.addInstance([0, 0, 0]);
        scene.root.addChild(n);
        expect([...scene.instancedModels]).toEqual([n]);
        const layers = collectFoliageLayers(scene, []);
        expect(layers).toEqual([n.foliageLayer]);
        n.visible = false;
        expect(collectFoliageLayers(scene, [])).toEqual([]);
        scene.dispose();
    });

    it('draws through the foliage programs, from a feature Landscape depends on', () => {
        const use = { names: new Set<string>() } as any;
        usageFromSceneJson({ type: 'instancedModel', instancedModel: {} }, use);
        expect(use.names.has('pbrGeometryInstanced')).toBe(true);
        expect(use.names.has('foliageImpostorInstanced')).toBe(true);
        expect(use.names.has('terrain')).toBe(false);
        expect(enabledFeatures(['instancing']).has('landscape')).toBe(false);
        expect(enabledFeatures(['landscape']).has('instancing')).toBe(true);
    });
});

describe('a foliage layer placed whole', () => {
    const plain = () => FoliageLayer.Mesh('p', Model.parse(boxJson()));

    it('draws each instance with its own rotation, and drops it when anything else changes the instances', () => {
        const layer = plain();
        const q = quat.setAxisAngle(quat.create(), [1, 0, 0], Math.PI / 2);
        layer.setPlacements([0, 0, 0, 0, 2], q);
        const got = layer.instanceRotation(0, quat.create());
        close(got, q);
        expect(layer.params.maxScale).toBe(2);
        layer.pushInstance(1, 0, 1, 0, 1);
        layer.commit();
        expect(layer.explicitRotations).toBe(false);
    });

    it('pads its cells for an instance turned any way', () => {
        const layer = plain();
        // Lying on its side: the box reaches along y now, past where an upright one would.
        const q = quat.setAxisAngle(quat.create(), [0, 0, 1], Math.PI / 2);
        layer.setPlacements([0, 0, 0, 0, 1], q);
        const c = layer.cells[0];
        // Every corner of the turned box inside the cell's bounds.
        const proto = layer.prototypeBounds();
        for (let k = 0; k < 8; k++) {
            const p = vec3.fromValues(k & 1 ? proto.max[0] : proto.min[0], k & 2 ? proto.max[1] : proto.min[1], k & 4 ? proto.max[2] : proto.min[2]);
            vec3.transformQuat(p, p, q);
            for (let a = 0; a < 3; a++) {
                expect(p[a]).toBeGreaterThanOrEqual(c.min[a] - 1e-6);
                expect(p[a]).toBeLessThanOrEqual(c.max[a] + 1e-6);
            }
        }
    });

    it('picks a turned instance by its turned box', () => {
        const layer = plain();
        // Turned 180° about y: the box that stood at +2 m on x stands at -2 m.
        layer.setPlacements([0, 0, 0, 0, 1], quat.setAxisAngle(quat.create(), [0, 1, 0], Math.PI));
        expect(layer.pickInstance([-2, 10, 0], [0, -1, 0], 100)).not.toBeNull();
        expect(layer.pickInstance([2, 10, 0], [0, -1, 0], 100)).toBeNull();
    });
});

describe('an Instanced Model’s colliders', () => {
    /** A stand-in world: what is in it. */
    const fakePhysics = () => {
        const bodies = new Set<any>();
        return { bodies, addBody: (b: any) => { bodies.add(b) }, removeBody: (b: any) => { bodies.delete(b) } } as any;
    };

    it('stand every instance in the one shape, turned with it, owned by the node and named by instance', () => {
        const n = node();
        n.collision = { shape: 'box', width: 0.5, depth: 0.5, height: 1 };
        const tilt = quat.setAxisAngle(quat.create(), [1, 0, 0], 0.6);
        n.addInstance([0, 0, 0], tilt, 1);
        n.addInstance([50, 0, 0]);
        n.updateTransforms();
        const physics = fakePhysics();
        // Few instances: all of them collide, the camera's distance aside.
        n.updateColliders(physics, vec3.fromValues(1000, 0, 0));
        expect(physics.bodies.size).toBe(2);
        for (const body of physics.bodies) {
            expect(body.owner).toBe(n);
            const i = n.instanceOfBody(body);
            expect([0, 1]).toContain(i);
            const q = [body.quaternion.x ?? body.quaternion[0], body.quaternion.y ?? body.quaternion[1],
                       body.quaternion.z ?? body.quaternion[2], body.quaternion.w ?? body.quaternion[3]];
            if (i === 0) close(q, tilt, 1e-3);
        }
        n.disposeColliders(physics);
        expect(physics.bodies.size).toBe(0);
    });
});
