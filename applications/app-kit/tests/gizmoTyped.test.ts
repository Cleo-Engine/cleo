import { describe, expect, it } from 'vitest';
import { quat, vec3 } from 'gl-matrix';
import { acceptsTyped, beginDrag, solveTyped } from '../src/gizmo/gizmoDrag';

// Numeric entry: a number typed during a drag sets it exactly, in metres, degrees or a factor.

const frame = { origin: vec3.fromValues(1, 0, 0), axes: [vec3.fromValues(1, 0, 0), vec3.fromValues(0, 1, 0), vec3.fromValues(0, 0, 1)] as [vec3, vec3, vec3], scale: 1, toCamera: vec3.fromValues(0, 0, 1) };
const target = {
    worldPosition: vec3.fromValues(1, 0, 0), worldQuaternion: quat.create(), localPosition: vec3.fromValues(1, 0, 0),
    localScale: vec3.fromValues(1, 2, 1), parentWorldTransform: null, parentWorldQuaternion: quat.create(),
};
const view = { viewProj: new Float32Array(16), viewportWidth: 100, viewportHeight: 100, cursor: { x: 50, y: 50 }, cursorDelta: { x: 0, y: 0 } };

describe('numeric entry', () => {
    it('moves along an axis by the metres typed', () => {
        const s = beginDrag('x', 'position', 'world', frame, target, [1.5, 0, 5], [0, 0, -1], view);
        expect(acceptsTyped(s)).toBe(true);
        const r = solveTyped(s, 2.5)!;
        expect(r.patch.kind).toBe('position');
        expect(Array.from((r.patch as any).local)).toEqual([3.5, 0, 0]);
    });

    it('turns by the degrees typed and scales by the factor typed', () => {
        const rot = beginDrag('y', 'rotation', 'world', frame, target, [1.9, 0, 5], [0, 0, -1], view);
        const q = (solveTyped(rot, 90)!.patch as any).localQuat;
        const f = vec3.transformQuat(vec3.create(), [0, 0, 1], q);
        expect(f[0]).toBeCloseTo(1);
        const sc = beginDrag('y', 'scale', 'local', frame, target, [1, 0.5, 5], [0, 0, -1], view);
        expect(Array.from((solveTyped(sc, 3)!.patch as any).local)).toEqual([1, 6, 1]);
    });

    it('takes no number for a move in a plane or the screen', () => {
        const s = beginDrag('xy', 'position', 'world', frame, target, [1.2, 0.2, 5], [0, 0, -1], view);
        expect(acceptsTyped(s)).toBe(false);
        expect(solveTyped(s, 1)).toBeNull();
        expect(solveTyped(beginDrag('x', 'position', 'world', frame, target, [1.5, 0, 5], [0, 0, -1], view), Number.NaN)).toBeNull();
    });
});
