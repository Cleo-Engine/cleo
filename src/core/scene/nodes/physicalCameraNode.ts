import { v4 as uuidv4 } from 'uuid';
import { Camera } from "../../camera";
import {
    acceptableCoc, depthOfFieldLimits, ev100, hyperfocalDistance, GATE_FITS, NOISE_REDUCTIONS, SENSOR_FORMATS,
    sensorFormatOf, type GateFit, type LensGeometry, type NoiseReduction,
} from "../../physicalCamera";
import { CameraNode } from "./cameraNode";
import { Node } from "./node";

const clamp = (v: number, lo: number, hi: number, fallback: number) =>
    Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : fallback;

/** The lens and body a Physical Camera starts with: a full-frame body, a 35 mm lens, a sunny day's exposure. */
export const PHYSICAL_CAMERA_DEFAULTS = {
    sensorWidth: 36, sensorHeight: 24, gateFit: 'fill' as GateFit,
    focalLength: 35, apertureWidest: 1.4, apertureNarrowest: 22, minimumFocusDistance: 0.3,
    bladeCount: 9, roundedBlades: true, squeeze: 1, shiftX: 0, shiftY: 0,
    focusDistance: 10,
    // f/8, 1/500 s, ISO 100 is EV100 14.97: the engine's default exposure, so a scene keeps its brightness.
    aperture: 8, shutterSpeed: 1 / 500, iso: 100, ndFilter: 0,
    whiteBalance: 6500, vignettingCorrection: false, noiseReduction: 'standard' as NoiseReduction,
} as const;

type Defaults = typeof PHYSICAL_CAMERA_DEFAULTS;
const D = PHYSICAL_CAMERA_DEFAULTS;

/** The fields serialized under `physicalCamera`, in the order they are applied (a range before what it clamps). */
const FIELDS: readonly (keyof Defaults)[] = [
    'sensorWidth', 'sensorHeight', 'gateFit', 'focalLength', 'apertureWidest', 'apertureNarrowest',
    'minimumFocusDistance', 'bladeCount', 'roundedBlades', 'squeeze', 'shiftX', 'shiftY', 'focusDistance',
    'aperture', 'shutterSpeed', 'iso', 'ndFilter', 'whiteBalance', 'vignettingCorrection', 'noiseReduction',
];

/**
 * A camera authored as a real one: a sensor and a lens in millimetres, an aperture, a shutter speed, an ISO, an ND
 * filter and a white balance. Every property is something a camera body or a lens has; the picture follows from
 * them.
 *
 * - FRAMING: the angle of view is the focal length's on the sensor, fitted to the screen's shape by `gateFit`
 *   (core/physicalCamera.ts `lensFrame`). The lens's `shiftX` / `shiftY` move the frustum off-axis, as a shift
 *   lens does, so verticals stay parallel while the view rises. Writing `camera.fov` (a camera rig, a sequence)
 *   zooms the lens.
 * - EXPOSURE is manual: EV100 = log2(N²/t) − log2(ISO/100) + the ND filter's stops, nothing metered. The scene's
 *   auto-exposure and exposure volumes do not apply while it is the camera drawn through; its light meter still
 *   reads the scene (`meteredEv100`, `exposureLevel`), so a script can set the exposure from it.
 * - DEPTH OF FIELD is the thin lens's, with this lens's focal length, aperture and focus, whatever the scene's
 *   Depth of Field switch; the bokeh takes the iris's shape (`bladeCount`, `roundedBlades`) and an anamorphic
 *   lens's `squeeze`.
 * - MOTION BLUR lasts as long as the shutter is open; the scene's Motion Blur switch still turns it on or off.
 * - The lens's natural vignetting (cos⁴), the sensor's noise at its ISO and the white balance replace the scene's
 *   vignette and film grain while it is drawn through.
 */
export class PhysicalCameraNode extends CameraNode {
    private _apertureWidest: number = D.apertureWidest;
    private _apertureNarrowest: number = D.apertureNarrowest;
    private _minimumFocusDistance: number = D.minimumFocusDistance;
    private _bladeCount: number = D.bladeCount;
    /** Whether the iris blades are curved, so the opening stays round as it closes. */
    public roundedBlades: boolean = D.roundedBlades;
    private _focusDistance: number = D.focusDistance;
    private _aperture: number = D.aperture;
    private _shutterSpeed: number = D.shutterSpeed;
    private _iso: number = D.iso;
    private _ndFilter: number = D.ndFilter;
    private _whiteBalance: number = D.whiteBalance;
    /** In-camera correction of the lens's vignetting (peripheral illumination correction): on, the corners are not darkened. */
    public vignettingCorrection: boolean = D.vignettingCorrection;
    private _noiseReduction: NoiseReduction = D.noiseReduction;
    private _meteredEv100: number = NaN;

    constructor(name: string, camera?: Camera, id: string = uuidv4()) {
        super(name, camera ?? new Camera({ type: 'perspective' }), id, 'physicalCamera');
        this.camera.type = 'perspective';
        const lens: LensGeometry = {
            focalLength: D.focalLength, sensorWidth: D.sensorWidth, sensorHeight: D.sensorHeight,
            squeeze: D.squeeze, gateFit: D.gateFit, shiftX: D.shiftX, shiftY: D.shiftY,
        };
        this.camera.lens = lens;
    }

    private _lens(): Readonly<LensGeometry> { return this.camera.lens!; }

    // ---- sensor --------------------------------------------------------------------------------------------
    /** The sensor's (or film gate's) width, millimetres. */
    public get sensorWidth(): number { return this._lens().sensorWidth; }
    public set sensorWidth(v: number) { this.camera.setLens({ sensorWidth: clamp(v, 1, 100, D.sensorWidth) }); }
    /** The sensor's height, millimetres. */
    public get sensorHeight(): number { return this._lens().sensorHeight; }
    public set sensorHeight(v: number) { this.camera.setLens({ sensorHeight: clamp(v, 1, 100, D.sensorHeight) }); }
    /** The sensor format the size is (SENSOR_FORMATS id), or 'custom'. Setting a format sets the size. */
    public get sensorFormat(): string { return sensorFormatOf(this.sensorWidth, this.sensorHeight)?.id ?? 'custom'; }
    public set sensorFormat(id: string) {
        const format = SENSOR_FORMATS.find(f => f.id === id);
        if (format) this.camera.setLens({ sensorWidth: format.width, sensorHeight: format.height });
    }
    /** How the sensor meets a screen of another shape: cropped to it (`fill`), all of it shown (`overscan`), or by one side. */
    public get gateFit(): GateFit { return this._lens().gateFit; }
    public set gateFit(v: GateFit) { if (GATE_FITS.includes(v)) this.camera.setLens({ gateFit: v }); }

    // ---- lens ----------------------------------------------------------------------------------------------
    /** Millimetres. */
    public get focalLength(): number { return this._lens().focalLength; }
    public set focalLength(v: number) { this.camera.setLens({ focalLength: clamp(v, 1, 2000, D.focalLength) }); }
    /** The lens's widest aperture (its maximum aperture, the smallest f-number), as written on the barrel. */
    public get apertureWidest(): number { return this._apertureWidest; }
    public set apertureWidest(v: number) {
        this._apertureWidest = clamp(v, 0.7, 32, D.apertureWidest);
        if (this._apertureNarrowest < this._apertureWidest) this._apertureNarrowest = this._apertureWidest;
        this._aperture = Math.max(this._aperture, this._apertureWidest);
    }
    /** The lens's narrowest aperture (the largest f-number it stops down to). */
    public get apertureNarrowest(): number { return this._apertureNarrowest; }
    public set apertureNarrowest(v: number) {
        this._apertureNarrowest = clamp(v, 0.7, 64, D.apertureNarrowest);
        if (this._apertureWidest > this._apertureNarrowest) this._apertureWidest = this._apertureNarrowest;
        this._aperture = Math.min(this._aperture, this._apertureNarrowest);
    }
    /** The nearest the lens focuses, metres. */
    public get minimumFocusDistance(): number { return this._minimumFocusDistance; }
    public set minimumFocusDistance(v: number) {
        this._minimumFocusDistance = clamp(v, 0.01, 100, D.minimumFocusDistance);
        this._focusDistance = Math.max(this._focusDistance, this._minimumFocusDistance);
    }
    /** Blades in the iris, 3..16: an out-of-focus highlight takes the shape of the opening they leave. */
    public get bladeCount(): number { return this._bladeCount; }
    public set bladeCount(v: number) { this._bladeCount = Math.round(clamp(v, 3, 16, D.bladeCount)); }
    /** An anamorphic lens's squeeze, 1..2 (1 is spherical): the picture is this much wider than the sensor. */
    public get squeeze(): number { return this._lens().squeeze; }
    public set squeeze(v: number) { this.camera.setLens({ squeeze: clamp(v, 1, 2, D.squeeze) }); }
    /** Lens shift across the sensor, millimetres: + moves the view right. */
    public get shiftX(): number { return this._lens().shiftX; }
    public set shiftX(v: number) { this.camera.setLens({ shiftX: clamp(v, -50, 50, D.shiftX) }); }
    /** Lens shift, millimetres: + raises the view (a rising front) with the camera kept level. */
    public get shiftY(): number { return this._lens().shiftY; }
    public set shiftY(v: number) { this.camera.setLens({ shiftY: clamp(v, -50, 50, D.shiftY) }); }

    // ---- focus ---------------------------------------------------------------------------------------------
    /** Where the lens is focused, metres. A Focus Target, when set, is focused on instead. */
    public get focusDistance(): number { return this._focusDistance; }
    public set focusDistance(v: number) { this._focusDistance = clamp(v, this._minimumFocusDistance, 100000, D.focusDistance); }

    // ---- exposure ------------------------------------------------------------------------------------------
    /** The f-number, within the lens's range: smaller lets more light in and focuses shallower. */
    public get aperture(): number { return this._aperture; }
    public set aperture(v: number) { this._aperture = clamp(v, this._apertureWidest, this._apertureNarrowest, D.aperture); }
    /** How long the shutter is open, seconds (1/500 is 0.002): longer is brighter and blurs motion more. */
    public get shutterSpeed(): number { return this._shutterSpeed; }
    public set shutterSpeed(v: number) { this._shutterSpeed = clamp(v, 1 / 16000, 60, D.shutterSpeed); }
    /** The sensor's sensitivity: double it for a stop brighter, and more noise. */
    public get iso(): number { return this._iso; }
    public set iso(v: number) { this._iso = clamp(v, 25, 409600, D.iso); }
    /** The neutral density filter on the lens, in stops of light it takes away (ND8 is 3). */
    public get ndFilter(): number { return this._ndFilter; }
    public set ndFilter(v: number) { this._ndFilter = clamp(v, 0, 20, D.ndFilter); }

    // ---- processing ----------------------------------------------------------------------------------------
    /** The white balance, kelvin, 2500..10000 as a camera body sets it: the colour temperature that comes out white (3200 tungsten, 5600 daylight). */
    public get whiteBalance(): number { return this._whiteBalance; }
    public set whiteBalance(v: number) { this._whiteBalance = clamp(v, 2500, 10000, D.whiteBalance); }
    /** The camera's high-ISO noise reduction. */
    public get noiseReduction(): NoiseReduction { return this._noiseReduction; }
    public set noiseReduction(v: NoiseReduction) { if (NOISE_REDUCTIONS.includes(v)) this._noiseReduction = v; }

    // ---- readouts (no setters: never keyed, never saved) ----------------------------------------------------
    /** The exposure the settings are set for, EV at ISO 100. */
    public get ev100(): number { return ev100(this._aperture, this._shutterSpeed, this._iso, this._ndFilter); }
    /** The horizontal and vertical angles of view, degrees, on the screen shape last drawn at. */
    public get fieldOfView(): [number, number] {
        const f = this.camera.lensFrame!;
        return [f.fovX, f.fovY];
    }
    /** The blur circle counted as sharp on this sensor, millimetres (its diagonal / 1500). */
    public get acceptableCoc(): number { return acceptableCoc(this.sensorWidth, this.sensorHeight); }
    /** Focused here (metres), everything from half of it to infinity is acceptably sharp. */
    public get hyperfocalDistance(): number { return hyperfocalDistance(this.focalLength, this._aperture, this.acceptableCoc); }
    /** The nearest and farthest acceptably sharp distances at the focus distance, metres (far may be Infinity). */
    public get depthOfField(): { near: number; far: number } {
        return depthOfFieldLimits(this.focalLength, this._aperture, this._focusDistance, this.acceptableCoc);
    }
    /**
     * What the light meter reads: the EV100 the scene meters at, as auto-exposure would expose for it. NaN until the
     * camera has been drawn through and measured.
     */
    public get meteredEv100(): number { return this._meteredEv100; }
    /** How far the exposure is from the meter's, stops: + is brighter than it suggests. NaN until metered. */
    public get exposureLevel(): number { return this._meteredEv100 - this.ev100; }
    /** The renderer's light meter, reporting a reading. */
    public reportMeterReading(ev: number): void { this._meteredEv100 = Number.isFinite(ev) ? ev : NaN; }

    // ---- save ----------------------------------------------------------------------------------------------
    protected _serializePayload(): any {
        const base = super._serializePayload();
        const out: Record<string, unknown> = {};
        for (const key of FIELDS) {
            const v = (this as any)[key];
            if (v !== D[key]) out[key] = v;
        }
        return { ...base, physicalCamera: out };
    }

    public static parse(parent: Node, json: any) {
        const c = json.camera ?? {};
        const node = new PhysicalCameraNode(json.name, new Camera({ type: 'perspective', fov: c.fov, near: c.near, far: c.far }), json.id);
        CameraNode._applyCameraJson(node, c);
        Node.finishParse(node, parent, json);
    }

    protected _afterParse(json: any): void {
        super._afterParse(json);
        const p = json.physicalCamera;
        if (!p || typeof p !== 'object') return;
        for (const key of FIELDS) {
            const v = p[key];
            if (v === undefined) continue;
            const kind = typeof D[key];
            if (kind === 'boolean') (this as any)[key] = v === true;
            else if (kind === 'number' ? typeof v === 'number' : typeof v === 'string') (this as any)[key] = v;
        }
    }
}
