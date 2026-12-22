// What the parameters of the engine's shapes are: their types, names, ranges and steps, whichever shape has them.
// shapes.ts says which shape has which, and its own defaults, names and ranges where they differ.

/**
 * The parameters of the engine's shapes. Lengths are metres and angles degrees; each shape has some of them
 * (`ModelNode.shape` lists a node's).
 */
export interface MeshShapeParams {
    steps?: number;
    sides?: number;
    teeth?: number;
    points?: number;
    rungs?: number;
    posts?: number;
    turns?: number;
    /** A torus knot's turns round its axis, and through its hole. */
    turnsRound?: number;
    turnsThrough?: number;
    width?: number;
    length?: number;
    /** A round shape's radius; a torus's and a pipe bend's is to the middle of the tube. */
    radius?: number;
    outerRadius?: number;
    innerRadius?: number;
    rootRadius?: number;
    holeRadius?: number;
    tubeRadius?: number;
    topRadius?: number;
    bottomRadius?: number;
    wireRadius?: number;
    height?: number;
    depth?: number;
    thickness?: number;
    /** A star's faces rise this far to a point in their middle. */
    centerHeight?: number;
    edgeRadius?: number;
    /** How wide the top is, as a part of the bottom: 0 is a point, 1 as wide. */
    topSize?: number;
    /** Where a triangle's tip is: -1 over its left corner, 0 the middle, 1 its right corner. */
    tipOffset?: number;
    lowHeight?: number;
    deck?: number;
    legHeight?: number;
    baseWidth?: number;
    baseHeight?: number;
    capitalWidth?: number;
    capitalHeight?: number;
    openings?: number;
    openingWidth?: number;
    openingHeight?: number;
    openingBottom?: number;
    openingOffset?: number;
    spacing?: number;
    postSize?: number;
    railWidth?: number;
    railDepth?: number;
    railHeight?: number;
    rungThickness?: number;
    midRails?: number;
    midRailThickness?: number;
    underside?: 'solid' | 'sloped' | 'open';
    treadThickness?: number;
    columnRadius?: number;
    /** How much of its pitch a gear's tooth takes at its root, and how much narrower its tip is (both 0 to 1). */
    toothWidth?: number;
    toothTaper?: number;
    /** How far round the shape goes, in degrees. */
    sweep?: number;
    clockwise?: boolean;
    /** How much of the sphere's height is cut off its top and its bottom (0 to 1). */
    topCut?: number;
    bottomCut?: number;
    segments?: number;
    tubeSegments?: number;
    rings?: number;
    edgeSegments?: number;
    widthSegments?: number;
    heightSegments?: number;
    depthSegments?: number;
    /** How many times each face is split toward a sphere. */
    detail?: number;
    /** Whether the ends (`caps`) or the base (`base`) are closed. Open, the shape is its outer skin alone. */
    caps?: boolean;
    base?: boolean;
    /** A corner ramp that fills an inside corner. */
    inside?: boolean;
    floor?: boolean;
    ceiling?: boolean;
    front?: boolean;
    back?: boolean;
    left?: boolean;
    right?: boolean;
    shading?: 'smooth' | 'flat';
    /** What the node's position is on the shape: its middle, or its foot. */
    origin?: 'center' | 'bottom';
}

export type MeshShapeParam = keyof MeshShapeParams;
export type MeshShapeValue = number | boolean | string;

/** A parameter's name, and the values it takes. A length has no upper limit; `soft` is where its slider ends when it has one. */
export type MeshShapeParamSpec =
    | { type: 'length'; label: string; min: number }
    | { type: 'count' | 'angle' | 'part'; label: string; min: number; max: number; step: number }
    | { type: 'switch'; label: string }
    | { type: 'choice'; label: string; values: readonly string[]; labels: readonly string[] };

/** The least a length may be: under it a shape has no faces left to draw. */
const THIN = 0.001;

const length = (label: string, min: number = THIN): MeshShapeParamSpec => ({ type: 'length', label, min });
const count = (label: string, min: number, max: number): MeshShapeParamSpec => ({ type: 'count', label, min, max, step: 1 });
const angle = (label: string, min: number, max: number): MeshShapeParamSpec => ({ type: 'angle', label, min, max, step: 1 });
const part = (label: string, min: number = 0, max: number = 1): MeshShapeParamSpec => ({ type: 'part', label, min, max, step: 0.01 });
const onOff = (label: string): MeshShapeParamSpec => ({ type: 'switch', label });

/** Every parameter, in the order an inspector lists the ones a shape has. */
export const SHAPE_PARAMS = {
    steps: count('Steps', 1, 100),
    sides: count('Sides', 3, 64),
    teeth: count('Teeth', 3, 128),
    points: count('Points', 3, 64),
    rungs: count('Rungs', 1, 100),
    posts: count('Posts', 2, 100),
    turns: { type: 'part', label: 'Turns', min: 0.25, max: 30, step: 0.25 },
    turnsRound: count('Turns round', 1, 12),
    turnsThrough: count('Turns through', 1, 12),
    length: length('Length'),
    width: length('Width'),
    radius: length('Radius'),
    outerRadius: length('Outer radius'),
    innerRadius: length('Inner radius'),
    rootRadius: length('Root radius'),
    holeRadius: length('Hole radius', 0),
    tubeRadius: length('Tube radius'),
    topRadius: length('Top radius'),
    bottomRadius: length('Bottom radius'),
    wireRadius: length('Wire radius'),
    height: length('Height'),
    depth: length('Depth'),
    thickness: length('Thickness'),
    centerHeight: length('Center height', 0),
    edgeRadius: length('Edge radius'),
    topSize: part('Top size'),
    tipOffset: part('Tip offset', -1, 1),
    lowHeight: length('Low edge height', 0),
    deck: length('Deck', 0),
    legHeight: length('Leg height', 0),
    baseWidth: length('Base width'),
    baseHeight: length('Base height', 0),
    capitalWidth: length('Capital width'),
    capitalHeight: length('Capital height', 0),
    openings: count('Openings', 1, 32),
    openingWidth: length('Opening width'),
    openingHeight: length('Opening height'),
    openingBottom: length('Opening bottom', 0),
    openingOffset: length('Opening offset', -Infinity),
    spacing: length('Spacing'),
    postSize: length('Post size'),
    railWidth: length('Rail width'),
    railDepth: length('Rail depth'),
    railHeight: length('Top rail height'),
    rungThickness: length('Rung thickness'),
    midRails: count('Middle rails', 0, 20),
    midRailThickness: length('Middle rail thickness'),
    underside: { type: 'choice', label: 'Underside', values: ['solid', 'sloped', 'open'], labels: ['Solid', 'Sloped', 'Open'] },
    treadThickness: length('Tread thickness'),
    columnRadius: length('Column radius', 0),
    toothWidth: part('Tooth width', 0.1, 0.95),
    toothTaper: part('Tooth taper'),
    sweep: angle('Sweep', 5, 360),
    clockwise: onOff('Clockwise'),
    topCut: part('Top cut', 0, 0.95),
    bottomCut: part('Bottom cut', 0, 0.95),
    segments: count('Segments', 3, 128),
    tubeSegments: count('Tube segments', 3, 64),
    rings: count('Rings', 2, 128),
    edgeSegments: count('Edge segments', 1, 16),
    widthSegments: count('Width segments', 1, 64),
    heightSegments: count('Height segments', 1, 64),
    depthSegments: count('Depth segments', 1, 64),
    detail: count('Detail', 0, 4),
    caps: onOff('Caps'),
    base: onOff('Base'),
    inside: onOff('Inside corner'),
    floor: onOff('Floor'),
    ceiling: onOff('Ceiling'),
    front: onOff('Front wall'),
    back: onOff('Back wall'),
    left: onOff('Left wall'),
    right: onOff('Right wall'),
    shading: { type: 'choice', label: 'Shading', values: ['smooth', 'flat'], labels: ['Smooth', 'Flat'] },
    origin: { type: 'choice', label: 'Origin', values: ['center', 'bottom'], labels: ['Center', 'Bottom'] },
} satisfies Record<MeshShapeParam, MeshShapeParamSpec> as Record<MeshShapeParam, MeshShapeParamSpec>;
