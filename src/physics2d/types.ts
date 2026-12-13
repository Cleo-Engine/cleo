// The 2D physics vocabulary: what a tile is to a body, the shapes the world is made of, and the layers
// areas filter by. A leaf module: no engine imports, so the scene graph, the tilemap and the tests can all
// reach it without a cycle.

/** A cell nothing collides with. */
export const TILE_NONE = 0;
/** A cell that is solid all the way through. */
export const TILE_SOLID = 1;
/** A cell stood on from above and passed through from below and the sides (TileMeta.oneWay). */
export const TILE_ONE_WAY = 2;
/** A cell solid below a line from its left edge's height to its right edge's (TileMeta.slope). */
export const TILE_SLOPE = 3;

/**
 * A cell whose tile has its own collision outline (TileMeta.shape): solid inside a convex polygon, or a one-way
 * platform along its top when the tile is one-way. The grid gives the polygon (Grid2D.shape).
 */
export const TILE_SHAPE = 4;

/** What a cell is to a body: one of the TILE_ kinds. */
export type TileKind = typeof TILE_NONE | typeof TILE_SOLID | typeof TILE_ONE_WAY | typeof TILE_SLOPE | typeof TILE_SHAPE;

/**
 * An orthogonal tile grid as the 2D physics reads it. Cell (col, row) spans x in
 * [originX + col * cellWidth, originX + (col + 1) * cellWidth] and y in
 * [originY - (row + 1) * cellHeight, originY - row * cellHeight]: rows grow DOWNWARD, as a tilemap's do.
 */
export interface Grid2D {
    readonly originX: number;
    readonly originY: number;
    readonly cellWidth: number;
    readonly cellHeight: number;
    /**
     * What cell (col, row) is (a TILE_ kind). For a slope, its floor heights at the left and right edges,
     * fractions of the cell, are written into `slope`.
     */
    sample(col: number, row: number, slope: [number, number]): number;
    /** The world polygon of a TILE_SHAPE cell, or null. A grid without it has no shaped cells. */
    shape?(col: number, row: number): ConvexShape2D | null;
}

/**
 * Something a body stands on and is carried by: a 2D collider's box or shape. `dx`/`dy` are how far it moved this
 * step; `owner` is its node (null for a tile's shape).
 */
export interface Ground2D {
    dx: number;
    dy: number;
    owner: unknown;
}

/**
 * A box collider of the 2D world (Body2DNode): solid, or a one-way platform. `dx`/`dy` are how far it moved
 * this step, which a body standing on it is carried by.
 */
export interface Box2D extends Ground2D {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    oneWay: boolean;
    /** The node it belongs to, for whoever asks what a body stands on. */
    owner: unknown;
}

/** An edge a body stands on: its outward normal points up within 50 degrees of straight up. */
export const EDGE_FLOOR = 0;
/** An edge that stops a body moving sideways: steeper than a floor, not facing down past 50 degrees. */
export const EDGE_WALL = 1;
/** An edge a body's head meets: its outward normal points down within 50 degrees of straight down. */
export const EDGE_CEILING = 2;

/**
 * A convex polygon of the 2D world: a Collider 2D's circle, capsule or polygon, or a shaped tile, in world units.
 * Built by src/physics2d/shape2d.ts (setConvexShape2D), which fills everything below from the corners.
 */
export interface ConvexShape2D extends Ground2D {
    /** Corners, flat xy pairs, counter-clockwise. */
    verts: number[];
    count: number;
    /** Each edge's outward unit normal (edge i runs from corner i to corner i + 1), flat xy pairs. */
    normals: number[];
    /** Each edge's EDGE_ kind. */
    kinds: number[];
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    /** Stood on from above only, along its floor edges, as a one-way platform. */
    oneWay: boolean;
    /** The two ends of its floor (its floor edges, which run unbroken), the left one first; NaN when it has none. */
    floorX0: number;
    floorY0: number;
    floorX1: number;
    floorY1: number;
    /** @internal A spatial index's mark, so a query lists it once. */
    stamp: number;
}

/** Finds the shapes near a rectangle (src/physics2d/shape2d.ts ShapeIndex2D). */
export interface ShapeQuery2D {
    /** The shapes that may touch [minX, minY, maxX, maxY]: a list valid until the next query. */
    query(minX: number, minY: number, maxX: number, maxY: number): readonly ConvexShape2D[];
}

/** Everything a body collides with in one step. */
export interface CollisionWorld2D {
    grids: Grid2D[];
    boxes: Box2D[];
    /** Convex colliders (Collider 2D circles, capsules, polygons); absent: none. */
    shapes?: ConvexShape2D[];
    /** Finds `shapes` near a point when there are many; absent: every query walks them all. */
    shapeIndex?: ShapeQuery2D | null;
}

/** An axis-aligned rectangle: [minX, minY, maxX, maxY]. */
export type Rect2D = [number, number, number, number];
