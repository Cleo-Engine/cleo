import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";

/** Which way a Listener faces: as its node is turned, or as the camera the scene is seen through is. */
export type ListenerFacing = 'node' | 'camera';

export interface ListenerOptions {
    active?: boolean;
    facing?: ListenerFacing;
}

/**
 * Ears in the scene: while one is active, spatial sounds, reverb zones and occlusion are heard from where it stands
 * rather than from the camera. In a third-person application it belongs on the character, `facing` the camera: a sound
 * is as loud as it is far from the character, and comes from the side of the screen it is on.
 *
 * One is heard from at a time (Scene.audioListener): the one a script chose (`Audio.listener = node`, or
 * {@link makeCurrent}), else the first active one in the tree, else the camera.
 */
export class ListenerNode extends Node {
    private _active: boolean;
    private _facing: ListenerFacing;

    constructor(name: string, options: ListenerOptions = {}, id: string = uuidv4()) {
        super(name, 'listener', id);
        this._active = options.active !== false;
        this._facing = options.facing === 'camera' ? 'camera' : 'node';
    }

    /** Off: it is never heard from, chosen or not. */
    public get active(): boolean { return this._active; }
    public set active(value: boolean) {
        const prev = this._active;
        this._active = value === true;
        this._notifyChange('component', 'active', prev, this._active);
    }

    /** What turns the ears: `node`, the node's own rotation, or `camera`, the active camera's. */
    public get facing(): ListenerFacing { return this._facing; }
    public set facing(value: ListenerFacing) {
        const prev = this._facing;
        this._facing = value === 'camera' ? 'camera' : 'node';
        this._notifyChange('component', 'facing', prev, this._facing);
    }

    /** Whether the scene is heard from here now. */
    public get isCurrent(): boolean { return !!this.scene && this.scene.audioListener === this; }

    /** Hear the scene from here, whichever Listener comes first in the tree. The same as `Audio.listener = this`. */
    public makeCurrent(): void { this.scene?.hearFrom(this); }

    protected _serializePayload(): any {
        return { listener: {
            ...(this._active ? {} : { active: false }),
            ...(this._facing === 'camera' ? { facing: 'camera' } : {}),
        } };
    }

    public static parse(parent: Node, json: any) {
        const node = new ListenerNode(json.name, json.listener ?? {}, json.id);
        Node.finishParse(node, parent, json);
    }
}
