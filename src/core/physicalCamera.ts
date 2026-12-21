// Physical camera math: a camera body and lens in their own units -- millimetres of sensor and focal length,
// f-numbers, seconds of shutter, ISO, stops of ND -- and what they imply for the picture: the field of view,
// the exposure, the depth of field, the shape of the bokeh, the motion blur and the sensor's noise.
//
// A leaf with no imports, in the shape of `graphics/dofMath.ts`: everything here is arithmetic over numbers, so
// it is the half of the physical camera that can be tested without a GPU. PhysicalCameraNode authors the
// values, core/camera.ts frames the projection with `lensFrame`, and the renderer reads the rest.
//
// Units, throughout: sensor sizes, focal lengths and shifts in MILLIMETRES (as written on a lens and a spec
// sheet), distances in the scene in METRES, the shutter in SECONDS, the aperture as an f-number.

/** How the sensor is fitted to a screen of another shape (a film gate fitted to the resolution gate). */
export type GateFit = 'fill' | 'overscan' | 'horizontal' | 'vertical';
export const GATE_FITS: readonly GateFit[] = ['fill', 'overscan', 'horizontal', 'vertical'];

/** In-camera noise reduction, as a camera's menu offers it. */
export type NoiseReduction = 'off' | 'low' | 'standard' | 'high';
export const NOISE_REDUCTIONS: readonly NoiseReduction[] = ['off', 'low', 'standard', 'high'];

/** A sensor (or film gate) format, in millimetres. */
export interface SensorFormat {
    readonly id: string;
    readonly label: string;
    readonly width: number;
    readonly height: number;
}

/** Common sensor and film-gate sizes, millimetres. */
export const SENSOR_FORMATS: readonly SensorFormat[] = [
    { id: 'fullFrame', label: 'Full frame', width: 36, height: 24 },
    { id: 'mediumFormat', label: 'Medium format (44 × 33)', width: 43.8, height: 32.9 },
    { id: 'apsC', label: 'APS-C', width: 23.6, height: 15.6 },
    { id: 'microFourThirds', label: 'Micro Four Thirds', width: 17.3, height: 13 },
    { id: 'oneInch', label: '1-inch', width: 13.2, height: 8.8 },
    { id: 'compact', label: '1/2.3-inch (compact, phone)', width: 6.17, height: 4.55 },
    { id: 'super35', label: 'Super 35 (4-perf)', width: 24.89, height: 18.66 },
    { id: 'super16', label: 'Super 16', width: 12.52, height: 7.41 },
    { id: 'film65', label: '65 mm (5-perf)', width: 52.48, height: 23.01 },
    { id: 'imax', label: 'IMAX 15/70', width: 70.41, height: 52.63 },
];

/** The format `width` x `height` is, to a hundredth of a millimetre, or null for a custom size. */
export function sensorFormatOf(width: number, height: number): SensorFormat | null {
    return SENSOR_FORMATS.find(f => Math.abs(f.width - width) < 0.005 && Math.abs(f.height - height) < 0.005) ?? null;
}

/** What frames a lens's picture: the lens on the sensor, and how the sensor meets the screen. */
export interface LensGeometry {
    /** Millimetres. */
    focalLength: number;
    /** The sensor (or film gate), millimetres. */
    sensorWidth: number;
    sensorHeight: number;
    /** Anamorphic squeeze, 1 for a spherical lens: the picture is this much wider than the sensor once desqueezed. */
    squeeze: number;
    gateFit: GateFit;
    /** Lens shift across the sensor, millimetres: +x right, +y up (a rising front). */
    shiftX: number;
    shiftY: number;
}

/** What a lens frames on a screen of one aspect. */
export interface LensFrame {
    /** The vertical and horizontal angles of view, degrees (of the centred frustum; a shift moves it, not this). */
    fovY: number;
    fovX: number;
    /** The part of the (desqueezed) sensor the screen shows, millimetres: what the screen's width and height are. */
    filmWidth: number;
    filmHeight: number;
    /** The shift as an offset of the frustum in NDC (projection m[8], m[9]): +1 is half the screen. */
    shiftNdcX: number;
    shiftNdcY: number;
}

const DEG = 180 / Math.PI;
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);

/**
 * The height of sensor, millimetres, that a screen of `aspect` (width / height) shows.
 *
 * - fill: the sensor is cropped to the screen's shape, the way a camera's video mode crops a 3:2 sensor to
 *   16:9. The picture never shows past the sensor, so this is the physical one.
 * - overscan: the whole sensor shows, and the screen sees past it on one axis.
 * - horizontal / vertical: the sensor's width (or height) is the screen's, whatever the screen's shape.
 */
export function filmHeightFor(sensorWidth: number, sensorHeight: number, squeeze: number,
                              gateFit: GateFit, aspect: number): number {
    const w = Math.max(1e-6, sensorWidth) * Math.max(1, finiteOr(squeeze, 1));
    const h = Math.max(1e-6, sensorHeight);
    const a = aspect > 0 && Number.isFinite(aspect) ? aspect : w / h;
    switch (gateFit) {
        case 'vertical': return h;
        case 'horizontal': return w / a;
        case 'overscan': return Math.max(h, w / a);
        case 'fill':
        default: return Math.min(h, w / a);
    }
}

/** The angles of view, film size and shift `lens` gives on a screen of `aspect` (width / height). */
export function lensFrame(lens: LensGeometry, aspect: number): LensFrame {
    const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
    const filmHeight = filmHeightFor(lens.sensorWidth, lens.sensorHeight, lens.squeeze, lens.gateFit, a);
    const filmWidth = filmHeight * a;
    const f = Math.max(1e-3, lens.focalLength);
    return {
        fovY: 2 * Math.atan(filmHeight / (2 * f)) * DEG,
        fovX: 2 * Math.atan(filmWidth / (2 * f)) * DEG,
        filmWidth, filmHeight,
        shiftNdcX: (2 * finiteOr(lens.shiftX, 0)) / filmWidth,
        shiftNdcY: (2 * finiteOr(lens.shiftY, 0)) / filmHeight,
    };
}

/**
 * The smallest CENTRED frustum holding one shifted by (`shiftX`, `shiftY`) NDC: its vertical angle (degrees) and
 * aspect. NDC -1..1 of the shifted one covers view directions (-1 + shift .. 1 + shift) * tan, so the centred one
 * needs (1 + |shift|) * tan on each axis. For what fits a symmetric frustum round the view (shadow cascades).
 */
export function enclosingFrustum(fovY: number, aspect: number, shiftX: number, shiftY: number): { fovY: number; aspect: number } {
    if (shiftX === 0 && shiftY === 0) return { fovY, aspect };
    const ty = Math.tan(fovY * 0.5 / DEG) * (1 + Math.abs(shiftY));
    return { fovY: 2 * Math.atan(ty) * DEG, aspect: aspect * (1 + Math.abs(shiftX)) / (1 + Math.abs(shiftY)) };
}

/** The focal length, millimetres, that gives a vertical angle of view of `fovY` degrees: a zoom. */
export function focalLengthForFov(fovY: number, lens: LensGeometry, aspect: number): number {
    const filmHeight = filmHeightFor(lens.sensorWidth, lens.sensorHeight, lens.squeeze, lens.gateFit, aspect);
    const half = Math.min(89.9, Math.max(0.05, fovY * 0.5)) / DEG;
    return filmHeight / (2 * Math.tan(half));
}

// ---- exposure ------------------------------------------------------------------------------------------------

/**
 * The exposure value the settings are set for, at ISO 100: `log2(N²/t) − log2(S/100)`, plus the ND filter's stops
 * (it takes light away, so the same settings suit a scene that much brighter). EV100 15 is a sunny day: f/16,
 * 1/125 s, ISO 100 comes to 14.97.
 */
export function ev100(aperture: number, shutter: number, iso: number, ndStops: number = 0): number {
    const n = Math.max(1e-3, aperture), t = Math.max(1e-9, shutter), s = Math.max(1e-3, iso);
    return Math.log2((n * n) / t) - Math.log2(s / 100) + finiteOr(ndStops, 0);
}

// ---- depth of field ------------------------------------------------------------------------------------------

/** The circle of confusion counted as sharp, millimetres: the sensor's diagonal / 1500, the usual print standard. */
export function acceptableCoc(sensorWidth: number, sensorHeight: number): number {
    return Math.hypot(sensorWidth, sensorHeight) / 1500;
}

/** The hyperfocal distance, metres: focused there, everything from half of it to infinity is acceptably sharp. */
export function hyperfocalDistance(focalLength: number, aperture: number, coc: number): number {
    const f = Math.max(1e-3, focalLength);
    return ((f * f) / (Math.max(1e-3, aperture) * Math.max(1e-6, coc)) + f) / 1000;
}

/** The nearest and farthest distances, metres, acceptably sharp when focused at `focus` metres (`far` may be Infinity). */
export function depthOfFieldLimits(focalLength: number, aperture: number, focus: number, coc: number): { near: number; far: number } {
    const f = Math.max(1e-3, focalLength);
    const h = hyperfocalDistance(f, aperture, coc) * 1000;
    const s = Math.max(f * 1.0001, focus * 1000);
    const near = (s * (h - f)) / (h + s - 2 * f);
    const far = s >= h ? Infinity : (s * (h - f)) / (h - s);
    return { near: near / 1000, far: far / 1000 };
}

/**
 * The constant the depth-of-field shaders scale the circle of confusion by (`u_cocScale`), in pixels: the blur
 * circle at infinity is `scale / (focus − f)` with distances in metres. A RADIUS: half the thin lens's diameter
 * `f² / (N (s − f))`, measured on the film the screen's height shows.
 */
export function cocScalePixels(focalLength: number, aperture: number, filmHeight: number, heightPx: number): number {
    const f = Math.max(1e-6, focalLength / 1000);
    return 0.5 * ((f * f) / Math.max(1e-3, aperture)) / Math.max(1e-9, filmHeight / 1000) * Math.max(0, heightPx);
}

/** The signed blur radius, pixels, at `depth` metres: negative nearer than focus. Unclamped. */
export function cocRadiusPixels(depth: number, focus: number, focalLength: number, aperture: number,
                                filmHeight: number, heightPx: number): number {
    if (!(depth > 1e-4)) return 0;
    const f = focalLength / 1000;
    const subject = Math.max(focus, f * 1.0001);
    return (cocScalePixels(focalLength, aperture, filmHeight, heightPx) / (subject - f)) * ((depth - subject) / depth);
}

/**
 * The largest blur radius, pixels, anything between `near` and `far` metres can have. The blur grows away from
 * the focal plane on both sides, so it is the larger of the two ends: below half a pixel, nothing on screen is out
 * of focus and the pass can be skipped.
 */
export function maxCocPixels(near: number, far: number, focus: number, focalLength: number, aperture: number,
                             filmHeight: number, heightPx: number): number {
    const at = (d: number) => Math.abs(cocRadiusPixels(d, focus, focalLength, aperture, filmHeight, heightPx));
    return Math.max(at(Math.max(1e-3, near)), at(Math.max(near, far)));
}

// ---- the aperture --------------------------------------------------------------------------------------------

/**
 * The shape of the iris, in units of its circumradius (the corners of the opening sit on the unit circle).
 *
 * Rounded blades are arcs of the WIDE-OPEN circle (radius `arcRadius` = N / N_widest of the opening), whose
 * centres sit `centerOffset` behind the iris centre, along each blade's normal: wide open the arcs ARE the circle,
 * and as the lens is stopped down they meet in ever sharper corners. Straight blades (`arcRadius` 0) make the
 * polygon at every aperture. `blades` 0 is a circle.
 */
export interface ApertureShape {
    blades: number;
    arcRadius: number;
    centerOffset: number;
}

/** The iris of a lens with `bladeCount` blades at f/`aperture`, its widest being f/`apertureWidest`. */
export function apertureShape(bladeCount: number, roundedBlades: boolean, aperture: number, apertureWidest: number): ApertureShape {
    const n = Math.round(bladeCount);
    if (!(n >= 3)) return { blades: 0, arcRadius: 1, centerOffset: 0 };
    if (!roundedBlades) return { blades: n, arcRadius: 0, centerOffset: 0 };
    const r = Math.max(1, aperture / Math.max(1e-3, apertureWidest));
    const half = Math.PI / n;
    const c = Math.sqrt(Math.max(0, r * r - Math.sin(half) ** 2)) - Math.cos(half);
    return { blades: n, arcRadius: r, centerOffset: Math.max(0, c) };
}

/**
 * The opening's radius in the direction `phi` radians from the nearest blade's normal (|phi| <= pi / blades),
 * in units of its circumradius: 1 at the corners, and at the middle of a side the apothem.
 */
export function apertureBoundary(phi: number, shape: ApertureShape): number {
    if (shape.blades < 3) return 1;
    const half = Math.PI / shape.blades;
    const p = Math.min(half, Math.abs(phi));
    if (!(shape.arcRadius > 0)) return Math.cos(half) / Math.cos(p);
    const c = shape.centerOffset, rr = shape.arcRadius;
    return -c * Math.cos(p) + Math.sqrt(Math.max(0, rr * rr - c * c * Math.sin(p) ** 2));
}

// ---- the shutter ---------------------------------------------------------------------------------------------

/**
 * How much of one frame's motion the shutter is open for: `shutter` seconds over a frame of `frameSeconds`. 0.5 is
 * the cinema's 180 degrees at the frame rate the picture is drawn at; past 1 the shutter stays open longer than
 * a frame, as a long exposure does.
 */
export function shutterFraction(shutter: number, frameSeconds: number): number {
    return Math.max(0, shutter) / Math.max(1e-4, frameSeconds);
}

// ---- the sensor's noise --------------------------------------------------------------------------------------

/**
 * Electrons a photosite holds per square micrometre at base ISO: what a modern CMOS sensor's full well comes to,
 * roughly, and what makes a larger sensor (bigger pixels for the same picture) cleaner at the same ISO.
 */
export const FULL_WELL_DENSITY = 1700;

/** What each noise-reduction setting leaves of the noise, and of its colour. */
export const NOISE_REDUCTION_SCALE: Readonly<Record<NoiseReduction, { amount: number; chroma: number }>> = {
    off: { amount: 1, chroma: 1 },
    low: { amount: 0.7, chroma: 0.6 },
    standard: { amount: 0.5, chroma: 0.35 },
    high: { amount: 0.3, chroma: 0.15 },
};

/**
 * The sensor's shot noise at saturation, as a fraction of full scale, for one pixel of the picture: a pixel at
 * exposed level `l` (1 = the sensor's white) carries `sigma * sqrt(l)`. Photons arrive at random, so a pixel that
 * caught N of them is off by sqrt(N); a higher ISO amplifies fewer photons to the same white, and a smaller sensor
 * (smaller pixels for the same picture) catches fewer at every ISO. `renderPixels`: the picture's pixel count.
 */
export function sensorNoiseSigma(iso: number, filmWidth: number, filmHeight: number, renderPixels: number,
                                 noiseReduction: NoiseReduction = 'off'): number {
    const pixelArea = (Math.max(1e-6, filmWidth) * Math.max(1e-6, filmHeight) * 1e6) / Math.max(1, renderPixels); // um^2
    const fullWell = FULL_WELL_DENSITY * pixelArea;
    const nr = NOISE_REDUCTION_SCALE[noiseReduction] ?? NOISE_REDUCTION_SCALE.off;
    return Math.sqrt(Math.max(0, iso) / 100 / Math.max(1e-6, fullWell)) * nr.amount;
}
