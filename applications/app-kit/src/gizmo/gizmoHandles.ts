import { vec3, quat, mat3 } from 'gl-matrix';
import type { ReadonlyVec3 } from 'gl-matrix';
import { Model, ModelNode, Material, Geometry } from 'cleo';
import { GizmoGeometry } from './GizmoGeometry';
import { planeQuadrantSigns } from './gizmoMath';
import type { GizmoMode } from './types';
import {
    AXIS_IDS,
    PLANE_IDS,
    PLANE_AXES,
    HANDLE_LENGTH,
    PLANE_MIN_FACING,
    CENTRE_RADIUS,
    RING_INNER,
    RING_OUTER,
    RING_RADIUS,
    planeQuadGeometry,
    axisIndexOf,
    isAxisId,
    isPlaneId,
    inPlanarSet,
    type HandleId,
    type GizmoFrame,
} from './gizmoPick';

/**
 * The gizmo's drawable handles: which ones a mode has, the scene nodes that draw them, and where those
 * nodes go each frame.
 *
 * Split from the controller so the naming contract below can be unit-tested with no DOM and no GL, and
 * split from `gizmoPick` so what you SEE and what you CLICK are derived from the same placement call
 * (`planeQuadGeometry`) rather than from two descriptions that can drift apart.
 */

/**
 * Every handle node's name must contain BOTH substrings, and neither is decorative:
 *
 * - `__editor__` is what `EngineProvider`'s dirty guard keys on. These nodes live in the user's scene and
 *   are re-placed every frame, so each placement emits SCENE_CHANGED; without the substring, merely
 *   selecting a node and orbiting would mark the project unsaved forever.
 * - `gizmo` is the exception `Raycaster.raycast` carves out of its `__editor__` skip list. The gizmo does
 *   its own analytic picking and no longer needs to be raycastable, but keeping the substring leaves
 *   raycast membership exactly as it was rather than changing two things at once.
 *
 * `tests/gizmoContract.test.ts` pins both.
 */
export const HANDLE_NAME_PREFIX = '__editor__gizmo__';

const AXIS_COLORS: [number, number, number][] = [
    [0.94, 0.26, 0.28],   // X
    [0.42, 0.82, 0.24],   // Y
    [0.26, 0.52, 0.96],   // Z
];
const CENTRE_COLOR: [number, number, number] = [0.85, 0.85, 0.88];

const css = (c: [number, number, number]) => `rgb(${c.map(v => Math.round(v * 255)).join(' ')})`;
/** The same palette as CSS, so the SVG readout and the 3D handles can never drift apart. */
export const AXIS_CSS_COLORS: [string, string, string] = [css(AXIS_COLORS[0]), css(AXIS_COLORS[1]), css(AXIS_COLORS[2])];
export const CENTRE_CSS_COLOR = css(CENTRE_COLOR);

/** How much a handle brightens under the cursor, and how far the others dim while one is being dragged. */
const HOVER_GAIN = 1.6;
const IDLE_DIM = 0.35;

/**
 * How much fatter the active handle's cross-section gets.
 *
 * The resting gizmo badly understates its own targets: a move arrow is drawn with a 0.016 shaft against
 * an `AXIS_PICK_RADIUS` of 0.05, and a rotation ring with a 0.014 tube against a `RING_TOLERANCE` of
 * 0.06. Swelling the one under the cursor toward what is actually grabbable is what makes an axis easy
 * to hit — brightness alone said "this is selected" without saying "and it is this wide".
 */
const HOVER_THICKNESS = 2.6;

/**
 * How opaque a rotation wheel's face (`band`) and its edges (`line`: the rims, and the ring the rest of it is drawn
 * as) are: at rest, under the cursor or being dragged, and while ANOTHER wheel is hovered or dragged. The face is
 * see-through, so the three wheels and the node under them stay readable where they cross; the wheels that are not
 * the active one fade rather than darken, so they keep their own colours while the active one stands out.
 */
const WHEEL_BAND = { rest: 0.28, active: 0.6, otherHovered: 0.12, otherDragged: 0.06 };
const WHEEL_LINE = { rest: 1, active: 1, otherHovered: 0.45, otherDragged: 0.25 };

/**
 * |cos| between a wheel's axis and the direction to the viewer at which the rest of it starts, and finishes, filling
 * in as a band. A wheel turned toward the viewer is all "front"; and looking nearly straight down its axis, the
 * quarter that faces the viewer (`placementFor`) jumps as the view crosses one of the other two axes.
 */
const WHEEL_FACE_ON_START = 0.85;
const WHEEL_FACE_ON_END = 0.97;

/** The tube of the ring the rest of a wheel is drawn as, at the band's middle (`RING_RADIUS`). */
const WHEEL_RING_TUBE = 0.008;

/**
 * A rotation wheel's sectors, in radians round its local +Y from local +X toward +Z: the quarter facing the viewer,
 * and the other three. `placementFor` turns local +X and +Z onto the two in-plane axes on the viewer's side — the
 * quadrant a plane handle takes (`planeQuadrantSigns`) — so a sector always runs between two of the points where the
 * wheels cross, and the three wheels' front quarters meet there.
 */
const WHEEL_FRONT: [number, number] = [0, Math.PI / 2];
const WHEEL_BACK: [number, number] = [Math.PI / 2, 2 * Math.PI];
/** Segments per quarter of a wheel, so its bands and rims stay as smooth as a whole 96-segment one. */
const WHEEL_QUARTER_SEGMENTS = 24;

/**
 * `wheel` is a rotation handle: a flat see-through band with solid rims on the quarter facing the viewer, and thin
 * rings on the other three; the whole band while it is hovered or dragged (`GizmoGeometry.Annulus`, `WheelRims`,
 * `wheelLook`).
 */
export type HandleShape = 'arrow' | 'arm' | 'ring' | 'wheel' | 'quad' | 'sphere';

export interface HandleSpec {
    id: HandleId;
    name: string;
    shape: HandleShape;
    /**
     * Axis index the handle's +Y geometry is turned onto: the axis itself for arrows, arms and rings,
     * and the plane's NORMAL for a quad. Null for the centre sphere, which has no orientation.
     */
    axis: number | null;
    color: [number, number, number];
}

/**
 * The handles a mode shows.
 *
 * Rotation gets three wheels and nothing else. Move and scale share the axis + plane + centre set, where
 * the centre means "drag in the screen plane" and "scale uniformly" respectively.
 */
export function handleSpecs(mode: GizmoMode, planar = false): HandleSpec[] {
    const specs = allHandleSpecs(mode);
    // A 2D view's gizmo: the same handles, fewer of them (`inPlanarSet`, shared with the picking).
    return planar ? specs.filter(s => inPlanarSet(mode, s.id)) : specs;
}

function allHandleSpecs(mode: GizmoMode): HandleSpec[] {
    const specs: HandleSpec[] = [];

    if (mode === 'rotation') {
        for (let i = 0; i < 3; i++)
            specs.push({ id: AXIS_IDS[i], name: `${HANDLE_NAME_PREFIX}ring_${AXIS_IDS[i]}`, shape: 'wheel', axis: i, color: AXIS_COLORS[i] });
        return specs;
    }

    // Drawn before the axes so that, with depth testing off, the axes win the overlap at the origin.
    specs.push({ id: 'screen', name: `${HANDLE_NAME_PREFIX}centre`, shape: 'sphere', axis: null, color: CENTRE_COLOR });

    for (const id of PLANE_IDS) {
        const [i1, i2] = PLANE_AXES[id];
        const normal = 3 - i1 - i2;
        specs.push({ id, name: `${HANDLE_NAME_PREFIX}plane_${id}`, shape: 'quad', axis: normal, color: AXIS_COLORS[normal] });
    }

    const shape: HandleShape = mode === 'scale' ? 'arm' : 'arrow';
    for (let i = 0; i < 3; i++)
        specs.push({ id: AXIS_IDS[i], name: `${HANDLE_NAME_PREFIX}${shape}_${AXIS_IDS[i]}`, shape, axis: i, color: AXIS_COLORS[i] });

    return specs;
}

export interface GizmoHandle {
    spec: HandleSpec;
    node: ModelNode;
    /** The node's own model. Held directly because `ModelNode.model` widens to `Model | AnimatedModel`,
     *  and a handle is never animated. */
    model: Model;
    material: Material;
    /**
     * The two shapes this handle swaps between, both built once up front — `thickenHandles` only ever
     * points the model at one of them. `hover` is null where the shape must not change size.
     */
    shapes: { rest: Geometry; hover: Geometry | null };
    /** A rotation wheel's other parts; `node` itself draws its face on the quarter facing the viewer. */
    wheel?: WheelParts;
}

/** One drawn part of a rotation wheel: a child of the handle node, so it follows its placement and visibility. */
export interface WheelPart {
    node: ModelNode;
    material: Material;
}

/**
 * The parts of a rotation wheel beside its front face (the handle node's own model). Each is shown or hidden by its
 * material's opacity alone (`tintHandles`): `Node.visible` recurses into children and emits SCENE_CHANGED.
 */
export interface WheelParts {
    /** The front quarter's rims. */
    rim: WheelPart;
    /** The other three quarters' face and rims, drawn while the wheel is active or turned toward the viewer. */
    back: WheelPart;
    backRim: WheelPart;
    /** The thin ring those three quarters are otherwise drawn as. */
    backRing: WheelPart;
}

/**
 * One handle's shape at a given cross-section gain.
 *
 * Null for a shape that has no hover variant. The plane quads and the centre sphere are drawn at exactly
 * their pickable extent — `placementFor` and `buildPickShapes` derive both from the same numbers, and a
 * test pins that they agree — so swelling either would put paint outside what a click can reach. They
 * are also the two easiest handles to hit already; it is the thin ones that needed the help.
 */
function geometryFor(shape: HandleShape, thickness = 1): Geometry | null {
    switch (shape) {
        case 'arrow': return GizmoGeometry.Arrow(HANDLE_LENGTH, thickness);
        case 'arm': return GizmoGeometry.ScaleArm(HANDLE_LENGTH, thickness);
        case 'ring': return GizmoGeometry.Ring((RING_INNER + RING_OUTER) / 2, thickness);
        // A wheel is grabbable across its whole band already, and shows the hover by its opacity instead. The
        // handle node draws the front quarter; the rest are its children (`buildWheelParts`).
        case 'wheel': return thickness === 1 ? GizmoGeometry.Annulus(RING_INNER, RING_OUTER, WHEEL_QUARTER_SEGMENTS, ...WHEEL_FRONT) : null;
        case 'quad': return thickness === 1 ? GizmoGeometry.PlaneQuad(1) : null;
        case 'sphere': return thickness === 1 ? GizmoGeometry.Centre(CENTRE_RADIUS) : null;
    }
}

/**
 * Build the scene nodes for a mode.
 *
 * `isGizmo` is what routes them into the renderer's editor-overlay layer, where they are drawn with the
 * depth test set to `always` — that is the "gizmos are always visible" contract, and it is a flag rather
 * than a name test on purpose (see `src/core/scene/editorNodes.ts`).
 */
export function buildHandles(mode: GizmoMode, planar = false): GizmoHandle[] {
    return handleSpecs(mode, planar).map(spec => {
        const wheel = spec.shape === 'wheel';
        const material = Material.Basic(
            wheel ? { color: [...spec.color], opacity: WHEEL_BAND.rest } : { color: [...spec.color] },
            { wireframe: false, transparent: wheel, castShadow: false, side: 'double' },
        );
        const rest = geometryFor(spec.shape)!;
        const model = new Model(rest, material);
        const node = new ModelNode(spec.name, model);
        (node as any).isGizmo = true;
        const handle: GizmoHandle = { spec, node, model, material, shapes: { rest, hover: geometryFor(spec.shape, HOVER_THICKNESS) } };
        if (wheel) handle.wheel = buildWheelParts(node, spec);
        return handle;
    });
}

/** A rotation wheel's parts beside its front face, as children of the handle node, at their resting look. */
function buildWheelParts(node: ModelNode, spec: HandleSpec): WheelParts {
    const part = (suffix: string, geometry: Geometry, opacity: number): WheelPart => {
        const material = Material.Basic({ color: [...spec.color] },
            { wireframe: false, transparent: true, castShadow: false, side: 'double' });
        // Set after construction: `Material.Basic` reads an opacity of 0 as "unset" and makes it 1.
        material.properties.set('opacity', opacity);
        // Same naming contract as the handle itself (`__editor__` + `gizmo`): it is placed with it every frame.
        const child = new ModelNode(`${spec.name}_${suffix}`, new Model(geometry, material));
        (child as any).isGizmo = true;
        node.addChild(child);
        return { node: child, material };
    };
    // The other three quarters first, so the front's rims are drawn over them where they meet.
    const back = part('back', GizmoGeometry.Annulus(RING_INNER, RING_OUTER, 3 * WHEEL_QUARTER_SEGMENTS, ...WHEEL_BACK), 0);
    const backRim = part('backRim', GizmoGeometry.WheelRims(RING_INNER, RING_OUTER, undefined, ...WHEEL_BACK), 0);
    const backRing = part('backRing', GizmoGeometry.Ring(RING_RADIUS, 1, WHEEL_RING_TUBE, 1, 1, ...WHEEL_BACK), WHEEL_LINE.rest);
    const rim = part('rim', GizmoGeometry.WheelRims(RING_INNER, RING_OUTER, undefined, ...WHEEL_FRONT), WHEEL_LINE.rest);
    return { rim, back, backRim, backRing };
}

/** Rotation taking local X/Y/Z onto the given world axes. */
function basisQuat(x: ReadonlyVec3, y: ReadonlyVec3, z: ReadonlyVec3): quat {
    // gl-matrix mat3 is column-major, so these nine numbers are the three columns in order.
    const m = mat3.fromValues(x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]);
    const q = quat.fromMat3(quat.create(), m);
    return quat.normalize(q, q);
}

/** Any unit vector perpendicular to `n`; the roll of an arrow or ring about its own axis is arbitrary. */
function anyPerpendicular(n: ReadonlyVec3): vec3 {
    const seed: ReadonlyVec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const out = vec3.cross(vec3.create(), n, seed);
    return vec3.normalize(out, out);
}

/** Where one handle's node should sit, given the frame. Pure, so placement can be tested and change-gated. */
export interface HandlePlacement {
    position: vec3;
    quaternion: quat;
    scale: number;
    visible: boolean;
}

export function placementFor(spec: HandleSpec, frame: GizmoFrame): HandlePlacement {
    if (spec.shape === 'sphere')
        return { position: vec3.clone(frame.origin as vec3), quaternion: quat.create(), scale: frame.scale, visible: true };

    if (spec.shape === 'quad' && isPlaneId(spec.id)) {
        const quad = planeQuadGeometry(frame, spec.id);
        // The unit quad runs 0..1 along its local X and Z, so scaling by the full width and putting the
        // node on the near corner reproduces exactly the rectangle `buildPickShapes` tests against.
        const corner = vec3.clone(quad.centre);
        vec3.scaleAndAdd(corner, corner, quad.u, -quad.half);
        vec3.scaleAndAdd(corner, corner, quad.w, -quad.half);
        // The basis must be RIGHT-handed or `quat.fromMat3` is handed a reflection and returns nonsense.
        // (u, normal, w) is left-handed half the time depending on which quadrant the quad flipped into,
        // so the middle column is rebuilt from the other two. For a flat, double-sided quad the only
        // difference is which way the normal points, which nothing here can see.
        return {
            position: corner,
            quaternion: basisQuat(quad.u, vec3.cross(vec3.create(), quad.w, quad.u), quad.w),
            scale: quad.half * 2,
            visible: quad.facing >= PLANE_MIN_FACING,
        };
    }

    const axis = frame.axes[spec.axis ?? 0];
    if (spec.shape === 'wheel') return wheelPlacement(spec.axis ?? 0, frame);
    // An arrow or arm is round, so its roll about its own axis is arbitrary. A ring is NOT: its tube swells
    // toward local +X (see `GizmoGeometry.Ring`), so rolling +X onto the in-plane direction of the viewer keeps
    // that heavy arc the one facing the camera as it orbits. Looking straight down the axis the projection has
    // no direction and any roll will do.
    let x: vec3;
    if (spec.shape === 'ring') {
        const inPlane = vec3.scaleAndAdd(vec3.create(), frame.toCamera, axis, -vec3.dot(frame.toCamera, axis));
        x = vec3.length(inPlane) > 1e-3 ? vec3.normalize(inPlane, inPlane) : anyPerpendicular(axis);
    } else {
        x = anyPerpendicular(axis);
    }
    const z = vec3.cross(vec3.create(), x, axis);
    return {
        position: vec3.clone(frame.origin as vec3),
        quaternion: basisQuat(x, axis, z),
        scale: frame.scale,
        visible: true,
    };
}

/**
 * A rotation wheel's placement: local +Y on its axis, and local +X and +Z on the two other axes, each signed toward
 * the viewer, so `WHEEL_FRONT` (the quarter from local +X to +Z) is the quarter facing the camera. The same quadrant
 * a plane handle sits in (`planeQuadrantSigns`): it jumps by a whole quarter as the view crosses an axis, never
 * slides, so every sector of every wheel runs between two of the points where the wheels cross.
 */
function wheelPlacement(axisIndex: number, frame: GizmoFrame): HandlePlacement {
    const axis = frame.axes[axisIndex];
    const u = frame.axes[(axisIndex + 1) % 3], w = frame.axes[(axisIndex + 2) % 3];
    const [su, sw] = planeQuadrantSigns(u, w, frame.toCamera);
    let x = vec3.scale(vec3.create(), u, su), z = vec3.scale(vec3.create(), w, sw);
    // (x, axis, z) must be right-handed for `basisQuat`; the quarter between x and z is the same either way round.
    if (vec3.dot(vec3.cross(vec3.create(), x, axis), z) < 0) [x, z] = [z, x];
    return {
        position: vec3.clone(frame.origin as vec3),
        quaternion: basisQuat(x, axis, z),
        scale: frame.scale,
        visible: true,
    };
}

const EPS = 1e-5;
const near = (a: ArrayLike<number>, b: ArrayLike<number>) => {
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > EPS) return false;
    return true;
};

/**
 * Move the handle nodes onto the current frame, writing only what actually changed.
 *
 * The change gate is not micro-optimisation. Every Node setter emits SCENE_CHANGED, and this runs once
 * per animation frame for up to seven handles; without the gate a still camera would push ~20 events a
 * frame through Studio's event bus and the history recorder for no reason at all.
 *
 * @param hidden Handles the caller wants suppressed regardless of the frame (play mode, no selection).
 */
export function placeHandles(handles: GizmoHandle[], frame: GizmoFrame, hidden = false): void {
    for (const handle of handles) {
        const want = placementFor(handle.spec, frame);
        const visible = want.visible && !hidden;

        if (handle.node.visible !== visible) handle.node.visible = visible;
        if (!visible) continue;

        if (!near(handle.node.position, want.position)) handle.node.setPosition(want.position);
        if (!near(handle.node.quaternion, want.quaternion)) handle.node.setQuaternion(want.quaternion);
        const scale = handle.node.scale;
        if (Math.abs(scale[0] - want.scale) > EPS) handle.node.setScale([want.scale, want.scale, want.scale]);
    }
}

/** How a rotation wheel is drawn this frame: the opacities of its face and edges, and how whole it is. */
export interface WheelLook {
    /** The face's opacity. */
    band: number;
    /** The rims' and the back ring's opacity. */
    line: number;
    /** 0: the three quarters not facing the viewer are a thin ring. 1: bands like the front, the whole annulus. */
    back: number;
}

/**
 * The look of wheel `id`, given what is hovered and dragged and `facing`, the cos between the wheel's axis and the
 * direction to the viewer. The wheel being dragged, or else the one under the cursor, is drawn whole and stronger;
 * the others fade, more so during a drag. A wheel that is not active shows its face only on the quarter facing the
 * viewer, the rest as a ring, unless it is turned toward the viewer (`WHEEL_FACE_ON_START`), where it fills in.
 */
export function wheelLook(id: HandleId, hovered: HandleId | null, dragging: HandleId | null, facing: number): WheelLook {
    const active = dragging ?? hovered;
    if (id === active) return { band: WHEEL_BAND.active, line: WHEEL_LINE.active, back: 1 };
    const state = dragging ? 'otherDragged' : active ? 'otherHovered' : 'rest';
    const t = Math.min(1, Math.max(0, (Math.abs(facing) - WHEEL_FACE_ON_START) / (WHEEL_FACE_ON_END - WHEEL_FACE_ON_START)));
    return { band: WHEEL_BAND[state], line: WHEEL_LINE[state], back: t * t * (3 - 2 * t) };
}

/**
 * Tint the handles for the current interaction: the active one bright, and — while a drag is running —
 * every other one dimmed, so the axis being changed is unmistakable. Rotation wheels go through `wheelLook`,
 * which needs `frame` (the one the handles were placed with) for which way each wheel faces; without it every
 * wheel is taken as side-on.
 *
 * Writes straight into `Material.properties`, which is a plain Map and emits nothing, so this stays off
 * the scene-change path entirely.
 */
export function tintHandles(handles: GizmoHandle[], hovered: HandleId | null, dragging: HandleId | null, frame?: GizmoFrame): void {
    const active = dragging ?? hovered;
    for (const handle of handles) {
        if (handle.wheel) {
            tintWheel(handle, handle.wheel, hovered, dragging, frame);
            continue;
        }
        const isActive = handle.spec.id === active;
        const gain = isActive ? HOVER_GAIN : dragging ? IDLE_DIM : 1;
        handle.material.properties.set('color', handle.spec.color.map(c => Math.min(1, c * gain)));
    }
}

function tintWheel(handle: GizmoHandle, parts: WheelParts, hovered: HandleId | null, dragging: HandleId | null,
                   frame: GizmoFrame | undefined): void {
    const axis = frame && handle.spec.axis !== null ? frame.axes[handle.spec.axis] : null;
    const look = wheelLook(handle.spec.id, hovered, dragging, axis && frame ? vec3.dot(axis, frame.toCamera) : 0);
    const gain = handle.spec.id === (dragging ?? hovered) ? HOVER_GAIN : 1;
    const color = handle.spec.color.map(c => Math.min(1, c * gain));
    const paint = (material: Material, opacity: number) => {
        material.properties.set('color', color);
        material.properties.set('opacity', opacity);
    };
    paint(handle.material, look.band);
    paint(parts.rim.material, look.line);
    paint(parts.back.material, look.band * look.back);
    paint(parts.backRim.material, look.line * look.back);
    paint(parts.backRing.material, look.line * (1 - look.back));
}

/**
 * Swap the active handle onto its hover shape and every other one back to resting.
 *
 * Separate from `tintHandles` because it writes a different thing at a different cost. A tint is a Map
 * write; this bumps the model's geometry version, which makes `ModelNode.initialized` go false and the
 * renderer re-upload one small vertex buffer on the next frame (`_drawOverlayNode`). That is why the
 * identity check below is not optional: this runs once per animation frame over every handle, and
 * without it a still cursor would re-upload three meshes a frame forever.
 *
 * Like the tint, it stays off the scene-change path — `Model` emits no events, so a hover cannot mark
 * the project unsaved.
 */
export function thickenHandles(handles: GizmoHandle[], hovered: HandleId | null, dragging: HandleId | null): void {
    const active = dragging ?? hovered;
    for (const handle of handles) {
        const want = (handle.spec.id === active ? handle.shapes.hover : null) ?? handle.shapes.rest;
        if (handle.model.geometry !== want) handle.model.setGeometry(want);
    }
}

/** True when a mode's handle set is the axis/plane/centre one rather than the rotation rings. */
export const hasPlaneHandles = (mode: GizmoMode): boolean => mode !== 'rotation';

/** Handle ids that act on a single axis, for callers that need the axis index. */
export const handleAxisIndex = (id: HandleId): number | null => (isAxisId(id) ? axisIndexOf(id) : null);
