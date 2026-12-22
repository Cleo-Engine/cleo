import { CustomMaterial, Material } from "../../../graphics/material";
import { isDefaultChain, readPostChain } from "../../../graphics/renderGraph/chain";
import type { PostChainEntry } from "../../../graphics/renderGraph/chain";
import { Camera } from "../../camera";
import { unwrapScriptNode } from "./nodeScripting";
import { vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import type { NodeType } from "./nodeType";

/** See {@link CameraNode.seeThrough}. */
export interface CameraSeeThrough {
    active: boolean;
    /** The collision layers seen through: the meshes of Colliders on them are cut (a rig's See through). */
    layers: number;
    /** World-space end of the hole: the rig's pivot, i.e. the player. */
    pivot: vec3;
    /** Hole radius, metres. */
    radius: number;
    /** 0..1, how much of a blocking surface is dithered away at the centre of the hole. */
    strength: number;
}

/**
 * When a camera with an {@link CameraNode.output} draws its picture: `seen` while something on screen shows it, `always`
 * every frame, `interval` every {@link CameraNode.outputInterval} frames, `manual` only when a script calls
 * {@link CameraNode.capture}.
 */
export type CameraOutputUpdate = 'seen' | 'always' | 'interval' | 'manual';
export const CAMERA_OUTPUT_UPDATES: readonly CameraOutputUpdate[] = ['seen', 'always', 'interval', 'manual'];

/**
 * A `Camera` in the scene graph, plus its ordered screen-space post passes.
 */

export class CameraNode extends Node {
    private readonly _camera: Camera;
    private _active: boolean;
    // Fullscreen post passes, run by the renderer in array order. Studio links them to material
    // assets via the '__screenMaterialIds' node variable.
    private _screenMaterials: CustomMaterial[] = [];
    /**
     * This camera's post-process order, or null for "whatever the renderer runs by default".
     *
     * Null is the ordinary case and the reason nothing had to be migrated: every scene saved before
     * per-camera chains existed has no `postChain` key, reads back as null, and resolves to the order
     * the renderer has always run. See `resolvePostChain`, which also owns the repair when this list
     * and `_screenMaterials` have drifted apart.
     *
     * Held as AUTHORED, not as resolved. Resolving at parse time would bake in the material count the
     * scene happened to be saved with, so adding a material later would stop appending it.
     */
    private _postChain: PostChainEntry[] | null = null;
    /**
     * The node this camera focuses on, for depth of field — an id, with the node handle beside it as a
     * resolution cache. Exactly the shape `CameraRigNode` uses for its follow and look-at pins, and for
     * the same reason: the id is what survives a save, and the handle is what makes the per-frame
     * lookup free.
     *
     * Null is the ordinary case: depth of field then focuses at the authored `dofFocusDistance`.
     */
    private _focusTargetId: string | null = null;
    private _focusTargetNode: Node | null = null;

    /**
     * The see-through hole the renderer cuts while this camera is active (chunks/cameraHole.wgsl): the
     * surfaces of the meshes a Collider on one of `layers` holds (and of foliage whose collision is on one),
     * inside `radius` of the line from this camera to `pivot`, are dithered away by up to `strength`. Written
     * every frame by a CameraRig that sees through something; runtime state, never serialized.
     */
    public readonly seeThrough: CameraSeeThrough = { active: false, layers: 0, pivot: vec3.create(), radius: 1, strength: 0.85 };

    private _output: string | null = null;
    private _outputUpdate: CameraOutputUpdate = 'seen';
    private _outputInterval = 2;
    private _captureRequested = false;

    constructor(name: string, camera: Camera, id: string = uuidv4(), nodeType: NodeType = 'camera') {
        super(name, nodeType, id);
        this._camera = camera;
        this._active = true;
    }

    public update(delta: number, time: number): void {
        super.update(delta, time);
        this.aim();
    }

    /** Point the lens from where the node stands. Every update does; the renderer does for a camera nothing updates. */
    public aim(): void {
        this._camera.position = this.worldPosition;
        this._camera.eye = vec3.add(vec3.create(), this.worldPosition, this.worldForward);
    }

    /**
     * The Render Texture this camera draws into, by its asset id; null draws to the screen. A camera with one is never
     * picked as the camera the screen shows, though a script or a camera cut may still look through it.
     *
     *   this.output = this.screen.on ? this.feed : null
     */
    public get output(): string | null { return this._output; }
    public set output(id: string | null) {
        const prev = this._output;
        this._output = typeof id === 'string' && id && id !== 'Null' ? id : null;
        this._notifyChange('component', 'output', prev, this._output);
    }

    /** When it draws into its {@link output}. */
    public get outputUpdate(): CameraOutputUpdate { return this._outputUpdate; }
    public set outputUpdate(v: CameraOutputUpdate) {
        const prev = this._outputUpdate;
        this._outputUpdate = CAMERA_OUTPUT_UPDATES.includes(v) ? v : 'seen';
        this._notifyChange('component', 'outputUpdate', prev, this._outputUpdate);
    }

    /** Frames from one picture to the next when {@link outputUpdate} is `interval`. */
    public get outputInterval(): number { return this._outputInterval; }
    public set outputInterval(v: number) {
        const prev = this._outputInterval;
        this._outputInterval = Math.max(1, Math.round(Number.isFinite(+v) ? +v : 2));
        this._notifyChange('component', 'outputInterval', prev, this._outputInterval);
    }

    /** Draw one picture into {@link output} this frame, whenever it updates: all a `manual` camera ever draws. */
    public capture(): void { this._captureRequested = true; }

    /** @internal Whether {@link capture} was called since its last picture. */
    public get captureRequested(): boolean { return this._captureRequested; }
    /** @internal The renderer has drawn it. */
    public captured(): void { this._captureRequested = false; }

    public static parse(parent: Node, json: any) {
        const node = new CameraNode(json.name, new Camera({
            type: json.camera.type,
            fov: json.camera.fov,
            near: json.camera.near,
            far: json.camera.far,
            left: json.camera.left,
            right: json.camera.right,
            bottom: json.camera.bottom,
            top: json.camera.top
        }), json.id);
        CameraNode._applyCameraJson(node, json.camera);
        Node.finishParse(node, parent, json);
    }

    /** The `camera` payload's optional fields, onto a camera just built from its projection. */
    protected static _applyCameraJson(node: CameraNode, c: any): void {
        if (!c || typeof c !== 'object') return;
        if (typeof c.viewmodelFov === 'number') node._camera.viewmodelFov = c.viewmodelFov;
        // Absent in saves from before render layers: every layer, all the baked and sky light.
        if (typeof c.renderMask === 'number' && Number.isFinite(c.renderMask)) node._camera.renderMask = c.renderMask | 0;
        if (typeof c.lightMask === 'number' && Number.isFinite(c.lightMask)) node._camera.lightMask = c.lightMask | 0;
        if (typeof c.bakedLighting === 'number') node.bakedLighting = c.bakedLighting;
        if (typeof c.skyLighting === 'number') node.skyLighting = c.skyLighting;
    }

    protected _afterParse(json: any): void {
        this.active = json.active;
        this.screenMaterials = (Array.isArray(json.screenMaterials) ? json.screenMaterials : [])
            .map((m: any) => Material.parse(m))
            .filter((m: Material): m is CustomMaterial => m instanceof CustomMaterial && m.renderMode === 'screen');
        const output = json.output;
        if (output && typeof output === 'object') {
            if (typeof output.textureId === 'string') this.output = output.textureId;
            if (output.update !== undefined) this.outputUpdate = output.update;
            if (output.interval !== undefined) this.outputInterval = output.interval;
        }
        // Shape only. What an entry MEANS — an effect this build knows, a material that still exists —
        // is `resolvePostChain`'s question, and it is asked every frame rather than once on load.
        // Stored raw and resolved lazily: parse is depth-first over the JSON tree, so the focus
        // target very often does not exist yet at this point.
        this._focusTargetId = typeof json.focusTargetId === 'string' ? json.focusTargetId : null;
        this._postChain = readPostChain(json.postChain);
    }

    protected _serializePayload(): any {
        return {
                    camera: {
                        type: this._camera.type,
                        fov: this._camera.fov,
                        near: this._camera.near,
                        far: this._camera.far,
                        left: this._camera.left,
                        right: this._camera.right,
                        bottom: this._camera.bottom,
                        top: this._camera.top,
                        ...(this._camera.viewmodelFov > 0 ? { viewmodelFov: this._camera.viewmodelFov } : {}),
                        // Each omitted at its default, so a camera nobody set serializes what it did before.
                        ...(this._camera.renderMask !== -1 ? { renderMask: this._camera.renderMask } : {}),
                        ...(this._camera.lightMask !== -1 ? { lightMask: this._camera.lightMask } : {}),
                        ...(this._camera.bakedLighting !== 1 ? { bakedLighting: this._camera.bakedLighting } : {}),
                        ...(this._camera.skyLighting !== 1 ? { skyLighting: this._camera.skyLighting } : {}),
                    },
                    active: this._active,
                    screenMaterials: this._screenMaterials.map(m => m.serialize()),
                    // Omitted when it says nothing the default does not: a camera nobody has reordered
                    // must serialize exactly what it did before this field existed, or every scene in
                    // the project shows up dirty the first time it is opened.
                    ...(this._postChain && !isDefaultChain(this._postChain, this._screenMaterials.length)
                        ? { postChain: this._postChain } : {}),
                    // Omitted when unset, for the same reason `postChain` is: a camera nobody has
                    // pointed at anything must serialize what it did before this field existed.
                    ...(this._focusTargetId ? { focusTargetId: this._focusTargetId } : {}),
                    ...(this._output || this._outputUpdate !== 'seen' || this._outputInterval !== 2 ? { output: {
                        ...(this._output ? { textureId: this._output } : {}),
                        ...(this._outputUpdate !== 'seen' ? { update: this._outputUpdate } : {}),
                        ...(this._outputInterval !== 2 ? { interval: this._outputInterval } : {}),
                    } } : {}),
        };
    }

    public get camera(): Camera { return this._camera; }
  /** The lens viewmodel nodes are drawn at, degrees (0: this camera's own). See {@link Node.viewmodel}. */
  public get viewmodelFov(): number { return this._camera.viewmodelFov; }
  public set viewmodelFov(v: number) { this._camera.viewmodelFov = Math.max(0, +v || 0); }
  /** The share of its true distance a viewmodel is drawn at, 0.05..1. Runtime state: a script sets it each frame. */
  public get viewmodelDepth(): number { return this._camera.viewmodelDepth; }
  public set viewmodelDepth(v: number) { this._camera.viewmodelDepth = Math.min(1, Math.max(0.05, +v || 1)); }
  /**
   * The render layers this camera draws (Renders), as a bit mask; -1 is every layer. See {@link Camera.renderMask}.
   *
   *   this.renderMask = renderLayerMask('Default', 'IR')   // night vision: the world and the IR beams
   */
  public get renderMask(): number { return this._camera.renderMask; }
  public set renderMask(v: number) { this._camera.renderMask = Number.isFinite(v) ? v | 0 : -1; }
  /** The render layers whose lights light this camera (Lit by), as a bit mask; -1 is every layer. See {@link Camera.lightMask}. */
  public get lightMask(): number { return this._camera.lightMask; }
  public set lightMask(v: number) { this._camera.lightMask = Number.isFinite(v) ? v | 0 : -1; }
  /** 0..1, how much of the baked lighting this view sees (probes, GI Volumes, lightmaps). See {@link Camera.bakedLighting}. */
  public get bakedLighting(): number { return this._camera.bakedLighting; }
  public set bakedLighting(v: number) { this._camera.bakedLighting = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 1)); }
  /** 0..1, how much of the sky's light this view sees (the sky light and the ambient fill). See {@link Camera.skyLighting}. */
  public get skyLighting(): number { return this._camera.skyLighting; }
  public set skyLighting(v: number) { this._camera.skyLighting = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 1)); }
    public get active(): boolean { return this._active; }
    public set active(value: boolean) { this._active = value; }
    public get screenMaterials(): CustomMaterial[] { return this._screenMaterials; }
    public set screenMaterials(mats: CustomMaterial[]) { this._screenMaterials = mats; }
    /**
     * One of this camera's own passes by the name of its material, or null. Its values are this camera's alone:
     *
     *   this.screenMaterial('Shockwave')?.properties.set('progress', t)
     */
    public screenMaterial(name: string): CustomMaterial | null {
        return this._screenMaterials.find(m => m.name === name) ?? null;
    }

    /**
     * The node depth of field focuses on, resolved through the scene. Null when unset, and also when
     * the target has been removed — the renderer holds the last focus distance rather than racking to
     * the camera, which is far less alarming to watch.
     */
    public get focusTarget(): Node | null {
        if (!this._focusTargetId) return null;
        // `scene` is nulled on detach, which is how a despawned target is caught without a map lookup
        // on the common path.
        const cache = this._focusTargetNode;
        if (cache && cache.id === this._focusTargetId && cache.scene && !cache.markForRemoval) return cache;
        this._focusTargetNode = this.getNodeById(this._focusTargetId) ?? null;
        return this._focusTargetNode;
    }
    public set focusTarget(node: Node | null) {
        // The script proxy's `set` trap forwards values untouched, so an assignment from a script would
        // otherwise store a Proxy that never compares equal to the real node.
        const raw = node ? unwrapScriptNode(node) : null;
        this._focusTargetNode = raw;
        this._focusTargetId = raw ? raw.id : null;
    }
    public get focusTargetId(): string | null { return this._focusTargetId; }
    public set focusTargetId(id: string | null) {
        this._focusTargetId = id || null;
        this._focusTargetNode = null;
    }

    /** The authored post-process order, or null to follow the renderer's default. */
    public get postChain(): readonly PostChainEntry[] | null { return this._postChain; }
    public set postChain(chain: readonly PostChainEntry[] | null) {
        this._postChain = readPostChain(chain);
    }

    /** Selection bounds: a small box around the camera's origin. */
    public getBoundingBox(): { min: vec3, max: vec3 } {
        const position = this.worldPosition;
        const scale = this.worldScale;
        
        const radius = Math.max(scale[0], scale[1], scale[2]) * 0.5;
        
        const min = vec3.fromValues(
            position[0] - radius,
            position[1] - radius,
            position[2] - radius
        );
        const max = vec3.fromValues(
            position[0] + radius,
            position[1] + radius,
            position[2] + radius
        );
        
        return { min, max };
    }
}
