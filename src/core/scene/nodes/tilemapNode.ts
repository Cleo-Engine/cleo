import { Tilemap } from "../../../graphics/tilemap/tilemap";
import { vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";

/**
 * Where Studio shows a template's tilemap stamped (graphics/tilemap/stamp.ts): the scene's map it lands on and the
 * host cell its cell (0, 0) lands on. Never saved.
 */
export interface EditorTileStamp {
    host: TilemapNode;
    anchor: [number, number];
}

/**
 * 2D tile grid.
 */

export class TilemapNode extends Node {
    private _tilemap: Tilemap;
    /**
     * Inside a placed template copy, lay this map's tiles onto the scene's own tilemap (a stamp) instead of being a
     * map of its own: previewed in Studio, baked into the scene's map by a build, written onto it when a script
     * spawns the template. On by default; off keeps it a separate map.
     */
    public stamp: boolean = true;
    /**
     * Set by Studio while it shows this map stamped onto `host`: the 2D pass draws it through the host's preview
     * instead, and picking and the bounds follow where its cells land. Null otherwise; never saved.
     */
    public editorStamp: EditorTileStamp | null = null;

    constructor(name: string, tilemap: Tilemap, id: string = uuidv4()) {
        super(name, 'tilemap', id);
        this._tilemap = tilemap;
        this._tilemap.setOrigin(this.worldPosition);
    }

    public get tilemap(): Tilemap { return this._tilemap; }

    /** Swap in a different map while keeping this node and its transform. Frees the old one's resources. */
    public setTilemap(tilemap: Tilemap): void {
        this._tilemap.dispose();
        this._tilemap = tilemap;
        this._tilemap.setOrigin(this.worldPosition);
    }

    public update(delta: number, time: number): void {
        super.update(delta, time);
        // Keep the map's origin on the node so painting, picking and collision all follow it.
        this._tilemap.setOrigin(this.worldPosition);
        this._tilemap.update(delta, time);
    }

    /**
     * World-space extent of everything painted.
     *
     * Syncs the map origin first: this reads the map in world space outside the per-frame update, which
     * Studio never runs. A map Studio shows stamped measures where its cells land on the host.
     */
    public getBoundingBox(): { min: vec3, max: vec3 } {
        const stamp = this.editorStamp;
        const p = this.worldPosition;
        this._tilemap.setOrigin(p);
        const b = this._tilemap.bounds();
        // The map whose cells are measured, and the offset of this map's cells on it.
        const on = stamp ? stamp.host.tilemap : this._tilemap;
        const [dc, dr] = stamp ? stamp.anchor : [0, 0];
        if (stamp) on.setOrigin(stamp.host.worldPosition);
        if (!b) {
            const e = Math.max(this._tilemap.grid.cellWidth, this._tilemap.grid.cellHeight);
            return {
                min: vec3.fromValues(p[0] - e, p[1] - e, p[2] - e),
                max: vec3.fromValues(p[0] + e, p[1] + e, p[2] + e),
            };
        }
        // cellToWorld is affine in (col,row) for square and isometric grids, so the four extreme cells
        // bound the whole map; hex adds at most a half-cell parity wobble, covered by the padding below.
        const hw = on.grid.cellWidth / 2, hh = on.grid.cellHeight / 2;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [c, r] of [[b.minCol, b.minRow], [b.maxCol, b.minRow], [b.minCol, b.maxRow], [b.maxCol, b.maxRow]]) {
            const [x, y] = on.cellToWorld(c + dc, r + dr);
            minX = Math.min(minX, x - hw); maxX = Math.max(maxX, x + hw);
            minY = Math.min(minY, y - hh); maxY = Math.max(maxY, y + hh);
        }
        const depth = this._tilemap.collisionDepth;
        return {
            min: vec3.fromValues(minX, minY, p[2] - depth),
            max: vec3.fromValues(maxX, maxY, p[2] + depth),
        };
    }

    protected _serializePayload(): any {
        return { tilemap: this._tilemap.serialize(), ...(this.stamp ? {} : { stamp: false }) };
    }

    public static parse(parent: Node, json: any) {
        const node = new TilemapNode(json.name, Tilemap.deserialize(json.tilemap), json.id);
        node.stamp = json.stamp !== false;
        Node.finishParse(node, parent, json);
    }
}
