import { convexHull2D, rects2DIntersect } from '../core/math';
import { decayRequests } from '../core/control/intent';
import { logScriptError } from '../core/scripting/scriptErrors';
import { Node } from '../core/scene/nodes/node';
import { routeTrigger } from '../core/scene/nodes/nodeScripting';
import { SpriteNode } from '../core/scene/nodes/spriteNode';
import { CharacterBody2DNode } from '../core/scene/nodes/characterBody2DNode';
import type { Body2DNode } from '../core/scene/nodes/body2DNode';
import type { DrawnShape2DNode } from '../core/scene/nodes/drawnShape2DNode';
import type { TriggerNode } from '../core/scene/nodes/triggerNode';
import type { TilemapNode } from '../core/scene/nodes/tilemapNode';
import { createMoveResult, floorBetween, moveAndSlide, overlapsSolid, raycast2D } from './collide2d';
import type { RayHit2D } from './collide2d';
import { stepBody2D } from './body2d';
import type { Locomotion2DTuning } from './locomotion2d';
import { ShapeIndex2D, createConvexShape2D, setConvexShape2D } from './shape2d';
import { TILE_NONE, TILE_SHAPE, TILE_SLOPE } from './types';
import type { Box2D, CollisionWorld2D, ConvexShape2D, Grid2D, Ground2D } from './types';
import { DEFAULT_LAYER_NAMES, LAYER, layerByName, layersCollide } from '../physics/collisionLayers';

/** What the 2D world reads from the scene each step (the scene's typed lists). */
export interface World2DSceneView {
    readonly tilemaps: ReadonlySet<TilemapNode>;
    readonly bodies2D: ReadonlySet<CharacterBody2DNode>;
    readonly colliders2D: ReadonlySet<Body2DNode>;
    /** Its Shape 2Ds: those that are solid collide as colliders do. */
    readonly shapes2D?: ReadonlySet<DrawnShape2DNode>;
    /** The scene's 2D triggers (Trigger nodes in a 2D scene). */
    readonly areas2D: ReadonlySet<TriggerNode>;
}

/**
 * The layer tilemaps are on, for a collider's mask (see Body2DNode): Default. The 2D world's layers are the
 * project's collision layers, the same table its 3D physics names (src/physics/collisionLayers.ts).
 */
export const TILEMAP_LAYER = LAYER.DEFAULT;

/** Whether two colliders' layers and masks let them collide: each one's mask holds the other's layer. */
export { layersCollide };

/** A 2D collider's fall speed is held under this (world units per second). */
const MAX_FALL_SPEED = 50;
/** Seconds for a resting collider's sideways speed to fall to a third: ground drag, so a slid crate stops. */
const GROUND_DRAG_SECONDS = 0.15;
/** Each step of a falling collider is cut into substeps of at most this, as a character body's are. */
const MAX_SUBSTEP = 1 / 120;
/** Past this many shaped colliders, queries find them through a spatial hash instead of walking them all. */
const SHAPE_INDEX_MIN = 64;

/** Past this many cells in a map's painted rectangle, its cells' kinds are read from the map each time, not kept. */
const MAX_KIND_CACHE_CELLS = 1 << 22;

/**
 * A tilemap as the 2D world reads it, kept across steps: its cells' kinds (Tilemap.collision2DAt), each read once
 * and kept in a flat array over the painted rectangle, and its shaped tiles' polygons in the world, built when first
 * met. Both are forgotten when the map is painted or moved.
 */
class TilemapGrid2D implements Grid2D {
    public originX = 0;
    public originY = 0;
    public cellWidth = 1;
    public cellHeight = 1;
    private readonly _shapes = new Map<number, ConvexShape2D | null>();
    private _version = -1;
    private readonly _local: number[] = [];
    // Kinds over the painted rectangle (-1: not read yet); a slope's two heights by cell, for its few cells.
    private _kinds = new Int8Array(0);
    private readonly _slopes = new Map<number, [number, number]>();
    private _minCol = 0;
    private _minRow = 0;
    private _cols = 0;
    private _rows = 0;
    private _cached = false;

    constructor(private readonly node: TilemapNode) {}

    /** Bring it up to the map's place and cell size, forgetting what it read when the map moved or was painted. */
    public sync(): void {
        const map = this.node.tilemap, p = this.node.worldPosition;
        const g = map.grid;
        if (p[0] !== this.originX || p[1] !== this.originY || g.cellWidth !== this.cellWidth || g.cellHeight !== this.cellHeight
            || map.version !== this._version) {
            this._shapes.clear();
            this._slopes.clear();
            const b = map.bounds();
            const cols = b ? b.maxCol - b.minCol + 1 : 0, rows = b ? b.maxRow - b.minRow + 1 : 0;
            this._cached = !!b && cols * rows <= MAX_KIND_CACHE_CELLS;
            this._minCol = b?.minCol ?? 0; this._minRow = b?.minRow ?? 0;
            this._cols = cols; this._rows = rows;
            if (this._cached) {
                if (this._kinds.length < cols * rows) this._kinds = new Int8Array(cols * rows);
                this._kinds.fill(-1, 0, cols * rows);
            }
        }
        this.originX = p[0]; this.originY = p[1];
        this.cellWidth = g.cellWidth; this.cellHeight = g.cellHeight;
        this._version = map.version;
    }

    public sample(col: number, row: number, slope: [number, number]): number {
        if (!this._cached) return this.node.tilemap.collision2DAt(col, row, slope);
        const c = col - this._minCol, r = row - this._minRow;
        // Outside the painted rectangle every cell is empty.
        if (c < 0 || r < 0 || c >= this._cols || r >= this._rows) return TILE_NONE;
        const i = r * this._cols + c;
        let k = this._kinds[i];
        if (k < 0) {
            k = this.node.tilemap.collision2DAt(col, row, slope);
            this._kinds[i] = k;
            if (k === TILE_SLOPE) this._slopes.set(i, [slope[0], slope[1]]);
            return k;
        }
        if (k === TILE_SLOPE) { const s = this._slopes.get(i)!; slope[0] = s[0]; slope[1] = s[1]; }
        return k;
    }

    public shape(col: number, row: number): ConvexShape2D | null {
        // Exact for |col|, |row| < 2^20: far past any map.
        const key = (row + 1048576) * 2097152 + (col + 1048576);
        let s = this._shapes.get(key);
        if (s !== undefined) return s;
        const outline = this.sample(col, row, [0, 0]) === TILE_SHAPE ? this.node.tilemap.collision2DShapeAt(col, row) : null;
        if (!outline) s = null;
        else {
            const local = this._local;
            local.length = 0;
            const x0 = this.originX + col * this.cellWidth, y0 = this.originY - (row + 1) * this.cellHeight;
            const pairs: [number, number][] = [];
            for (let i = 0; i + 1 < outline.points.length; i += 2) pairs.push([x0 + outline.points[i] * this.cellWidth, y0 + outline.points[i + 1] * this.cellHeight]);
            // A drawn outline may fold inward; a body meets its hull (as the tileset editor says).
            for (const [x, y] of convexHull2D(pairs)) local.push(x, y);
            s = setConvexShape2D(createConvexShape2D(null, outline.oneWay), local, local.length / 2);
            if (s.count === 0) s = null;
        }
        this._shapes.set(key, s);
        return s;
    }
}

/**
 * The scene's 2D physics (Scene.physics2D): each frame the application plays, it drops every 2D collider with
 * mass and moves every 2D character body through the tilemaps and 2D colliders, carries what stands on
 * moving platforms, and tells 2D triggers what came in and went out. Queries (raycast, overlap) read the
 * same world between steps.
 */
export class World2D {
    /** World units per second squared, down: what pulls a 2D collider with mass (times its gravityScale). */
    public gravity: number = 9.81;
    private readonly _world: CollisionWorld2D = { grids: [], boxes: [], shapes: [], shapeIndex: null };
    /** What each collider is in the world (its box or its shape), for what stands on it to be carried by. */
    private readonly _groundByOwner = new Map<Node, Ground2D>();
    /** Each tilemap's grid, kept across steps (its shaped tiles' polygons are built once). */
    private readonly _gridOf = new WeakMap<TilemapNode, TilemapGrid2D>();
    /** Each shaped collider's polygon, with the outline version it was built from. */
    private readonly _shapeOf = new WeakMap<Body2DNode, { shape: ConvexShape2D, version: number }>();
    /** Each solid Shape 2D's convex pieces, likewise. */
    private readonly _piecesOf = new WeakMap<DrawnShape2DNode, { shapes: ConvexShape2D[], version: number }>();
    private readonly _index = new ShapeIndex2D();
    /** The shapes the index was built over, to tell when it must be built again. */
    private readonly _indexed: ConvexShape2D[] = [];
    private _shapesMoved = false;
    private readonly _move = createMoveResult();
    /** The body whose script hook the bound {@link _hook} calls, and the tuning it may retune mid-frame. */
    private _hookBody: CharacterBody2DNode | null = null;
    private _hookTuning: Locomotion2DTuning | null = null;
    private readonly _hook = (dt: number, substep: number): boolean => this._callHook(dt, substep);
    private readonly _bodyRect: [number, number, number, number] = [0, 0, 0, 0];
    private readonly _areaRect: [number, number, number, number] = [0, 0, 0, 0];
    private readonly _otherRect: [number, number, number, number] = [0, 0, 0, 0];
    /** The world one falling collider sees: the grids and boxes its layers collide with, never itself. */
    private readonly _seen: CollisionWorld2D = { grids: [], boxes: [], shapes: [] };

    /** The world as of the last step (or {@link refresh}): what queries read. */
    public get world(): CollisionWorld2D { return this._world; }

    /** Where the project's collision layer names come from (the scene hands it its 3D physics' table). */
    private _layerNames: () => readonly string[] | null | undefined = () => null;

    /** @internal Read the layer names from `source` (Scene does, from its PhysicsSystem): one table for 2D and 3D. */
    public layerNamesFrom(source: () => readonly string[] | null | undefined): void { this._layerNames = source; }

    /**
     * The project's collision layer names (Options ▸ Project ▸ Layers), index 0 being layer 1: the same
     * table as the 3D physics'.
     */
    public get layerNames(): readonly string[] { return this._layerNames() ?? DEFAULT_LAYER_NAMES; }

    /** The bit of the collision layer called `name` ("Default", a project's own, or "Layer 7"), or 0. */
    public layer(name: string): number { return layerByName(this.layerNames, name); }

    /** The mask of every collision layer named: `body.mask = physics2D.layers('Default', 'Enemies')`. */
    public layers(...names: string[]): number {
        let mask = 0;
        for (const name of names) mask |= this.layer(name);
        return mask;
    }

    /**
     * Rebuild the collision world from the scene: its tilemaps and enabled 2D colliders, as they stand. Shapes are
     * rebuilt only for colliders that moved or changed, and their spatial index only when one did.
     */
    public refresh(view: World2DSceneView, carry: boolean = false): void {
        const grids: Grid2D[] = this._world.grids;
        grids.length = 0;
        for (const node of view.tilemaps) {
            const map = node.tilemap;
            if (map.grid.kind !== 'orthogonal') continue;
            let grid = this._gridOf.get(node);
            if (!grid) { grid = new TilemapGrid2D(node); this._gridOf.set(node, grid); }
            grid.sync();
            grids.push(grid);
        }
        const boxes = this._world.boxes;
        const shapes = this._world.shapes!;
        boxes.length = 0;
        const shapeCount = shapes.length;
        shapes.length = 0;
        this._groundByOwner.clear();
        this._shapesMoved = false;
        for (const node of view.colliders2D) {
            const p = node.worldPosition;
            const dx = carry && Number.isFinite(node.lastX) ? p[0] - node.lastX : 0;
            const dy = carry && Number.isFinite(node.lastY) ? p[1] - node.lastY : 0;
            if (carry) { node.lastX = p[0]; node.lastY = p[1]; }
            if (!node.enabled || !node.visible) continue;
            const oneWay = node.kind === 'oneWay';
            if (node.isShaped) {
                const s = this._shapeFor(node);
                if (s.count === 0) continue;
                s.dx = dx; s.dy = dy; s.oneWay = oneWay;
                shapes.push(s);
                this._groundByOwner.set(node, s);
                continue;
            }
            const b = node.bounds();
            const box: Box2D = { minX: b[0], minY: b[1], maxX: b[2], maxY: b[3], oneWay, dx, dy, owner: node };
            boxes.push(box);
            this._groundByOwner.set(node, box);
        }
        for (const node of view.shapes2D ?? []) {
            const p = node.worldPosition;
            const dx = carry && Number.isFinite(node.lastX) ? p[0] - node.lastX : 0;
            const dy = carry && Number.isFinite(node.lastY) ? p[1] - node.lastY : 0;
            if (carry) { node.lastX = p[0]; node.lastY = p[1]; }
            if (!node.enabled || !node.visible) continue;
            const oneWay = node.kind === 'oneWay';
            for (const s of this._piecesFor(node)) {
                if (s.count === 0) continue;
                s.dx = dx; s.dy = dy; s.oneWay = oneWay;
                shapes.push(s);
                // Any one of them carries what stands on it: they move together.
                if (!this._groundByOwner.has(node)) this._groundByOwner.set(node, s);
            }
        }
        // The index, over many shapes, rebuilt when one moved or the list changed.
        if (shapes.length > SHAPE_INDEX_MIN) {
            const changed = this._shapesMoved || shapes.length !== shapeCount || this._world.shapeIndex !== this._index
                || shapes.some((s, i) => this._indexed[i] !== s);
            if (changed) {
                this._index.build(shapes);
                this._indexed.length = 0;
                for (const s of shapes) this._indexed.push(s);
            }
            this._world.shapeIndex = this._index;
        } else this._world.shapeIndex = null;
    }

    /** A shaped collider's polygon, rebuilt when its outline in the world changed. */
    private _shapeFor(node: Body2DNode): ConvexShape2D {
        let entry = this._shapeOf.get(node);
        if (!entry) { entry = { shape: createConvexShape2D(node), version: -1 }; this._shapeOf.set(node, entry); }
        const outline = node.worldOutline();
        if (outline.version !== entry.version) {
            setConvexShape2D(entry.shape, outline.verts, outline.count);
            entry.version = outline.version;
            this._shapesMoved = true;
        }
        return entry.shape;
    }

    /** A solid Shape 2D's convex pieces, rebuilt when it moved or its outline changed. */
    private _piecesFor(node: DrawnShape2DNode): ConvexShape2D[] {
        let entry = this._piecesOf.get(node);
        if (!entry) { entry = { shapes: [], version: -1 }; this._piecesOf.set(node, entry); }
        const { pieces, version } = node.solidPieces();
        if (version !== entry.version) {
            entry.version = version;
            while (entry.shapes.length < pieces.length) entry.shapes.push(createConvexShape2D(node));
            entry.shapes.length = pieces.length;
            pieces.forEach((verts, i) => setConvexShape2D(entry!.shapes[i], verts, verts.length / 2));
            this._shapesMoved = true;
        }
        return entry.shapes;
    }

    /** One frame of `dt` seconds of application time. */
    public step(dt: number, view: World2DSceneView): void {
        if (!(dt > 0)) return;
        this.refresh(view, true);
        // Colliders with mass fall first, so a body standing on one this frame stands where it landed.
        for (const collider of view.colliders2D) {
            if (!collider.isDynamic || !collider.enabled || !collider.visible || collider.markForRemoval) continue;
            this._stepCollider(collider, dt);
        }
        for (const body of view.bodies2D) {
            if (body.markForRemoval || !body.visible) continue;
            this._stepBody(body, dt);
        }
        this._updateAreas(view);
    }

    /**
     * One body's frame: carried by the platform it stands on, then the pure step (src/physics2d/body2d.ts)
     * -- its script's `onMove2D` each substep, the generic locomotion when something drove it this frame,
     * gravity and move-and-slide. Its jump request ages a frame, as on a 3D Character.
     */
    private _stepBody(body: CharacterBody2DNode, dt: number): void {
        const pos = body.position;
        const sim = body.sim;
        sim.x = pos[0]; sim.y = pos[1];
        sim.halfWidth = body.size[0] / 2; sim.height = body.size[1];
        sim.stepHeight = body.stepHeight; sim.oneWayPlatforms = body.oneWayPlatforms;

        // Carried by the platform it stands on, by what the platform moved since the last step.
        const ground = body.groundNode ? this._groundByOwner.get(body.groundNode) : undefined;
        if (ground && body.contacts.grounded && (ground.dx !== 0 || ground.dy !== 0)) {
            sim.x += ground.dx;
            sim.y += ground.dy;
        }

        const tuning = body.tuning;
        const driven = body._takeDriven();
        const intent = driven ? body.drive() : null;
        // Only a script that defines the hook pays for the call (a class script's methods are own properties).
        const scripted = body.onMove2D !== CharacterBody2DNode.prototype.onMove2D;
        this._hookBody = body; this._hookTuning = tuning;
        stepBody2D(this._world, sim, intent, tuning, dt, scripted ? this._hook : null, this._move);
        this._hookBody = null; this._hookTuning = null;
        // `drive()` above marks it again; this frame is spent.
        body._takeDriven();
        if (intent) decayRequests(intent, dt);

        body.groundNode = sim.groundBox ? sim.groundBox.owner as Node : null;
        body.isJumping = sim.state.jumping;
        body.setPosition([sim.x, sim.y, pos[2]]);

        if (body.flipSprites) {
            const left = sim.state.facing < 0;
            for (const child of body.children)
                if (child instanceof SpriteNode && child.sprite.flipX !== left) child.sprite.flipX = left;
        }
    }

    /**
     * One falling collider's frame: gravity into its velocity, then a move-and-slide through what its layers
     * collide with -- the tilemaps (layer 1) and the other colliders, never itself -- in substeps, so it
     * cannot tunnel through a thin floor. Landing, hitting a ceiling or a wall stops it along that axis; at
     * rest its sideways speed drags out. Carried by a moving collider it rests on. Everything under it moves
     * with it; its own box moves too, so a body standing on it this frame stands where it landed.
     */
    private _stepCollider(node: Body2DNode, dt: number): void {
        const seen = this._seen;
        seen.grids.length = 0;
        seen.boxes.length = 0;
        seen.shapes!.length = 0;
        if (node.mask & TILEMAP_LAYER) for (const g of this._world.grids) seen.grids.push(g);
        const own = this._groundByOwner.get(node) as Box2D | undefined;
        for (const box of this._world.boxes) {
            if (box === own) continue;
            const other = box.owner as Body2DNode;
            if (layersCollide(node.layer, node.mask, other.layer ?? 1, other.mask ?? -1)) seen.boxes.push(box);
        }
        for (const s of this._world.shapes!) {
            const other = s.owner as Body2DNode;
            if (layersCollide(node.layer, node.mask, other.layer ?? 1, other.mask ?? -1)) seen.shapes!.push(s);
        }

        const p = node.worldPosition;
        const halfWidth = node.size[0] / 2, height = node.size[1];
        // Feet-centred, as the sweep reads a body: the middle of the box's bottom edge.
        const shape = { x: p[0], y: p[1] - height / 2, halfWidth, height };
        const v = node.velocity2D;
        // Carried by a moving collider it was resting on, by what that moved since the last step.
        const ground = node.grounded ? this._restingOn.get(node) : undefined;
        if (ground && (ground.dx !== 0 || ground.dy !== 0)) { shape.x += ground.dx; shape.y += ground.dy; }

        v[1] = Math.max(-MAX_FALL_SPEED, v[1] - this.gravity * node.gravityScale * dt);
        const steps = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
        const sub = dt / steps;
        let grounded = false;
        let restingOn: Ground2D | null = null;
        for (let i = 0; i < steps; i++) {
            const out = moveAndSlide(seen, shape, v[0] * sub, v[1] * sub,
                { dropThrough: false, stepUp: 0, snapDown: 0, grounded }, this._move);
            shape.x = out.x; shape.y = out.y;
            if ((out.hitLeft && v[0] < 0) || (out.hitRight && v[0] > 0)) v[0] = 0;
            if (out.hitCeiling && v[1] > 0) v[1] = 0;
            grounded = out.grounded && v[1] <= 0;
            if (grounded) { v[1] = 0; restingOn = out.groundBox; }
        }
        if (grounded) v[0] *= Math.exp(-dt / GROUND_DRAG_SECONDS);
        node.grounded = grounded;
        if (restingOn) this._restingOn.set(node, restingOn); else this._restingOn.delete(node);

        const cy = shape.y + height / 2;
        node.setWorldPosition([shape.x, cy, p[2]]);
        if (own) {
            const dx = shape.x - p[0], dy = cy - p[1];
            own.minX += dx; own.maxX += dx; own.minY += dy; own.maxY += dy;
            own.dx += dx; own.dy += dy;
        }
        node.lastX = shape.x; node.lastY = cy;
    }

    /** What a falling collider rested on at its last step, which carries it while it moves. */
    private readonly _restingOn = new WeakMap<Body2DNode, Ground2D>();

    /** The bound hook: the body's `onMove2D`, then what it may have retuned for the rest of the frame. */
    private _callHook(dt: number, substep: number): boolean {
        const body = this._hookBody!, tuning = this._hookTuning!;
        let owned = false;
        try { owned = body.onMove2D(dt, substep) === true; }
        catch (e) { logScriptError(`Error in onMove2D for node ${body.name}`, e, 'Script'); }
        tuning.maxFallSpeed = Math.max(0, Number.isFinite(body.maxFallSpeed) ? body.maxFallSpeed : tuning.maxFallSpeed);
        tuning.gravityScale = Math.max(0, Number.isFinite(body.gravityScale) ? body.gravityScale : tuning.gravityScale);
        tuning.movement = body.movement === 'fly' ? 'fly' : 'walk';
        return owned;
    }

    /** The character body an area rides on (its nearest ancestor), whose facing mirrors the area's offset. */
    private static _ownerBody(node: Node): CharacterBody2DNode | null {
        for (let p = node.parent; p; p = p.parent) if (p instanceof CharacterBody2DNode) return p;
        return null;
    }

    private _updateAreas(view: World2DSceneView): void {
        for (const area of view.areas2D) {
            const before = area.touching;
            const now = new Set<Node>();
            if (area.enabled && area.visible && !area.markForRemoval) {
                const owner = World2D._ownerBody(area);
                area.bounds(!!owner && owner.facing < 0, this._areaRect);
                for (const body of view.bodies2D) {
                    if (body === owner || body.markForRemoval || !body.visible || !(area.mask & body.layer)) continue;
                    const p = body.worldPosition;
                    const r = this._bodyRect;
                    r[0] = p[0] - body.size[0] / 2; r[1] = p[1]; r[2] = p[0] + body.size[0] / 2; r[3] = p[1] + body.size[1];
                    if (rects2DIntersect(this._areaRect, r)) now.add(body);
                }
                // Colliders on a layer it looks for: a crate landing on a pressure plate.
                for (const collider of view.colliders2D) {
                    if (!collider.enabled || !collider.visible || collider.markForRemoval || !(area.mask & collider.layer)) continue;
                    if (rects2DIntersect(this._areaRect, collider.bounds(this._otherRect))) now.add(collider);
                }
                for (const shape of view.shapes2D ?? []) {
                    if (!shape.enabled || !shape.visible || shape.markForRemoval || !(area.mask & shape.layer)) continue;
                    if (rects2DIntersect(this._areaRect, shape.bounds(this._otherRect))) now.add(shape);
                }
                if (area.detectAreas) {
                    for (const other of view.areas2D) {
                        if (other === area || !other.enabled || !other.visible || other.markForRemoval || !(area.mask & other.layer)) continue;
                        const otherOwner = World2D._ownerBody(other);
                        if (otherOwner && otherOwner === owner) continue;
                        other.bounds(!!otherOwner && otherOwner.facing < 0, this._otherRect);
                        if (rects2DIntersect(this._areaRect, this._otherRect)) now.add(other);
                    }
                }
            }
            for (const n of before) if (!now.has(n)) { area.onTriggerExit(n); n.onTriggerExit(area); routeTrigger(area, 'exit', n); routeTrigger(n, 'exit', area); }
            for (const n of now) if (!before.has(n)) { area.onTriggerEnter(n); n.onTriggerEnter(area); routeTrigger(area, 'enter', n); routeTrigger(n, 'enter', area); }
            before.clear();
            for (const n of now) before.add(n);
        }
    }

    // --- queries ------------------------------------------------------------------------------------------

    /** The first solid thing along a ray from (x, y) in direction (dx, dy), within `maxDistance`. */
    public raycast(x: number, y: number, dx: number, dy: number, maxDistance: number): RayHit2D | null {
        return raycast2D(this._world, x, y, dx, dy, maxDistance);
    }

    /**
     * The top of the ground under a body `halfWidth` either side of `x`, from `fromY` down to `fromY - depth`
     * -- one-way platforms included, unlike {@link raycast} -- or -Infinity when there is none: a ledge test.
     */
    public groundBelow(x: number, halfWidth: number, fromY: number, depth: number): number {
        const floor = floorBetween(this._world, { x, y: fromY, halfWidth, height: 0.1 }, fromY, fromY - Math.max(0, depth), false);
        return Number.isFinite(floor) ? floor : -Infinity;
    }

    /** Whether the box [minX, minY, maxX, maxY] overlaps a solid tile or 2D collider. */
    public overlapsSolid(minX: number, minY: number, maxX: number, maxY: number): boolean {
        return overlapsSolid(this._world, minX, minY, maxX, maxY);
    }
}
