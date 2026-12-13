import { describe, it, expect, beforeAll } from 'vitest';
import { mat4, vec3 } from 'gl-matrix';
import './helpers/features';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Geometry } from '../src/core/geometry';
import { Model } from '../src/graphics/model';
import { AnimatedModel } from '../src/animation/animatedModel';
import { Material } from '../src/graphics/material';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { Node } from '../src/core/scene/nodes/node';
import { Raycaster } from '../src/core/raycaster';
import { BVH } from '../src/core/bvh';

// Picking a PART of a model: the triangle and sub-mesh under a ray, on a model's own geometry (skinned ones
// too), passing through the sub-meshes and nodes Studio hid in a model tab -- which are never saved.

beforeAll(() => {
    let n = 0;
    const constants: Record<string, number> = {
        UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
        ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    };
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
    const gl = new Proxy({}, {
        get: (_t, key: string) => (key in constants ? constants[key] : objects.has(key) ? () => ({ id: ++n }) : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

/**
 * Two unit quads facing +Z, one behind the other: range 0 at z = 0, range 1 at z = -1. A ray down -Z through
 * (0.5, 0.5) crosses range 0 first.
 */
function stacked(): Geometry {
    const positions = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, -1, 1, 0, -1, 1, 1, -1, 0, 1, -1];
    const normals = new Array(24).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0));
    const uvs = new Array(16).fill(0);
    return new Geometry(positions, normals, uvs, undefined, undefined, [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7], true);
}
const materials = () => [Material.PBR({ baseColor: [1, 0, 0] }), Material.PBR({ baseColor: [0, 0, 1] })];
const ranges = () => [{ start: 0, count: 6 }, { start: 6, count: 6 }];
const node = (skinned = false) => new ModelNode('part', skinned
    ? new AnimatedModel(stacked(), materials(), undefined, undefined, undefined, [], ranges())
    : new Model(stacked(), materials(), ranges()));
const down = (x = 0.5, y = 0.5) => ({ origin: vec3.fromValues(x, y, 5), direction: vec3.fromValues(0, 0, -1) });

describe('BVH.raycast accept', () => {
    it('gives the nearest triangle the test accepts, passing the ones it refuses', () => {
        const g = stacked();
        const bvh = BVH.fromBuffers(g.positions, g.indices);
        const ray = down();
        expect(bvh.raycast(ray.origin, ray.direction)!.triangle).toBeLessThan(2);
        const behind = bvh.raycast(ray.origin, ray.direction, t => t >= 2)!;
        expect(behind.triangle).toBeGreaterThanOrEqual(2);
        expect(behind.t).toBeCloseTo(6);
        expect(bvh.raycast(ray.origin, ray.direction, () => false)).toBeNull();
    });
});

describe('ModelNode.raycastGeometry', () => {
    it('names the triangle and sub-mesh hit, with a world distance and point', () => {
        const hit = node().raycastGeometry(down())!;
        expect(hit.submesh).toBe(0);
        expect(hit.distance).toBeCloseTo(5);
        expect(Array.from(hit.point).map(v => +v.toFixed(4))).toEqual([0.5, 0.5, 0]);
    });

    it('follows the node through its world transform and scale', () => {
        const n = node();
        n.setPosition(vec3.fromValues(10, 0, 0));
        n.setScale(vec3.fromValues(2, 2, 2));
        n.updateTransforms(null);
        expect(n.raycastGeometry(down(0.5, 0.5))).toBeNull();     // the quad now spans x 10..12
        const hit = n.raycastGeometry(down(11, 1))!;
        expect(hit.submesh).toBe(0);
        expect(hit.distance).toBeCloseTo(5);
        expect(n.raycastGeometry(down(11, 1), {})!.point[0]).toBeCloseTo(11);
    });

    it('passes through a hidden sub-mesh to the one behind, unless asked for hidden ones too', () => {
        const n = node();
        n.setHiddenSubmeshes([0]);
        const hit = n.raycastGeometry(down())!;
        expect(hit.submesh).toBe(1);
        expect(hit.distance).toBeCloseTo(6);
        expect(n.raycastGeometry(down(), { includeHidden: true })!.submesh).toBe(0);
        n.setHiddenSubmeshes([0, 1]);
        expect(n.raycastGeometry(down())).toBeNull();
        n.setHiddenSubmeshes(null);
        expect(n.raycastGeometry(down())!.submesh).toBe(0);
    });

    it('picks a skinned model on its own geometry, in the frame its skin draws it', () => {
        const n = node(true);
        expect(n.getBVH()).toBeNull();                      // a scene ray only boxes a skinned model ...
        expect(n.raycastGeometry(down())!.submesh).toBe(0); // ... a part pick reads its triangles
        // An animator holding a palette that scales by 2 (a skeleton in other units than its mesh).
        const palette = mat4.fromScaling(mat4.create(), [2, 2, 2]);
        (n as unknown as { _animator: unknown })._animator = { getFinalBoneMatrices: () => [palette] };
        expect(n.raycastGeometry(down(1.5, 1.5))!.submesh).toBe(0);
        expect(Array.from(n.drawnTransform()).slice(0, 1)[0]).toBeCloseTo(2);
    });

    it('never hits a node the editor hid, nor one not drawn', () => {
        const n = node();
        n.editorHidden = true;
        expect(n.raycastGeometry(down())).toBeNull();
        n.editorHidden = false;
        n.visible = false;
        expect(n.raycastGeometry(down())).toBeNull();
    });

    it('bounds sub-meshes in the world', () => {
        const n = node();
        n.setPosition(vec3.fromValues(0, 3, 0));
        n.updateTransforms(null);
        const back = n.getSubmeshBounds([1])!;
        expect(Array.from(back.min)).toEqual([0, 3, -1]);
        expect(Array.from(back.max)).toEqual([1, 4, -1]);
        const all = n.getSubmeshBounds()!;
        expect(all.min[2]).toBe(-1);
        expect(all.max[2]).toBe(0);
    });
});

describe('Node.editorHidden', () => {
    it('hides the node alone, without an event, and leaves the authored visibility and its children', () => {
        const parent = new Node('parent');
        const child = new Node('child');
        parent.addChild(child);
        parent.editorHidden = true;
        expect(parent.visible).toBe(false);
        expect(parent.branchVisible).toBe(true);
        expect(parent.authoredVisible).toBe(true);
        expect(child.visible).toBe(true);
        // Setting the authored flag does not clear the editor's.
        parent.visible = true;
        expect(parent.visible).toBe(false);
        parent.editorHidden = false;
        expect(parent.visible).toBe(true);
    });

    it('is never saved, and neither are hidden sub-meshes', () => {
        const n = node();
        n.editorHidden = true;
        n.setHiddenSubmeshes([1]);
        const json = JSON.stringify(n.serialize());
        expect(json).not.toMatch(/editorHidden|hiddenSubmeshes/);
        expect((n.serialize() as { visible?: boolean }).visible).not.toBe(false);
    });

    it('counts a change of hidden sub-meshes, and nothing else', () => {
        const n = node();
        const v0 = n.hiddenSubmeshesVersion;
        n.setHiddenSubmeshes([1]);
        n.setHiddenSubmeshes([1]);
        expect(n.hiddenSubmeshesVersion).toBe(v0 + 1);
        expect(n.isSubmeshHidden(1)).toBe(true);
        n.setHiddenSubmeshes([]);
        expect(n.hiddenSubmeshes).toBeNull();
        expect(n.hiddenSubmeshesVersion).toBe(v0 + 2);
    });
});

describe('Raycaster.raycast and hidden parts', () => {
    it('skips a node the editor hid, and passes through hidden sub-meshes of a static model', () => {
        const n = node();
        n.updateTransforms(null);
        const ray = down();
        expect(Raycaster.raycast(ray, [n])[0]?.triangle).toBeLessThan(2);
        n.setHiddenSubmeshes([0]);
        expect(Raycaster.raycast(ray, [n])[0]?.triangle).toBeGreaterThanOrEqual(2);
        n.editorHidden = true;
        expect(Raycaster.raycast(ray, [n])).toEqual([]);
    });
});
