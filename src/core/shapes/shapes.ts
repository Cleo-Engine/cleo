import { Geometry } from "../geometry";
import * as build from "./shapeBuilders";
import { moved } from "./shapeMesh";
import { SHAPE_PARAMS, type MeshShapeParam, type MeshShapeParams, type MeshShapeParamSpec, type MeshShapeValue } from "./shapeParams";

// The shapes the engine makes itself, as one table: what Studio's Primitive and Complex Geometries are, the parameters
// each has, and how it is made from them. A ModelNode whose mesh is one keeps its parameters (`ModelNode.shape`) and
// makes it again when they change (`ModelNode.setShape`).

/** A shape's own value of a parameter, with its name and range where they are not the parameter's usual ones. */
type Own = MeshShapeValue | { value: MeshShapeValue; label?: string; min?: number; max?: number };

interface ShapeDef {
    params: { [K in MeshShapeParam]?: Own };
    build: (p: build.Settled) => Geometry;
    /** Flat: drawn on both sides, so it does not vanish when seen from behind. */
    flat?: true;
    /** What it was made with in projects saved before shapes kept their parameters, when not the defaults. */
    before?: MeshShapeParams;
    /** Its height is measured from under its lowest face: the floor an open staircase stands on. */
    floats?: true;
}

const SMOOTH = { shading: 'smooth' } as const;
const FACETED = { shading: 'flat' } as const;
const THIRD = 1 / Math.sqrt(3);

const prism = (sides: number, radius: number): ShapeDef =>
    ({ params: { sides, radius, height: 1, topSize: 1 }, build: build.prism });
const solid = (make: (radius: number) => Geometry, corners: number): ShapeDef =>
    ({ params: { radius: 0.5, detail: 0, ...SMOOTH }, build: p => build.rounder(make(p.radius), corners, p) });
const opened = (width: number, height: number, bottom: number): ShapeDef => ({
    params: {
        width: { value: 1, min: 0.01 }, height: { value: 1, min: 0.01 }, thickness: 0.1, openings: 1, openingWidth: width, openingHeight: height, openingBottom: bottom,
        openingOffset: 0, spacing: 0.1,
    },
    build: build.wall,
});

const SHAPES = {
    cube: { params: { width: 1, height: 1, depth: 1, widthSegments: 1, heightSegments: 1, depthSegments: 1 }, build: build.cube },
    roundedCube: { params: { width: 1, height: 1, depth: 1, edgeRadius: 0.1, edgeSegments: 4, ...SMOOTH }, build: build.roundedCube },
    sphere: {
        params: { radius: 0.5, sweep: 360, topCut: 0, bottomCut: 0, segments: 32, rings: 32, ...SMOOTH },
        build: build.sphere, before: { radius: 1 },
    },
    geodesicSphere: { params: { radius: 0.5, detail: { value: 3, min: 1, max: 5 }, ...SMOOTH }, build: build.geodesicSphere },
    hemisphere: { params: { radius: 0.5, sweep: 360, segments: 32, rings: 8, base: true, ...SMOOTH }, build: build.hemisphere },
    capsule: {
        params: { radius: 0.25, height: 1, sweep: 360, segments: 24, rings: { value: 6, label: 'Cap rings', max: 32 }, ...SMOOTH },
        build: build.capsule,
    },
    cylinder: {
        params: { radius: 0.5, height: 1, sweep: 360, segments: 16, heightSegments: 1, caps: true, ...SMOOTH },
        build: build.cylinder, before: { radius: 1 },
    },
    cone: { params: { radius: 0.5, height: 1, sweep: 360, segments: 24, heightSegments: 1, base: true, ...SMOOTH }, build: build.cone },
    frustum: {
        params: {
            topRadius: { value: 0.25, min: 0 }, bottomRadius: { value: 0.5, min: 0 }, height: 1, sweep: 360, segments: 24,
            heightSegments: 1, caps: true, ...SMOOTH,
        },
        build: build.frustum,
    },
    torus: { params: { radius: 0.35, tubeRadius: 0.15, sweep: 360, segments: 32, tubeSegments: 16, ...SMOOTH }, build: build.torus },
    pyramid: { params: { width: 1, height: 1, depth: 1, topSize: 0 }, build: build.pyramid },
    triangularPrism: prism(3, THIRD),
    hexagonalPrism: prism(6, 0.5),
    tetrahedron: solid(Geometry.Tetrahedron, 3),
    octahedron: solid(Geometry.Octahedron, 3),
    dodecahedron: solid(Geometry.Dodecahedron, 5),
    icosahedron: solid(Geometry.Icosahedron, 3),
    quad: { params: { width: 1, height: 1, widthSegments: 1, heightSegments: 1 }, build: build.quad, flat: true },
    circle: { params: { radius: 0.5, sweep: 360, segments: 32 }, build: build.circle, flat: true },
    ring: { params: { outerRadius: 0.5, innerRadius: 0.25, sweep: 360, segments: 32, rings: { value: 1, min: 1, max: 32 } }, build: build.ring, flat: true },
    triangle: { params: { width: 1, height: 1, tipOffset: 0 }, build: build.triangle, flat: true },
    ramp: { params: { width: 1, height: 1, depth: 1, lowHeight: 0 }, build: build.ramp },
    cornerRamp: { params: { width: 1, height: 1, depth: 1, inside: false }, build: build.cornerRamp },
    stairs: { params: { steps: 8, width: 1, height: 1, depth: 1, underside: 'solid', treadThickness: 0.1 }, build: build.stairs, floats: true },
    spiralStairs: {
        params: {
            steps: 12, outerRadius: 0.5, innerRadius: { value: 0.12, min: 0 }, height: 1, treadThickness: { value: 0, min: 0 }, columnRadius: 0,
            sweep: { value: 360, min: 30, max: 1440 }, clockwise: false,
        },
        build: build.spiralStairs, floats: true,
    },
    quarterPipe: {
        params: { width: 1, radius: 0.8, deck: 0.2, sweep: { value: 90, label: 'Curve angle', min: 10, max: 90 }, segments: 16, ...SMOOTH },
        build: build.quarterPipe,
    },
    arch: {
        params: { radius: 0.5, depth: 0.3, thickness: 0.15, legHeight: 0, sweep: { value: 180, min: 30, max: 300 }, segments: 24, ...FACETED },
        build: build.arch,
    },
    doorway: opened(0.4, 0.8, 0),
    windowWall: opened(0.5, 0.4, 0.35),
    curvedWall: { params: { radius: 1, height: 1, thickness: 0.1, sweep: 90, segments: 16, ...SMOOTH }, build: build.curvedWall },
    column: {
        params: {
            topRadius: 0.15, bottomRadius: 0.15, height: 1, baseWidth: 0.4, baseHeight: 0.1, capitalWidth: 0.4, capitalHeight: 0.1,
            segments: 16, ...SMOOTH,
        },
        build: build.column,
    },
    hollowBox: {
        params: { width: 1, height: 1, depth: 1, thickness: 0.1, floor: true, ceiling: false, front: true, back: true, left: true, right: true },
        build: build.hollowBox,
    },
    tube: { params: { outerRadius: 0.5, innerRadius: 0.35, height: 1, sweep: 360, segments: 32, ...FACETED }, build: build.tube },
    pipeBend: {
        params: {
            radius: { value: 0.5, label: 'Bend radius' }, tubeRadius: { value: 0.15, label: 'Pipe radius' }, innerRadius: { value: 0, min: 0 },
            sweep: 90, segments: 16, tubeSegments: { value: 16, label: 'Pipe segments' }, ...SMOOTH,
        },
        build: build.pipeBend,
    },
    ladder: { params: { rungs: 6, width: 0.5, height: 1, railWidth: 0.05, railDepth: 0.05, rungThickness: 0.035 }, build: build.ladder },
    railing: { params: { posts: 3, length: 1, height: 1, postSize: 0.06, railHeight: 0.06, midRails: 1, midRailThickness: 0.03 }, build: build.railing },
    spring: {
        params: {
            turns: 4, topRadius: 0.35, bottomRadius: 0.35, wireRadius: 0.05, height: 1, segments: { value: 32, label: 'Segments per turn', min: 8, max: 64 },
            tubeSegments: { value: 12, label: 'Wire segments', max: 32 }, ...SMOOTH,
        },
        build: build.spring,
    },
    torusKnot: {
        params: { radius: 0.35, tubeRadius: 0.08, turnsRound: 2, turnsThrough: 3, segments: { value: 128, min: 32, max: 512 }, tubeSegments: { value: 12, max: 32 }, ...SMOOTH },
        build: build.torusKnot,
    },
    gear: { params: { teeth: 12, outerRadius: 0.5, rootRadius: 0.4, holeRadius: 0.1, thickness: 0.2, toothWidth: 0.6, toothTaper: 0.5 }, build: build.gear },
    star: { params: { points: 5, outerRadius: 0.5, innerRadius: 0.2, depth: 0.2, centerHeight: 0 }, build: build.star },
} satisfies Record<string, ShapeDef>;

/** A shape the engine makes itself: `cube`, `stairs`, `gear`, … */
export type MeshShapeKind = keyof typeof SHAPES;
/** A shape and its parameters: every one its kind has. */
export type MeshShape = { kind: MeshShapeKind } & MeshShapeParams;

const table: Record<MeshShapeKind, ShapeDef> = SHAPES;
/** Every shape's kind. */
export const MESH_SHAPES = Object.keys(SHAPES) as readonly MeshShapeKind[];

export const isShapeKind = (kind: unknown): kind is MeshShapeKind => typeof kind === 'string' && Object.prototype.hasOwnProperty.call(SHAPES, kind);
/** Whether `kind` is flat, to be drawn on both sides. */
export const isFlatShape = (kind: MeshShapeKind): boolean => !!table[kind].flat;

/** Parameter `key` of `kind`: its name, range and default there; null when the shape has none of that name. */
export function meshShapeParam(kind: MeshShapeKind, key: MeshShapeParam): (MeshShapeParamSpec & { value: MeshShapeValue }) | null {
    const own: Own | undefined = key === 'origin' ? 'center' : table[kind].params[key];
    if (own === undefined) return null;
    return { ...SHAPE_PARAMS[key], ...(typeof own === 'object' ? own : { value: own }) } as MeshShapeParamSpec & { value: MeshShapeValue };
}

/** Whether `key` is a parameter of `shape` that shows on it as it is now: solid stairs have no treads to be thick. */
export function shapeUses(shape: Readonly<MeshShape>, key: MeshShapeParam): boolean {
    if (shape[key] === undefined) return false;
    switch (key) {
        case 'treadThickness': return shape.underside !== 'solid';
        case 'spacing': return (shape.openings ?? 1) > 1;
        // The flat faces of a solid no face of which is split.
        case 'shading': return shape.detail !== 0;
        default: return true;
    }
}

function settle(spec: MeshShapeParamSpec & { value: MeshShapeValue }, value: unknown): MeshShapeValue {
    switch (spec.type) {
        case 'switch': return typeof value === 'boolean' ? value : spec.value;
        case 'choice': return spec.values.includes(value as string) ? value as string : spec.value;
        default: {
            if (typeof value !== 'number' || !Number.isFinite(value)) return spec.value;
            const v = Math.max(spec.min, spec.type === 'length' ? value : Math.min(spec.max, value));
            return spec.type === 'count' ? Math.round(v) : v;
        }
    }
}

/** `kind` with `params`, each in its range, and its defaults for the rest. What the shape has no parameter for is left out. */
export function meshShape(kind: MeshShapeKind, params: MeshShapeParams = {}): MeshShape {
    const out: Record<string, MeshShapeValue> = { kind };
    for (const key of Object.keys(SHAPE_PARAMS) as MeshShapeParam[]) {
        const spec = meshShapeParam(kind, key);
        if (spec) out[key] = settle(spec, params[key]);
    }
    return out as unknown as MeshShape;
}

/** A shape as it was saved, or null for anything else (none, or a kind this engine does not know). */
export function parseMeshShape(json: unknown): MeshShape | null {
    const kind = (json as MeshShape | null | undefined)?.kind;
    return isShapeKind(kind) ? meshShape(kind, json as MeshShapeParams) : null;
}

/** The mesh of `shape`, made anew. */
export function buildMeshShape(shape: MeshShape): Geometry {
    const settled = meshShape(shape.kind, shape) as build.Settled & MeshShape, def = table[shape.kind];
    const geometry = def.build(settled);
    if (settled.origin !== 'bottom') return geometry;
    return moved(geometry, [0, def.floats ? settled.height / 2 : -geometry.boundingBox.min[1], 0]);
}

/** How far apart two corners may be and still be the same one: saved positions are 32-bit floats. */
const SAME = 1e-4;

/** Each shape as projects have it without its parameters, by its number of indices; filled when first asked about. */
const placed = new Map<number, { shape: MeshShape; geometry: Geometry }[]>();
const known = new WeakMap<Geometry, MeshShape | null>();

/** Whether two geometries draw the same triangles, corner for corner, however each shares its vertices. */
function sameTriangles(a: Geometry, b: Geometry): boolean {
    const ai = a.indices, bi = b.indices, ap = a.positions, bp = b.positions;
    for (let i = 0; i < ai.length; i++) for (let c = 0; c < 3; c++)
        if (!(Math.abs(ap[ai[i] * 3 + c] - bp[bi[i] * 3 + c]) <= SAME)) return false;
    return true;
}

/**
 * The shape `geometry` is in a project saved before shapes kept their parameters, or null for a mesh of its own
 * (imported, made in the Creator). Asked of the triangles, so one whose vertices a lightmap split is known too.
 */
export function recognizeMeshShape(geometry: Geometry): MeshShape | null {
    const found = known.get(geometry);
    if (found !== undefined) return found;
    if (!placed.size) {
        for (const kind of MESH_SHAPES) {
            const shape = meshShape(kind, table[kind].before), made = buildMeshShape(shape), count = made.indices.length;
            placed.set(count, [...(placed.get(count) ?? []), { shape, geometry: made }]);
        }
    }
    const shape = placed.get(geometry.indices.length)?.find(s => sameTriangles(s.geometry, geometry))?.shape ?? null;
    known.set(geometry, shape);
    return shape;
}
