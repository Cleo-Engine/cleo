import { afterEach, describe, expect, it } from 'vitest';
import { mat4, quat, vec3 } from 'gl-matrix';
import { beginDrag, frameAxes, setGizmoSnapGrid, solveDrag, type DragTarget, type DragViewContext, type SnapGrid2D } from '../src/gizmo/gizmoDrag';
import { buildPickShapes, inPlanarSet, type GizmoFrame } from '../src/gizmo/gizmoPick';
import { handleSpecs } from '../src/gizmo/gizmoHandles';
import type { GizmoMode } from '../src/gizmo/types';

// The 2D view's gizmo (`planar`): the 3D gizmo's handles filtered to the XY plane, its centre moving in that plane,
// its moves keeping to the 2D grid absolutely (setGizmoSnapGrid), and its uniform scale leaving Z alone.

const MODES: GizmoMode[] = ['position', 'rotation', 'scale'];

/** An orthographic camera on +Z looking down -Z, as Studio's 2D view is. */
function orthoView(cursor = { x: 800, y: 450 }): DragViewContext {
    const view = mat4.lookAt(mat4.create(), [0, 0, 20], [0, 0, 0], [0, 1, 0]);
    const proj = mat4.ortho(mat4.create(), -16, 16, -9, 9, 0.1, 100);
    return { viewProj: mat4.multiply(mat4.create(), proj, view), viewportWidth: 1600, viewportHeight: 900, cursor, cursorDelta: { x: 0, y: 0 } };
}

const frameAt = (origin: [number, number, number]): GizmoFrame => ({
    origin: vec3.fromValues(...origin),
    axes: frameAxes('world', quat.create()),
    scale: 1,
    toCamera: vec3.fromValues(0, 0, 1),
});

const targetAt = (p: [number, number, number]): DragTarget => ({
    worldPosition: vec3.fromValues(...p),
    worldQuaternion: quat.create(),
    localPosition: vec3.fromValues(...p),
    localScale: vec3.fromValues(1, 1, 1),
    parentWorldTransform: null,
    parentWorldQuaternion: quat.create(),
});

const grid = (over: Partial<SnapGrid2D> = {}): SnapGrid2D => ({
    cell: [1, 1], origin: [0, 0], pixel: 1 / 16, gridAlways: false, pixelAlways: false, ...over,
});

/** Grab the centre at `from` and let go over `to` (rays straight down -Z, as an orthographic view casts them). */
function moveCentre(from: [number, number, number], to: [number, number], snap = false, planar = true) {
    const session = beginDrag('screen', 'position', 'world', frameAt(from), targetAt(from), [from[0], from[1], 30], [0, 0, -1], orthoView(), { planar });
    const out = solveDrag(session, [to[0], to[1], 30], [0, 0, -1], orthoView(), snap);
    if (out.patch.kind !== 'position') throw new Error('expected a position patch');
    return out.patch.local;
}

afterEach(() => setGizmoSnapGrid(null));

describe('the planar handle set', () => {
    it('keeps only the XY handles: moves and scales along X, Y, in the plane and from the centre; turns about Z', () => {
        expect(handleSpecs('position', true).map(s => s.id).sort()).toEqual(['screen', 'x', 'xy', 'y']);
        expect(handleSpecs('scale', true).map(s => s.id).sort()).toEqual(['screen', 'x', 'xy', 'y']);
        expect(handleSpecs('rotation', true).map(s => s.id)).toEqual(['z']);
    });

    it('draws exactly what it picks, in every mode', () => {
        const frame = frameAt([0, 0, 0]);
        for (const mode of MODES) {
            const drawn = handleSpecs(mode, true).map(s => s.id).sort();
            const picked = [...new Set(buildPickShapes(mode, frame, true).map(s => s.id))].sort();
            expect(picked, mode).toEqual(drawn);
            for (const id of picked) expect(inPlanarSet(mode, id)).toBe(true);
        }
    });

    it('leaves the 3D gizmo whole', () => {
        for (const mode of MODES) expect(handleSpecs(mode).length).toBeGreaterThan(handleSpecs(mode, true).length);
    });
});

describe('a planar move', () => {
    it('moves the centre in the XY plane, Z untouched', () => {
        const p = moveCentre([0.3, 0.2, 4], [2.55, -1.1]);
        expect(p[0]).toBeCloseTo(2.55, 4);
        expect(p[1]).toBeCloseTo(-1.1, 4);
        expect(p[2]).toBeCloseTo(4, 5);
    });

    it('lands a node that starts between cells on a cell line, with Alt (absolute, not by the delta)', () => {
        setGizmoSnapGrid(grid({ cell: [1, 1], origin: [0, 0] }));
        const p = moveCentre([0.3, 0.2, 0], [2.6, 1.1], true);
        // Moved by (2.3, 0.9) from (0.3, 0.2): a delta snap would leave it at (2.3, 1.2); the grid puts it on (3, 1).
        expect(p[0]).toBeCloseTo(3, 5);
        expect(p[1]).toBeCloseTo(1, 5);
    });

    it("keeps to the map's cells from the map's origin", () => {
        setGizmoSnapGrid(grid({ cell: [2, 1.5], origin: [0.5, 0.25] }));
        const p = moveCentre([0, 0, 0], [3.2, 1.4], true);
        expect(p[0]).toBeCloseTo(2.5, 5);
        expect(p[1]).toBeCloseTo(1.75, 5);
    });

    it('lands where in a cell the grid says: its middle, and its art pixels still from the lines', () => {
        setGizmoSnapGrid(grid({ cell: [2, 1], origin: [0.5, 0], landing: [1, 0.5], pixelAlways: true }));
        const p = moveCentre([0, 0, 0], [3.2, 1.2], true);
        expect(p[0]).toBeCloseTo(3.5, 5);
        expect(p[1]).toBeCloseTo(1.5, 5);
        const free = moveCentre([0, 0, 0], [3.2, 1.2], false);
        expect((free[0] - 0.5) * 16).toBeCloseTo(Math.round((3.2 - 0.5) * 16), 4);
    });

    it("lands a plane move on the centre of a non-square grid's cell (toCell), and an axis move on art pixels", () => {
        const toCell = (x: number, y: number): [number, number] => [Math.round(x - 0.5) + 0.5, Math.round(y) * 0.75];
        setGizmoSnapGrid(grid({ toCell, pixelAlways: true }));
        const p = moveCentre([0, 0, 0], [3.2, 1.4], true);
        expect(p[0]).toBeCloseTo(3.5, 5);
        expect(p[1]).toBeCloseTo(0.75, 5);
        // Along X only: whole art pixels, never the rectangle cells the grid no longer has.
        const session = beginDrag('x', 'position', 'world', frameAt([0, 0, 0]), targetAt([0, 0, 0]), [0, 0, 30], [0, 0, -1], orthoView(), { planar: true });
        const out = solveDrag(session, [1.03, 0, 30], [0, 0, -1], orthoView(), true);
        if (out.patch.kind !== 'position') throw new Error('expected a position patch');
        expect(out.patch.local[0] * 16).toBeCloseTo(Math.round(1.03 * 16), 4);
    });

    it('snaps to cells without Alt while grid snap is on', () => {
        setGizmoSnapGrid(grid({ gridAlways: true }));
        const p = moveCentre([0, 0, 0], [1.4, 2.6], false);
        expect(p[0]).toBeCloseTo(1, 5);
        expect(p[1]).toBeCloseTo(3, 5);
    });

    it('lands on whole art pixels with pixel snap on, and on cells while Alt is held', () => {
        setGizmoSnapGrid(grid({ pixel: 1 / 16, pixelAlways: true }));
        const free = moveCentre([0, 0, 0], [1.03, 0.51], false);
        expect(free[0] * 16).toBeCloseTo(Math.round(1.03 * 16), 4);
        expect(free[1] * 16).toBeCloseTo(Math.round(0.51 * 16), 4);
        const alt = moveCentre([0, 0, 0], [1.03, 0.51], true);
        expect(alt[0]).toBeCloseTo(1, 5);
        expect(alt[1]).toBeCloseTo(1, 5);
    });

    it('moves freely with no snap on and no Alt', () => {
        setGizmoSnapGrid(grid());
        const p = moveCentre([0, 0, 0], [1.037, 0.511], false);
        expect(p[0]).toBeCloseTo(1.037, 4);
        expect(p[1]).toBeCloseTo(0.511, 4);
    });

    it('snaps along one world axis onto that axis\'s lines only', () => {
        setGizmoSnapGrid(grid({ cell: [1, 1], origin: [0, 0] }));
        const from: [number, number, number] = [0.3, 0.2, 0];
        // Grabbed on the X arrow, approached from +Z, released 2.1 further along it.
        const session = beginDrag('x', 'position', 'world', frameAt(from), targetAt(from), [from[0] + 0.5, from[1], 30], [0, 0, -1], orthoView(), { planar: true });
        const out = solveDrag(session, [from[0] + 0.5 + 2.1, from[1], 30], [0, 0, -1], orthoView(), true);
        if (out.patch.kind !== 'position') throw new Error('expected a position patch');
        expect(out.patch.local[0]).toBeCloseTo(2, 5);
        expect(out.patch.local[1]).toBeCloseTo(0.2, 5);
    });
});

describe('a planar scale', () => {
    it('scales X and Y from the centre and leaves Z (a sprite\'s depth) alone', () => {
        const view = orthoView({ x: 900, y: 450 });
        const session = beginDrag('screen', 'scale', 'local', frameAt([0, 0, 0]), targetAt([0, 0, 0]), [0.2, 0.2, 30], [0, 0, -1], view, { planar: true });
        const out = solveDrag(session, [0.2, 0.2, 30], [0, 0, -1], { ...view, cursor: { x: 1000, y: 450 } }, false);
        if (out.patch.kind !== 'scale') throw new Error('expected a scale patch');
        expect(out.patch.local[0]).toBeGreaterThan(1);
        expect(out.patch.local[1]).toBeCloseTo(out.patch.local[0], 6);
        expect(out.patch.local[2]).toBeCloseTo(1, 6);
    });
});
