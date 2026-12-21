import { describe, it, expect, beforeAll } from 'vitest';
import { mat4, vec3 } from 'gl-matrix';
import './helpers/features';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Geometry } from '../src/core/geometry';
import { AnimatedModel, type Skin } from '../src/animation/animatedModel';
import { Material } from '../src/graphics/material';
import { ModelNode, skinRestTransform, SKINNED_BOUNDS_MARGIN } from '../src/core/scene/nodes/modelNode';

// A skeleton rooted at a joint no vertex follows, whose inverse bind is identity, under a 0.01 armature: the
// weighted joints' inverse binds cancel the 0.01 (the mesh is in metres), the root's does not. Measuring the
// mesh through joint 0 made it a hundred times smaller than it is drawn: its selection outline, its bounds
// and the import's "Normalize size" (which then scaled it up a hundredfold) all went through that matrix.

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

/** Node 0 the 0.01 armature, node 1 the unweighted root joint, node 2 the hips 100 cm up. */
function rootedSkin(): Skin {
    const armature = mat4.fromScaling(mat4.create(), [0.01, 0.01, 0.01]);
    const hips = mat4.fromTranslation(mat4.create(), [0, 100, 0]);
    const hipsBind = mat4.invert(mat4.create(), mat4.multiply(mat4.create(), armature, hips));
    return {
        joints: [
            { nodeIndex: 1, inverseBindMatrix: mat4.create(), parentIndex: 0 },
            { nodeIndex: 2, inverseBindMatrix: hipsBind, parentIndex: 1 },
        ],
        nodeParents: new Map([[1, 0], [2, 1]]),
        nodeTransforms: new Map([[0, armature], [1, mat4.create()], [2, hips]]),
    };
}

/** A quad 1.8 m tall in metres, every vertex on joint `joint`. */
function rootedModel(joint = 1): AnimatedModel {
    const positions = [-0.5, 0, 0, 0.5, 0, 0, 0.5, 1.8, 0, -0.5, 1.8, 0];
    const normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
    const uvs = new Array(8).fill(0);
    const geometry = new Geometry(positions, normals, uvs, undefined, undefined, [0, 1, 2, 0, 2, 3], true);
    const indices = new Float32Array(16);
    const weights = new Float32Array(16);
    for (let v = 0; v < 4; v++) { indices[v * 4] = joint; weights[v * 4] = 1; }
    return new AnimatedModel(geometry, Material.PBR({}), rootedSkin(), indices, weights, []);
}

describe('AnimatedModel.restJoint', () => {
    it('is the joint carrying the most vertex weight, not joint 0', () => {
        expect(rootedModel(1).restJoint).toBe(1);
    });

    it('is 0 for a mesh whose weights all sit on joint 0', () => {
        expect(rootedModel(0).restJoint).toBe(0);
    });

    it('follows weights edited live', () => {
        const model = rootedModel(1);
        expect(model.restJoint).toBe(1);
        model.setJointWeights(new Float32Array(16), new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]));
        expect(model.restJoint).toBe(0);
    });
});

describe('skinRestTransform through the rest joint', () => {
    it('is identity (null) through a weighted joint whose inverse bind cancels the armature', () => {
        expect(skinRestTransform(rootedSkin(), 1)).toBeNull();
    });

    it('keeps the armature scale through the unweighted root: why joint 0 is the wrong one to ask', () => {
        const m = skinRestTransform(rootedSkin(), 0)!;
        expect(m).not.toBeNull();
        expect(m[0]).toBeCloseTo(0.01);
    });

    it('answers each joint of one skin on its own', () => {
        const skin = rootedSkin();
        expect(skinRestTransform(skin, 0)).not.toBeNull();
        expect(skinRestTransform(skin, 1)).toBeNull();
        expect(skinRestTransform(skin, 0)![5]).toBeCloseTo(0.01);
    });
});

describe('a ModelNode on such a skin', () => {
    it('is bounded, outlined and picked where its mesh is drawn', () => {
        const node = new ModelNode('rooted', rootedModel(1));
        node.updateTransforms();

        // The drawn transform is the hips' rest matrix: the mesh where its vertices say, at full size.
        const drawn = node.drawnTransform();
        for (let i = 0; i < 16; i++) expect(drawn[i]).toBeCloseTo(i % 5 === 0 ? 1 : 0);

        // The box is the vertices' own, inflated about its centre by the skinned margin.
        const box = node.getBoundingBox();
        expect((box.max[1] - box.min[1]) / SKINNED_BOUNDS_MARGIN).toBeCloseTo(1.8);
        expect((box.min[1] + box.max[1]) / 2).toBeCloseTo(0.9);

        const sphere = node.getBoundingSphere();
        const measured = sphere.radius / node.boundsMargin;
        expect(measured).toBeGreaterThan(0.9);
        expect(measured).toBeLessThan(1.1);
        expect(vec3.distance(sphere.center, [0, 0.9, 0])).toBeLessThan(1e-4);
    });
});
