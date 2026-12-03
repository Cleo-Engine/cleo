import { describe, it, expect } from 'vitest';
import { vec3, quat } from 'gl-matrix';
import {
    handleSpecs,
    placementFor,
    placeHandles,
    tintHandles,
    thickenHandles,
    wheelLook,
    AXIS_CSS_COLORS,
    CENTRE_CSS_COLOR,
    type GizmoHandle,
    type HandleSpec,
    type WheelParts,
} from '../src/gizmo/gizmoHandles';
import { planeQuadGeometry, type GizmoFrame } from '../src/gizmo/gizmoPick';
import { frameAxes } from '../src/gizmo/gizmoDrag';
import { GizmoGeometry } from '../src/gizmo/GizmoGeometry';

/**
 * Placement of the drawn handles.
 *
 * The contract worth defending here is that the drawn plane quad and the PICKABLE plane quad are the
 * same rectangle. They are computed from one call (`planeQuadGeometry`) precisely so they cannot drift,
 * and the test below is what keeps it that way — a drifted pair looks fine and simply refuses to grab.
 *
 * `buildHandles` itself is absent: a `Model` allocates GPU buffers on construction, so it needs a device
 * this suite deliberately does not have. Everything downstream of it takes the handle list as an argument
 * precisely so it can be driven by the stub below.
 */

/** A handle with just the surface `placeHandles` and `tintHandles` touch. */
function stubHandle(spec: HandleSpec): GizmoHandle {
    const node = {
        name: spec.name,
        visible: true,
        position: vec3.create(),
        quaternion: quat.create(),
        scale: vec3.fromValues(1, 1, 1),
        setPosition(p: vec3) { vec3.copy(this.position, p); return this; },
        setQuaternion(q: quat) { quat.copy(this.quaternion, q); return this; },
        setScale(s: vec3) { vec3.copy(this.scale, s); return this; },
    };
    // Stand-ins for the two prebuilt Geometry objects; `thickenHandles` only ever compares identity.
    const shapes = { rest: { id: 'rest' }, hover: spec.shape === 'quad' || spec.shape === 'sphere' ? null : { id: 'hover' } };
    const model = {
        geometry: shapes.rest,
        uploads: 0,
        setGeometry(g: unknown) { this.geometry = g; this.uploads++; },
    };
    return { spec, node, model, material: { properties: new Map<string, unknown>() }, shapes } as unknown as GizmoHandle;
}

const stubHandles = (mode: 'position' | 'rotation' | 'scale') => handleSpecs(mode).map(stubHandle);

const unit = (x: number, y: number, z: number) => vec3.normalize(vec3.create(), vec3.fromValues(x, y, z));

const frame = (over: Partial<GizmoFrame> = {}): GizmoFrame => ({
    origin: vec3.fromValues(2, -1, 4),
    axes: frameAxes('world', quat.create()),
    scale: 1.5,
    toCamera: unit(1, 1, 1),
    ...over,
});

describe('placementFor', () => {
    it('lays the drawn plane quad exactly over the pickable one', () => {
        const f = frame();
        for (const id of ['xy', 'yz', 'zx'] as const) {
            const spec = handleSpecs('position').find(s => s.id === id)!;
            const place = placementFor(spec, f);
            const quad = planeQuadGeometry(f, id);

            // The unit quad runs 0..1 on its local X and Z, so its four corners in world space are the
            // node's position plus the rotated, scaled unit square.
            const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, w]) => {
                const p = vec3.clone(place.position);
                const local = vec3.fromValues(u * place.scale, 0, w * place.scale);
                vec3.transformQuat(local, local, place.quaternion);
                return vec3.add(p, p, local);
            });

            // Every corner must sit at half-width from the pick quad's centre along both in-plane axes.
            for (const corner of corners) {
                const rel = vec3.subtract(vec3.create(), corner, quad.centre);
                expect(Math.abs(vec3.dot(rel, quad.u)), `${id} u`).toBeCloseTo(quad.half, 4);
                expect(Math.abs(vec3.dot(rel, quad.w)), `${id} w`).toBeCloseTo(quad.half, 4);
                expect(vec3.dot(rel, quad.normal), `${id} normal`).toBeCloseTo(0, 4);
            }
        }
    });

    it('hides a plane handle that is too edge-on to grab', () => {
        const spec = handleSpecs('position').find(s => s.id === 'xy')!;
        expect(placementFor(spec, frame()).visible).toBe(true);
        // Looking along +Y leaves the XY plane a sliver on screen.
        expect(placementFor(spec, frame({ toCamera: vec3.fromValues(0, 1, 0) })).visible).toBe(false);
    });

    it('aims an axis handle down its own axis and sits it on the gizmo origin', () => {
        const f = frame({ axes: frameAxes('local', quat.fromEuler(quat.create(), 0, 90, 0)) });
        const spec = handleSpecs('position').find(s => s.id === 'x')!;
        const place = placementFor(spec, f);

        // The geometry points along +Y before it is turned, so local +Y must land on the handle's axis.
        const aimed = vec3.transformQuat(vec3.create(), [0, 1, 0], place.quaternion);
        expect(vec3.dot(aimed, f.axes[0])).toBeCloseTo(1, 4);
        expect(Array.from(place.position)).toEqual(Array.from(f.origin));
        expect(place.scale).toBe(f.scale);
    });

    it('turns a wheel so its front quarter lies between the two axes on the viewer side', () => {
        // The wheel's face is drawn on the quarter from local +X to +Z. Those must land on the other two axes, signed
        // toward the camera, as the plane handles choose their quadrant: then every sector ends where the wheels cross.
        const local = frameAxes('local', quat.fromEuler(quat.create(), 20, 35, -10));
        for (const toCamera of [unit(0.3, 0.9, -0.4), unit(-1, 0.2, 0.6), unit(-0.5, -0.5, -0.7)]) {
            const f = frame({ axes: local, toCamera });
            for (const axis of [0, 1, 2]) {
                const place = placementFor(handleSpecs('rotation')[axis], f);
                const x = vec3.transformQuat(vec3.create(), [1, 0, 0], place.quaternion);
                const y = vec3.transformQuat(vec3.create(), [0, 1, 0], place.quaternion);
                const z = vec3.transformQuat(vec3.create(), [0, 0, 1], place.quaternion);
                expect(vec3.dot(y, f.axes[axis]), `axis ${axis} up`).toBeCloseTo(1, 4);
                for (const [name, v] of [['x', x], ['z', z]] as const) {
                    // On one of the two other axes (|cos| 1), and on the viewer's side of it.
                    const along = [0, 1, 2].filter(i => i !== axis).map(i => Math.abs(vec3.dot(v, f.axes[i])));
                    expect(Math.max(...along), `axis ${axis} ${name} on an axis`).toBeCloseTo(1, 4);
                    expect(vec3.dot(v, toCamera), `axis ${axis} ${name} toward camera`).toBeGreaterThanOrEqual(0);
                }
                expect(vec3.dot(x, z), `axis ${axis} x and z apart`).toBeCloseTo(0, 4);
            }
        }
    });

    it('keeps a wheel still while the viewer orbits within one octant', () => {
        // The sectors jump between quarters like the plane handles; they never slide round with the view.
        const spec = handleSpecs('rotation')[0];
        const a = placementFor(spec, frame({ toCamera: unit(0.3, 0.9, 0.4) }));
        const b = placementFor(spec, frame({ toCamera: unit(0.8, 0.2, 0.6) }));
        expect(Array.from(b.quaternion).map(v => +v.toFixed(5))).toEqual(Array.from(a.quaternion).map(v => +v.toFixed(5)));
        // ...and a different quarter once the view crosses one of the in-plane axes' planes.
        const c = placementFor(spec, frame({ toCamera: unit(0.3, -0.9, 0.4) }));
        expect(Array.from(c.quaternion).map(v => +v.toFixed(5))).not.toEqual(Array.from(a.quaternion).map(v => +v.toFixed(5)));
    });

    it('still gives a wheel a unit rotation when the camera looks straight down its axis', () => {
        const spec = handleSpecs('rotation')[1];
        const f = frame({ toCamera: vec3.fromValues(0, 1, 0) });
        const place = placementFor(spec, f);
        expect(quat.length(place.quaternion)).toBeCloseTo(1, 4);
        const thick = vec3.transformQuat(vec3.create(), [1, 0, 0], place.quaternion);
        expect(vec3.dot(thick, f.axes[1])).toBeCloseTo(0, 4);
    });

    it('leaves the centre handle unrotated on the origin', () => {
        const f = frame();
        const spec = handleSpecs('scale').find(s => s.id === 'screen')!;
        const place = placementFor(spec, f);
        expect(Array.from(place.position)).toEqual(Array.from(f.origin));
        expect(Array.from(place.quaternion)).toEqual([0, 0, 0, 1]);
    });
});

describe('placeHandles', () => {
    it('writes nothing on a second identical frame', () => {
        // Every Node setter emits SCENE_CHANGED and this runs once per animation frame, so an ungated
        // placement would push a steady stream of events through Studio bus for a still camera.
        const handles = stubHandles('position');
        const f = frame();
        placeHandles(handles, f, false);

        const writes = countWrites(handles, () => placeHandles(handles, f, false));
        expect(writes).toBe(0);

        // ...and does write when the frame actually moves.
        expect(countWrites(handles, () => placeHandles(handles, frame({ scale: 3 }), false))).toBeGreaterThan(0);
    });

    it('hides everything when asked, whatever the frame says', () => {
        const handles = stubHandles('position');
        placeHandles(handles, frame(), true);
        expect(handles.every(h => !h.node.visible)).toBe(true);
    });
});

describe('tintHandles', () => {
    it('brightens the hovered handle and leaves the rest alone', () => {
        const handles = stubHandles('position');
        tintHandles(handles, 'x', null);

        const x = handles.find(h => h.spec.id === 'x')!;
        const y = handles.find(h => h.spec.id === 'y')!;
        expect(colorOf(x)[0]).toBeGreaterThan(x.spec.color[0]);
        expect(colorOf(y)).toEqual(y.spec.color);
    });

    it('dims everything but the handle being dragged', () => {
        const handles = stubHandles('position');
        tintHandles(handles, null, 'z');

        const z = handles.find(h => h.spec.id === 'z')!;
        const y = handles.find(h => h.spec.id === 'y')!;
        expect(colorOf(z)[2]).toBeGreaterThan(z.spec.color[2]);
        expect(colorOf(y)[1]).toBeLessThan(y.spec.color[1]);
    });
});

describe('rotation wheels', () => {
    // A wheel's face is drawn on the half facing the viewer and its back half as a thin ring; the active wheel (dragged,
    // else hovered) is drawn whole, and the others fade.
    const sideOn = 0.3;

    it('draws a resting wheel seen side-on as a front band and a back ring', () => {
        const look = wheelLook('x', null, null, sideOn);
        expect(look.back).toBe(0);
        expect(look.band).toBeGreaterThan(0);
        expect(look.line).toBe(1);
    });

    it('fills in a wheel turned toward the viewer, either side', () => {
        expect(wheelLook('y', null, null, 1).back).toBe(1);
        expect(wheelLook('y', null, null, -1).back).toBe(1);
        const between = wheelLook('y', null, null, 0.91).back;
        expect(between).toBeGreaterThan(0);
        expect(between).toBeLessThan(1);
    });

    it('draws the hovered wheel whole and stronger, and fades the others', () => {
        const rest = wheelLook('x', null, null, sideOn);
        const hovered = wheelLook('x', 'x', null, sideOn);
        const other = wheelLook('y', 'x', null, sideOn);
        expect(hovered.back).toBe(1);
        expect(hovered.band).toBeGreaterThan(rest.band);
        expect(other.band).toBeLessThan(rest.band);
        expect(other.line).toBeLessThan(rest.line);
        expect(other.back).toBe(0);
    });

    it('lets a drag outrank the hover, and fade the others further', () => {
        const dragged = wheelLook('z', 'x', 'z', sideOn);
        const hoveredDuringDrag = wheelLook('x', 'x', 'z', sideOn);
        const otherOnHover = wheelLook('y', 'x', null, sideOn);
        expect(dragged.back).toBe(1);
        expect(hoveredDuringDrag.back).toBe(0);
        expect(hoveredDuringDrag.band).toBeLessThan(otherOnHover.band);
        expect(hoveredDuringDrag.line).toBeLessThan(otherOnHover.line);
    });

    it('paints the front band, the back band and the back ring from one look', () => {
        const handles = stubHandles('rotation').map(withWheelParts);
        // Looking down a diagonal: every wheel side-on enough to keep its back half a ring.
        const f = frame({ toCamera: unit(1, 1, 1) });
        tintHandles(handles, 'x', null, f);

        const [x, y] = handles;
        expect(opacityOf(x.material)).toBeCloseTo(wheelLook('x', 'x', null, 0).band);
        expect(opacityOf(x.wheel!.back.material)).toBeCloseTo(opacityOf(x.material));
        expect(opacityOf(x.wheel!.backRing.material)).toBe(0);

        const look = wheelLook('y', 'x', null, vec3.dot(f.axes[1], f.toCamera));
        expect(opacityOf(y.material)).toBeCloseTo(look.band);
        expect(opacityOf(y.wheel!.rim.material)).toBeCloseTo(look.line);
        expect(opacityOf(y.wheel!.back.material)).toBe(0);
        expect(opacityOf(y.wheel!.backRim.material)).toBe(0);
        expect(opacityOf(y.wheel!.backRing.material)).toBeCloseTo(look.line);
    });

    it('builds the front quarter between local +X and +Z, and the other three quarters around it', () => {
        const points = (positions: ArrayLike<number>) => {
            const out: [number, number][] = [];
            for (let i = 0; i < positions.length; i += 3) out.push([positions[i], positions[i + 2]]);
            return out;
        };
        const front = [0, Math.PI / 2] as const, rest = [Math.PI / 2, 2 * Math.PI] as const;
        for (const g of [GizmoGeometry.Annulus(0.8, 1.04, 24, ...front), GizmoGeometry.WheelRims(0.8, 1.04, 0.008, ...front)])
            for (const [x, z] of points(g.positions)) { expect(x).toBeGreaterThan(-0.02); expect(z).toBeGreaterThan(-0.02); }
        // Nothing of the rest reaches inside the front quarter.
        for (const g of [GizmoGeometry.Annulus(0.8, 1.04, 72, ...rest), GizmoGeometry.Ring(0.92, 1, 0.008, 1, 1, ...rest)])
            for (const [x, z] of points(g.positions)) expect(Math.min(x, z)).toBeLessThan(0.02);
        // The whole-circle defaults are untouched.
        expect(Math.min(...points(GizmoGeometry.Annulus(0.8, 1.04).positions).map(p => p[0]))).toBeCloseTo(-1.04, 3);
    });
});

describe('thickenHandles', () => {
    it('swaps only the active handle onto its hover shape', () => {
        const handles = stubHandles('position');
        thickenHandles(handles, 'x', null);

        for (const h of handles)
            expect(shapeOf(h), h.spec.id).toBe(h.spec.id === 'x' ? h.shapes.hover : h.shapes.rest);
    });

    it('keeps the dragged handle thick and outranks the hover', () => {
        const handles = stubHandles('rotation');
        thickenHandles(handles, 'x', 'z');

        expect(shapeOf(handles.find(h => h.spec.id === 'z')!)).toBe(handles.find(h => h.spec.id === 'z')!.shapes.hover);
        expect(shapeOf(handles.find(h => h.spec.id === 'x')!)).toBe(handles.find(h => h.spec.id === 'x')!.shapes.rest);
    });

    it('leaves the plane quads and the centre at their pickable size', () => {
        // Both are drawn at exactly what `buildPickShapes` tests, so they have no hover shape to swap to.
        const handles = stubHandles('position');
        for (const id of ['xy', 'yz', 'zx', 'screen'] as const) {
            thickenHandles(handles, id, null);
            const h = handles.find(x => x.spec.id === id)!;
            expect(h.shapes.hover, id).toBeNull();
            expect(shapeOf(h), id).toBe(h.shapes.rest);
        }
    });

    it('re-uploads nothing while the hover holds still', () => {
        // A geometry swap costs a vertex re-upload and this runs once per animation frame, so an
        // ungated version would rebuild three meshes a frame for a cursor that never moved.
        const handles = stubHandles('position');
        thickenHandles(handles, 'y', null);
        const before = handles.map(uploadsOf);
        thickenHandles(handles, 'y', null);
        expect(handles.map(uploadsOf)).toEqual(before);

        thickenHandles(handles, 'z', null);
        expect(handles.map(uploadsOf).reduce((a, b) => a + b, 0)).toBeGreaterThan(before.reduce((a, b) => a + b, 0));
    });

    it('restores every handle once the cursor leaves', () => {
        const handles = stubHandles('scale');
        thickenHandles(handles, 'y', null);
        thickenHandles(handles, null, null);
        expect(handles.every(h => shapeOf(h) === h.shapes.rest)).toBe(true);
    });
});

describe('the shared palette', () => {
    it('gives the SVG readout the same colours as the 3D handles', () => {
        // One source of truth, so a recoloured axis cannot leave the readout showing the old hue.
        const specs = handleSpecs('position');
        for (const [i, id] of (['x', 'y', 'z'] as const).entries()) {
            const spec = specs.find(s => s.id === id && s.shape !== 'quad')!;
            expect(AXIS_CSS_COLORS[i]).toBe(`rgb(${spec.color.map(c => Math.round(c * 255)).join(' ')})`);
        }
        expect(CENTRE_CSS_COLOR).toMatch(/^rgb\(\d+ \d+ \d+\)$/);
    });
});

const colorOf = (h: GizmoHandle): number[] => h.material.properties.get('color');
const opacityOf = (m: { properties: Map<string, unknown> }): number => m.properties.get('opacity') as number;
/** A stubbed wheel's parts: just the materials `tintHandles` writes. */
function withWheelParts(h: GizmoHandle): GizmoHandle {
    const part = () => ({ node: {}, material: { properties: new Map<string, unknown>() } });
    return { ...h, wheel: { rim: part(), back: part(), backRim: part(), backRing: part() } as unknown as WheelParts };
}
const shapeOf = (h: GizmoHandle): unknown => h.model.geometry;
const uploadsOf = (h: GizmoHandle): number => (h.model as unknown as { uploads: number }).uploads;

/** How many handle nodes `run` actually moves, resizes, re-aims or toggles. */
function countWrites(handles: GizmoHandle[], run: () => void): number {
    const before = handles.map(h => [
        Array.from(h.node.position), Array.from(h.node.quaternion), Array.from(h.node.scale), h.node.visible,
    ]);
    run();
    const after = handles.map(h => [
        Array.from(h.node.position), Array.from(h.node.quaternion), Array.from(h.node.scale), h.node.visible,
    ]);
    return before.filter((b, i) => JSON.stringify(b) !== JSON.stringify(after[i])).length;
}
