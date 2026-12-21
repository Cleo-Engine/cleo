import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { Shape2DNode } from "./shape2DNode";

/**
 * A shape in a 2D scene that blocks light: a light that Casts Shadows does not reach a lit tile or a lit sprite
 * past it (render/occluders2D.ts, shaders/wgsl/chunks/shadow2D.wgsl). Its outline is a Collider 2D's (Shape2DNode):
 * a box square to the world, or a circle, capsule or convex polygon that turns and scales with the node. It draws
 * nothing in the application; Studio outlines it (the eye menu's Light occluders).
 *
 * `insideLit` (on by default): the shadow starts at its far side, so what it covers takes the light, as a wall's
 * face does; off, its own area is in its shadow too. An occluder that holds the light inside it does not block that
 * light: a torch hung in a wall still lights. Hidden or not `enabled`, it blocks nothing.
 */
export class LightOccluder2DNode extends Shape2DNode {
    /** The shadow starts at its far side and its own area is lit (see the class comment). */
    public insideLit: boolean = true;
    /** Off: it blocks no light (a door that has opened). */
    public enabled: boolean = true;

    constructor(name: string, size: [number, number] = [2, 1], id: string = uuidv4()) {
        super(name, 'lightOccluder2D', size, id);
    }

    protected _serializePayload(): any {
        return { lightOccluder2D: {
            ...this._shapePayload(),
            ...(this.insideLit ? {} : { insideLit: false }),
            ...(this.enabled ? {} : { enabled: false }),
        } };
    }

    public static parse(parent: Node, json: any) {
        const d = json.lightOccluder2D ?? {};
        const node = new LightOccluder2DNode(json.name, Shape2DNode._parseSize(d, [2, 1]), json.id);
        Shape2DNode._parseShape(node, d);
        node.insideLit = d.insideLit !== false;
        node.enabled = d.enabled !== false;
        Node.finishParse(node, parent, json);
    }
}
