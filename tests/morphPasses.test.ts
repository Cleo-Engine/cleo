import { describe, it, expect, beforeAll } from 'vitest';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Geometry } from '../src/core/geometry';
import { Material } from '../src/graphics/material';
import { AnimatedModel, morphOnlyJoints, morphOnlySkin } from '../src/animation/animatedModel';
import { morphTargetsFromDense, MORPH_PAGE_VERTICES, MORPH_RESULT_FLOATS } from '../src/animation/morphTargets';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { MorphPasses, MORPH_LOD } from '../src/graphics/render/morphs';

/**
 * The morph pass: once a frame, a model whose weights changed gets them summed into its mesh's spare result
 * buffer — only the pages a weighted morph touches, plus those that buffer last left non-zero — and that buffer
 * becomes the current one (the other is last frame's, for motion). Unchanged, last frame's is this frame's.
 */

const writes: { offset: number; floats: number }[] = [];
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
            : key === 'bufferSubData' ? (_target: number, offset: number, data: ArrayBufferView) => { writes.push({ offset, floats: data.byteLength / 4 }); }
            : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

const VERTICES = 600;   // three pages of 256
function face(): ModelNode {
    const positions = new Float32Array(VERTICES * 3).map((_, i) => i * 0.001);
    const indices = Array.from({ length: VERTICES - 2 }, (_, i) => [0, i + 1, i + 2]).flat();
    const g = new Geometry(positions, new Float32Array(VERTICES * 3), new Float32Array(VERTICES * 2), undefined, undefined, indices, true);
    const j = morphOnlyJoints(VERTICES);
    const model = new AnimatedModel(g, Material.PBR({}), morphOnlySkin(), j.jointIndices, j.jointWeights, []);
    const jaw = new Float32Array(VERTICES * 3); jaw[10 * 3 + 1] = -1;            // page 0
    const smile = new Float32Array(VERTICES * 3); smile[550 * 3] = 1;           // page 2
    model.morphTargets = morphTargetsFromDense(['jawOpen', 'smile'], [jaw, smile], null, VERTICES);
    const node = new ModelNode('Face', model);
    node.cameraVisible = true;
    node.cameraDistance = 1;
    return node;
}

describe('MorphPasses', () => {
    it('writes nothing for a model whose morphs all rest at 0', () => {
        const node = face(), pass = new MorphPasses();
        pass.update({ models: [node] });
        expect(pass.written.has(node)).toBe(false);
        expect(node.model.mesh.morphBuffer).toBeNull();
    });

    it('writes the pages a weighted morph touches, then holds when nothing changes', () => {
        const node = face(), pass = new MorphPasses();
        node.setMorph('jawOpen', 1);
        pass.update({ models: [node] });
        expect(pass.written.has(node)).toBe(true);
        expect(pass.uploadedFloats).toBe(MORPH_PAGE_VERTICES * MORPH_RESULT_FLOATS);        // page 0 only
        const mesh = node.model.mesh;
        expect(mesh.morphBuffer).not.toBeNull();
        expect(mesh.prevMorphBuffer).not.toBe(mesh.morphBuffer);                          // it moved this frame
        pass.update({ models: [node] });
        expect(pass.written.has(node)).toBe(false);
        expect(mesh.prevMorphBuffer).toBe(mesh.morphBuffer);                              // held: no motion
    });

    it('clears what a buffer’s last write left when the morph moves on', () => {
        const node = face(), pass = new MorphPasses();
        node.setMorph('jawOpen', 1);
        pass.update({ models: [node] });                // buffer A: page 0
        node.setMorph('jawOpen', null); node.setMorph('smile', 1);
        pass.update({ models: [node] });                // buffer B: page 2 (B never held page 0)
        node.setMorph('smile', 0.5);
        writes.length = 0;
        pass.update({ models: [node] });                // buffer A again: page 2, and page 0 cleared
        const pages = new Set(writes.map(w => Math.floor(w.offset / 4 / (MORPH_PAGE_VERTICES * MORPH_RESULT_FLOATS))));
        expect(pages).toEqual(new Set([0, 2]));
    });

    it('lets a far, unseen model wait, and catches it up when seen', () => {
        const node = face(), pass = new MorphPasses();
        node.cameraVisible = false; node.cameraDistance = 100;
        node.setMorph('jawOpen', 1);
        pass.update({ models: [node] });
        expect(pass.written.has(node)).toBe(false);
        node.cameraVisible = true; node.cameraDistance = 1;
        pass.update({ models: [node] });
        expect(pass.written.has(node)).toBe(true);
    });

    it('never moves the cloth’s vertices', () => {
        const node = face(), pass = new MorphPasses();
        (node.model as AnimatedModel).skinnedCloth = { vertices: [10], weights: [1] } as any;
        node.setMorph('jawOpen', 1);
        pass.update({ models: [node] });
        expect(pass.written.has(node)).toBe(false);     // the only vertex jawOpen moves is the cloth's: nothing to draw
    });

    it('gives a departed model’s buffers back', () => {
        const node = face(), pass = new MorphPasses();
        node.setMorph('jawOpen', 1);
        pass.update({ models: [node] });
        for (let i = 0; i < 121; i++) pass.update({ models: [] });
        expect(node.model.mesh.morphBuffer).toBeNull();
    });
});

describe('morph detail by distance', () => {
    it('writes a far model every other frame, leaves out a sub-pixel morph, and rewrites it in full up close', () => {
        const node = face(), pass = new MorphPasses();
        node.model.morphTargets = morphTargetsFromDense(['jawOpen', 'smile'], [
            (() => { const a = new Float32Array(VERTICES * 3); a[10 * 3 + 1] = -1; return a; })(),       // a 1 m move, page 0
            (() => { const a = new Float32Array(VERTICES * 3); a[550 * 3] = 0.001; return a; })(),       // a 1 mm move, page 2
        ], null, VERTICES);
        node.cameraDistance = 30;   // past `fullDistance`: every 2nd frame
        node.setMorph('jawOpen', 1); node.setMorph('smile', 1);
        let writes = 0;
        for (let f = 0; f < 4; f++) { pass.update({ models: [node] }); if (pass.written.has(node)) writes++; node.setMorph('jawOpen', f % 2 ? 1 : 0.9); }
        expect(writes).toBe(2);
        // At 30 m a 1 mm move is under a pixel: only the jaw's page was summed.
        node.setMorph('jawOpen', 0.5);
        for (let f = 0; f < 2 && !pass.written.has(node); f++) pass.update({ models: [node] });
        expect(pass.uploadedFloats).toBe(MORPH_PAGE_VERTICES * MORPH_RESULT_FLOATS);
        // Near again: written at once, the small morph with it.
        node.cameraDistance = 2;
        pass.update({ models: [node] });
        expect(pass.written.has(node)).toBe(true);
        expect(pass.uploadedFloats).toBeGreaterThan(MORPH_PAGE_VERTICES * MORPH_RESULT_FLOATS);
    });

    it('keeps full detail when it is off', () => {
        const node = face(), pass = new MorphPasses();
        node.cameraDistance = 100;
        MORPH_LOD.enabled = false;
        try {
            for (let f = 0; f < 3; f++) { node.setMorph('jawOpen', 0.2 + f * 0.1); pass.update({ models: [node] }); expect(pass.written.has(node)).toBe(true); }
        } finally { MORPH_LOD.enabled = true; }
    });
});
