import { vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import type { Scene } from "../scene";
import { FaceController, type FaceHost } from "../../../animation/faceController";

export interface FaceNodeOptions {
    /** The face asset (faceDef.ts id); null or absent: Automatic (the face its models link, else Standard). */
    asset?: string | null;
    /** Blinking for this character: on, off, or (null) the face's. */
    blink?: boolean | null;
    /** Eye darts for this character: on, off, or (null) the face's. */
    eyeMovement?: boolean | null;
    /** Controls this placement holds (0..1), by name. */
    held?: Record<string, number>;
}

/**
 * A face's controls as a Map by name, for property paths (`controls.happy` on a Sequencer track) and scripts: `get`
 * is the value mixed this frame, `has` is true for every control the face binds, and `set` writes THIS FRAME's
 * value over everything (use `face.set` or `face.hold` for one that stays).
 */
export class FaceControlValues extends Map<string, number> {
    constructor(private readonly _face: FaceController) { super(); }
    override get(name: string): number | undefined { return this._face.has(name) ? this._face.valueOf(name) : undefined; }
    override has(name: string): boolean { return this._face.has(name); }
    override set(name: string, weight: number): this {
        if (typeof weight === 'number') this._face.writeFrame(name, weight);
        return this;
    }
    override get size(): number { return this._face.controls.length; }
    override keys(): MapIterator<string> { return this._face.controls[Symbol.iterator]() as MapIterator<string>; }
    override *entries(): MapIterator<[string, number]> { for (const n of this._face.controls) yield [n, this._face.valueOf(n)]; }
    override [Symbol.iterator](): MapIterator<[string, number]> { return this.entries(); }
    override forEach(cb: (value: number, key: string, map: Map<string, number>) => void): void {
        for (const [k, v] of this.entries()) cb(v, k, this);
    }
}

/**
 * A character's FACE: placed under the character, it drives every model under its parent (the head, and beside
 * it the beard, lashes, teeth, a mask), except those under a nearer Face node. Its face asset binds the face
 * controls (`happy`, `jawOpen`, `viseme_aa`, a face's own) to those models' morphs and bones by name; Automatic
 * takes the face its models link (a placed head brings its own), else makes the Standard face from their morph
 * names. Clips' control curves, scripts (`node.face`), the Sequencer (`controls.<name>`) and lip sync move it;
 * it blinks, darts its eyes and turns its head and eyes toward what it looks at. See animation/faceController.ts.
 *
 * Only the first Face node under a parent drives it. A template variant can point a Face node at another asset,
 * and a placed copy can hold controls of its own.
 */
export class FaceNode extends Node {
    private _asset: string | null;
    private _blink: boolean | null;
    private _eyeMovement: boolean | null;
    /** What runs the face; scripts reach it as `node.face`. */
    public readonly controller: FaceController;
    private _controlValues: FaceControlValues | null = null;

    constructor(name: string = 'Face', options: FaceNodeOptions = {}, id: string = uuidv4()) {
        super(name, 'face', id);
        this._asset = typeof options.asset === 'string' && options.asset ? options.asset : null;
        this._blink = typeof options.blink === 'boolean' ? options.blink : null;
        this._eyeMovement = typeof options.eyeMovement === 'boolean' ? options.eyeMovement : null;
        this.controller = new FaceController(this as unknown as FaceHost);
        if (options.held && typeof options.held === 'object')
            for (const [control, weight] of Object.entries(options.held)) if (typeof weight === 'number') this.controller.hold(control, weight);
    }

    /** The face asset it uses; null: Automatic. */
    public get asset(): string | null { return this._asset; }
    public set asset(id: string | null) { this._asset = typeof id === 'string' && id ? id : null; }

    /** Blinking for this character: on, off, or (null) the face's. */
    public get blink(): boolean | null { return this._blink; }
    public set blink(v: boolean | null) { this._blink = typeof v === 'boolean' ? v : null; }

    /** Eye darts for this character: on, off, or (null) the face's. */
    public get eyeMovement(): boolean | null { return this._eyeMovement; }
    public set eyeMovement(v: boolean | null) { this._eyeMovement = typeof v === 'boolean' ? v : null; }

    /** The face's controls as a Map (`controls.happy`): get this frame's value, set this frame's. */
    public get controls(): FaceControlValues {
        return this._controlValues ??= new FaceControlValues(this.controller);
    }

    public update(delta: number, time: number): void {
        super.update(delta, time);
        this.controller.update(delta, this.scene?.animationsEnabled !== false);
    }

    // Leaving the scene takes the face off the models it drove.
    public override get scene(): Scene | null { return super.scene; }
    public override set scene(scene: Scene | null) {
        if (!scene && super.scene) this.controller.dispose();
        super.scene = scene;
    }

    protected _serializePayload(): any {
        const held = Object.fromEntries(this.controller.held);
        return {
            face: {
                ...(this._asset ? { asset: this._asset } : {}),
                ...(this._blink !== null ? { blink: this._blink } : {}),
                ...(this._eyeMovement !== null ? { eyeMovement: this._eyeMovement } : {}),
                ...(Object.keys(held).length ? { held } : {}),
            },
        };
    }

    public static parse(parent: Node, json: any) {
        const node = new FaceNode(json.name, json.face ?? {}, json.id);
        Node.finishParse(node, parent, json);
    }

    /** Selection bounds: a small box around its origin. */
    public getBoundingBox(): { min: vec3, max: vec3 } {
        const p = this.worldPosition;
        return { min: vec3.fromValues(p[0] - 0.1, p[1] - 0.1, p[2] - 0.1), max: vec3.fromValues(p[0] + 0.1, p[1] + 0.1, p[2] + 0.1) };
    }
}
