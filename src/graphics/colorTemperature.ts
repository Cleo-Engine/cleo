/**
 * The colour of a black body at `kelvin`, as an RGB tint whose brightest channel is 1 — brightness belongs
 * in a light's intensity, not its colour. Tanner Helland's fit to the Planckian locus, good from about
 * 1000 K to 40 000 K, returned in the same 0..1 display-referred space the colour pickers write.
 */
export function kelvinToRgb(kelvin: number): [number, number, number] {
    const t = Math.min(40000, Math.max(1000, kelvin)) / 100;
    const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
    const g = t <= 66
        ? 99.4708025861 * Math.log(t) - 161.1195681661
        : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
    const c = [r, g, b].map(v => Math.min(255, Math.max(0, v)));
    const max = Math.max(c[0], c[1], c[2]) || 1;
    return [c[0] / max, c[1] / max, c[2] / max];
}

/** The colour the rendering space calls white: D65, sRGB's and Rec. 709's white point, as `kelvinToRgb` gives it. */
const D65 = kelvinToRgb(6500);

/**
 * A camera's white balance at `kelvin`, as the gains on linear red, green and blue that make a black body of that
 * temperature come out white: what a camera multiplies its raw channels by. 6500 K (D65, the rendering space's
 * white) is no change; 3200 K turns a tungsten bulb white and daylight blue. Normalised to keep luminance, so
 * the white balance does not change the exposure.
 */
export function whiteBalanceGains(kelvin: number): [number, number, number] {
    const k = kelvinToRgb(Number.isFinite(kelvin) ? kelvin : 6500);
    const g = [D65[0] / Math.max(1e-4, k[0]), D65[1] / Math.max(1e-4, k[1]), D65[2] / Math.max(1e-4, k[2])];
    const y = 0.2126 * g[0] + 0.7152 * g[1] + 0.0722 * g[2];
    return [g[0] / y, g[1] / y, g[2] / y];
}
