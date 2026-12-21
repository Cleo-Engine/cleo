import { v4 as uuidv4 } from 'uuid';
import { CleoEngine } from "../../engine";
import { Tilemap } from "../../../graphics/tilemap/tilemap";
import { stampAnchor, stampInto } from "../../../graphics/tilemap/stamp";
import { Node } from "./node";
import { TilemapNode } from "./tilemapNode";

/**
 * A template's tilemap as a build ships it (Studio's bakeTileStamps.ts): a stamp waiting to be laid onto the scene's
 * own tilemap (graphics/tilemap/stamp.ts). When a copy of the template starts in a running scene it writes its
 * tiles onto the scene's first tilemap, cell for cell from the cell under its own cell (0, 0), and lets its data go:
 * the tiles stay where they were laid when the copy is removed. In a scene with no tilemap it shows its tiles as a
 * tilemap of its own instead (a child). Otherwise an empty node: its children, scripts and id are the template's, so
 * `scene.instantiate` returns it like any root.
 */
export class TileStampNode extends Node {
    /** The stamp's tilemap, as `Tilemap.serialize` wrote it; null once laid. */
    private _stampData: any | null;

    constructor(name: string, data: any, id: string = uuidv4()) {
        super(name, 'tileStamp', id);
        this._stampData = data ?? null;
    }

    /** Whether its tiles are still waiting to be laid. */
    public get pending(): boolean { return this._stampData !== null; }

    /** Laid as it starts: with its scene, or as soon as it is attached to a running one (a spawned copy). */
    public override start(): void {
        super.start();
        if (this._hasStarted) this._layStamp();
    }

    /** @internal Node.spawn's hook: a copy that started asleep is laid when a running scene wakes it. */
    protected override _cleoAfterWake(): void {
        this._layStamp();
    }

    /**
     * Lay the tiles onto the scene's first tilemap now, or show them as a tilemap of its own when the scene has none.
     * Once; never while the scene is being edited. Returns whether it was laid.
     */
    public layStamp(): boolean {
        return this._layStamp();
    }

    private _layStamp(): boolean {
        const scene = this._scene;
        if (!this._stampData || !scene || CleoEngine.authoringMode) return false;
        const data = this._stampData;
        this._stampData = null;
        const stamp = Tilemap.deserialize(data);
        let host: TilemapNode | null = null;
        for (const node of scene.tilemaps) {
            if (node.markForRemoval || node.parent === this) continue;
            host = node;
            break;
        }
        if (!host) {
            const own = new TilemapNode(this.name, stamp);
            own.stamp = false;
            this.addChild(own);
            return false;
        }
        stamp.setOrigin(this.worldPosition);
        host.tilemap.setOrigin(host.worldPosition);
        stampInto(host.tilemap, stamp, stampAnchor(host.tilemap, stamp));
        stamp.dispose();
        return true;
    }

    protected _serializePayload(): any {
        return this._stampData ? { tileStamp: this._stampData } : {};
    }

    public static parse(parent: Node, json: any) {
        const node = new TileStampNode(json.name, json.tileStamp ?? null, json.id);
        Node.finishParse(node, parent, json);
    }
}
