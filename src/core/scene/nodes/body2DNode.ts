import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { Shape2DNode, type Shape2DKind } from "./shape2DNode";
import { applyPreset } from "../../presets";
import { BODY_2D_PRESETS, type Body2DPreset } from "./presets2D";

/** What a 2D collider is to a body: a solid block, or a platform stood on from above only. */
export type Body2DKind = 'solid' | 'oneWay';

/** A 2D collider's outline: the 2D shape kinds (Shape2DKind), shared with the Light Occluder 2D. */
export type Body2DShapeKind = Shape2DKind;

/**
 * A collider of the 2D world: a solid block or a one-way platform, centred on the node, that 2D character bodies
 * (CharacterBody2DNode) collide with like tiles. Its `shape` is a box (`size` is the whole box, world-aligned
 * whatever the node's rotation), or a circle, capsule or convex polygon, which turn and scale with the node: their
 * tops are floors like slopes, their sides walls (src/physics2d/shape2d.ts). Everything under it moves with it.
 *
 * Mass 0 (the default): it stays where it is put. Move the node -- a script, a sequence -- and it is a
 * moving platform: a body standing on it is carried along.
 * Mass above 0 (a box only): it falls (`gravityScale` times the 2D world's gravity) and lands on the tilemaps' solid
 * and one-way tiles and on other colliders, pushed by nothing but what a script gives its `velocity2D`.
 *
 * Its `layer` is the collision layer it is on, its `mask` the layers it collides with: two colliders collide
 * when each one's mask holds the other's layer. The layers are the project's, named once for its 2D and 3D
 * physics alike (src/physics/collisionLayers.ts); tilemaps are on Default (layer 1). A Trigger looking for its
 * layer sees it.
 */
export class Body2DNode extends Shape2DNode {
    public kind: Body2DKind = 'solid';
    /** Off: nothing collides with it (a door that has opened). */
    public enabled: boolean = true;
    /** 0: static or moved by hand. Above 0: falls and lands (see the class comment). */
    public mass: number = 0;
    /** How strongly the 2D world's gravity pulls it, when it has mass. */
    public gravityScale: number = 1;
    /** The collision layer it is on: one bit (layer 1, Default, is 1). */
    public layer: number = 1;
    /** The layers it collides with (bits); -1 = all. */
    public mask: number = -1;

    /** Its velocity, world units per second, while it has mass. A script may set it (a thrown crate). */
    public velocity2D: [number, number] = [0, 0];
    /** Whether it rested on something at the last 2D physics step. */
    public grounded: boolean = false;

    /** Whether it moves under gravity: a box with mass. Only a box falls: a collider of another shape stays put. */
    public get isDynamic(): boolean { return this.mass > 0 && this.shape === 'box'; }

    /** @internal Where it was at the last 2D physics step: its motion since carries what stands on it. */
    public lastX: number = NaN;
    public lastY: number = NaN;

    constructor(name: string, size: [number, number] = [2, 0.5], id: string = uuidv4()) {
        super(name, 'body2D', size, id);
    }

    /** Applies a preset by id (see BODY_2D_PRESETS) or a preset object. Returns false for an unknown id. */
    public applyPreset(idOrPreset: string | Body2DPreset): boolean {
        return applyPreset(this, BODY_2D_PRESETS, idOrPreset);
    }

    protected _serializePayload(): any {
        const { size, ...shape } = this._shapePayload();
        return { body2D: {
            size, kind: this.kind, ...shape,
            ...(this.enabled ? {} : { enabled: false }),
            ...(this.mass > 0 ? { mass: this.mass } : {}),
            ...(this.gravityScale !== 1 ? { gravityScale: this.gravityScale } : {}),
            ...(this.layer !== 1 ? { layer: this.layer } : {}),
            ...(this.mask !== -1 ? { mask: this.mask } : {}),
        } };
    }

    public static parse(parent: Node, json: any) {
        const d = json.body2D ?? {};
        const node = new Body2DNode(json.name, Shape2DNode._parseSize(d, [2, 0.5]), json.id);
        node.kind = d.kind === 'oneWay' ? 'oneWay' : 'solid';
        Shape2DNode._parseShape(node, d);
        node.enabled = d.enabled !== false;
        const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
        node.mass = Math.max(0, num(d.mass, 0));
        node.gravityScale = num(d.gravityScale, 1);
        node.layer = Math.trunc(num(d.layer, 1));
        node.mask = Math.trunc(num(d.mask, -1));
        Node.finishParse(node, parent, json);
    }
}
