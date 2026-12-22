import { v4 as uuidv4 } from 'uuid';
import { Camera } from "../../camera";
import {
    FISHEYE_FRAMES, FISHEYE_MAPPINGS, WIDE_ANGLE_MIN, WIDE_LENS_DEFAULTS, WIDE_PROJECTIONS,
    type FisheyeFrame, type FisheyeMapping, type WideLens, type WideProjectionKind,
} from "../../wideProjection";
import { CameraNode } from "./cameraNode";
import { Node } from "./node";

/** The Face Size choices, pixels. */
export const WIDE_FACE_SIZES: readonly number[] = [256, 512, 1024, 2048];

const clampAngle = (v: number, fallback: number, max: number, min = WIDE_ANGLE_MIN) =>
    Number.isFinite(+v) ? Math.min(max, Math.max(min, +v)) : fallback;

/**
 * A camera that sees more than a flat picture can hold: a fisheye, a panorama, or everything round it. For 3D scenes.
 *
 * It draws the scene once for each of the up to six directions its picture needs, {@link faceSize} pixels on a side, and
 * joins them, so it costs that many views. Effects that need one flat view or the frame before are off for it: temporal
 * antialiasing, motion blur, depth of field, god rays, lens flares, and screen-space reflections and occlusion.
 *
 *   this.projection = 'fisheye'
 *   this.angle = 220
 */
export class WideCameraNode extends CameraNode {
    private readonly _wide: WideLens = { ...WIDE_LENS_DEFAULTS, background: [0, 0, 0] };

    constructor(name: string, camera: Camera = new Camera({ type: 'perspective', fov: 90 }), id: string = uuidv4()) {
        super(name, camera, id, 'wideCamera');
        camera.wide = this._wide;
    }

    private _set<K extends keyof WideLens>(key: K, value: WideLens[K]): void {
        const prev = this._wide[key];
        this._wide[key] = value;
        this._notifyChange('component', key, prev, value);
    }

    /** What the picture is: a `fisheye`, `panoramic` (a cylinder), or `spherical` (every direction, on a 2:1 picture). */
    public get projection(): WideProjectionKind { return this._wide.projection; }
    public set projection(v: WideProjectionKind) { this._set('projection', WIDE_PROJECTIONS.includes(v) ? v : 'fisheye'); }

    /** How a fisheye spreads angles from its centre to its rim. */
    public get mapping(): FisheyeMapping { return this._wide.mapping; }
    public set mapping(v: FisheyeMapping) { this._set('mapping', FISHEYE_MAPPINGS.includes(v) ? v : 'equidistant'); }

    /** Whether a fisheye shows its whole `circle`, or fills the picture (`full`), cropping the circle's sides. */
    public get frame(): FisheyeFrame { return this._wide.frame; }
    public set frame(v: FisheyeFrame) { this._set('frame', FISHEYE_FRAMES.includes(v) ? v : 'circle'); }

    /** Degrees seen across a fisheye's circle or a panorama's width, up to 360. */
    public get angle(): number { return this._wide.angle; }
    public set angle(v: number) { this._set('angle', clampAngle(v, WIDE_LENS_DEFAULTS.angle, 360)); }

    /** Degrees a panorama sees from bottom to top, up to 170; 0 keeps the proportions of what is at its centre. */
    public get verticalAngle(): number { return this._wide.verticalAngle; }
    public set verticalAngle(v: number) { this._set('verticalAngle', clampAngle(v, 0, 170, 0)); }

    /** Pixels on a side of each view drawn round the camera: what its sharpness and its cost come from. 64 to 4096. */
    public get faceSize(): number { return this._wide.faceSize; }
    public set faceSize(v: number) { this._set('faceSize', Math.round(clampAngle(v, WIDE_LENS_DEFAULTS.faceSize, 4096, 64))); }

    /** The colour outside a fisheye's circle, linear RGB. */
    public get background(): [number, number, number] { return this._wide.background; }
    public set background(v: ArrayLike<number>) {
        const at = (i: number) => (Number.isFinite(+v?.[i]) ? Math.max(0, +v[i]) : 0);
        this._set('background', [at(0), at(1), at(2)]);
    }

    protected _serializePayload(): any {
        const w = this._wide, d = WIDE_LENS_DEFAULTS;
        const out: Record<string, unknown> = {};
        for (const key of ['projection', 'mapping', 'frame', 'angle', 'verticalAngle', 'faceSize'] as const)
            if (w[key] !== d[key]) out[key] = w[key];
        if (w.background.some(v => v !== 0)) out.background = [...w.background];
        return { ...super._serializePayload(), wideCamera: out };
    }

    public static parse(parent: Node, json: any) {
        const c = json.camera ?? {};
        const node = new WideCameraNode(json.name, new Camera({ type: 'perspective', fov: 90, near: c.near, far: c.far }), json.id);
        CameraNode._applyCameraJson(node, c);
        Node.finishParse(node, parent, json);
    }

    protected _afterParse(json: any): void {
        super._afterParse(json);
        const p = json.wideCamera;
        if (!p || typeof p !== 'object') return;
        for (const key of ['projection', 'mapping', 'frame', 'angle', 'verticalAngle', 'faceSize', 'background'] as const)
            if (p[key] !== undefined) (this as any)[key] = p[key];
    }
}
