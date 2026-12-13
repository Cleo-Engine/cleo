/**
 * The Subsurface material extra's scattering (graphics/materialExtras.ts): the constants its shaders share, and the
 * CPU twin of their math, which tests/subsurface.test.ts pins.
 *
 * Light that enters skin, wax or marble travels a little way under the surface before it comes out again, and the
 * red travels furthest. Where the light changes quickly across the surface, at a shadow's edge, at the line between
 * lit and unlit and over a normal map's pores, that light is carried across the change, softening it and colouring
 * it with the scatter colour. Where the light is even, nothing changes.
 *
 * TWO PATHS.
 * - SCREEN SPACE: a deferred material, while the renderer's `subsurfaceEnabled` is on (render/subsurface.ts). After
 *   Jimenez et al., "Separable Subsurface Scattering" (2015): the deferred lighting pass hands each Subsurface
 *   pixel's diffuse light to a horizontal, then a vertical, blur whose kernel is the material's diffusion profile,
 *   one width per channel (`kernel`). It blurs light, never the specular, and stops at depth jumps.
 * - FALLBACK: forward and transparent materials, and the deferred pass with the blur off
 *   (chunks/materialExtrasLighting.wgsl). The same profile turned into an angle: N.L smoothed per channel by a
 *   Gaussian (`wrapDiffuse`), so the light reaches past the shadow line in the scatter colour while a surface facing
 *   the light keeps almost all of it, and each shadow's penumbra widened per channel (`penumbra`).
 *
 * Both paths share the light through thin parts, coloured by what the thickness absorbs (`transmittance`), and the
 * wider sun-shadow filter of Subsurface pixels (chunks/subsurfaceShadow.wgsl), whose width is the scatter's.
 */

export type Rgb = readonly [number, number, number];

/** The extra's Radius, in metres of scatter for the widest channel: the screen-space blur's reach is 1.8 of these. */
export const SSS_METRES_PER_RADIUS = 0.03;

/** The near lobe of the diffusion profile: its width as a share of a channel's, and its share of the light. */
export const SSS_NEAR_SIGMA = 0.2;
export const SSS_NEAR_WEIGHT = 0.35;
/** The far lobe's width as a share of a channel's (its share is the rest). */
export const SSS_FAR_SIGMA = 0.6;
/** How far the blur's outermost taps reach, in widths of the widest channel: three far-lobe sigmas. */
export const SSS_KERNEL_EXTENT = 1.8;

/** Fallback: the smoothing Gaussian's width, in radians of the angle to the light, per unit of Radius (widest channel). */
export const SSS_WRAP_ANGLE = 0.8;
/** ...and its widest: the quadrature's outermost node then stays inside half a turn. */
export const SSS_WRAP_MAX_SIGMA = 1.0;
/** Fallback: how much further each channel's shadow edge reaches into the shadow, per unit of Radius. */
export const SSS_PENUMBRA = 2;
/** Transmission: how strongly a thick part absorbs the channels its scatter colour lacks. */
export const SSS_ABSORPTION = 3;
/** Transmission: the share lit from behind whatever the view (the rest is the glow seen looking toward the light). */
export const SSS_BACK_LIGHT = 0.35;

/** The screen-space blur's taps each side of a pixel (RenderSettings.subsurfaceSamples): its default and range. */
export const SSS_SAMPLES_DEFAULT = 7;
export const SSS_SAMPLES_MIN = 2;
export const SSS_SAMPLES_MAX = 16;

/** A taps-per-side value made safe: a whole number in range, the default for anything unusable. */
export function clampSubsurfaceSamples(v: unknown): number {
    const n = Number(v);
    if (!Number.isFinite(n)) return SSS_SAMPLES_DEFAULT;
    return Math.min(SSS_SAMPLES_MAX, Math.max(SSS_SAMPLES_MIN, Math.round(n)));
}

/**
 * Five-node Gauss–Hermite quadrature for a standard normal: the nodes (in sigmas) and their weights. The centre's
 * node is 0; each outer one is used at plus and minus.
 */
export const SSS_GH_NODES = [0, 1.3556262, 2.85697] as const;
export const SSS_GH_WEIGHTS = [0.5333333, 0.2220759, 0.0112574] as const;

/** Each channel's share of the widest channel's scatter: the scatter colour over its strongest channel. */
export function sssSpread(color: Rgb): [number, number, number] {
    const c = color.map(v => Math.max(Number.isFinite(v) ? v : 0, 1e-3));
    const top = Math.max(c[0], c[1], c[2], 1e-3);
    return [c[0] / top, c[1] / top, c[2] / top];
}

/** Each channel's scatter width in metres: the screen-space blur's profile. */
export function scatterWidths(color: Rgb, radius: number): [number, number, number] {
    const w = Math.max(radius, 0) * SSS_METRES_PER_RADIUS;
    const s = sssSpread(color);
    return [w * s[0], w * s[1], w * s[2]];
}

/**
 * The diffusion profile of a channel whose width is `width` metres, at `x` metres from where the light went in: a
 * sharp near lobe and a long far one. Unnormalised (the Gaussians' common 1/sqrt(2 pi) is left out): the blur
 * normalises its taps per channel.
 */
export function profileWeight(x: number, width: number): number {
    const near = Math.max(width * SSS_NEAR_SIGMA, 1e-6);
    const far = Math.max(width * SSS_FAR_SIGMA, 1e-6);
    const x2 = x * x;
    return SSS_NEAR_WEIGHT * Math.exp(-x2 / (2 * near * near)) / near
         + (1 - SSS_NEAR_WEIGHT) * Math.exp(-x2 / (2 * far * far)) / far;
}

/** One tap of the blur: its offset from the centre in metres, and its weight per channel. */
export interface KernelTap {
    offset: number;
    weight: [number, number, number];
}

/**
 * The blur's taps along one axis, as chunks/subsurfaceKernel.wgsl lays them: `taps` each side of the centre, placed
 * quadratically (denser near the centre, where the near lobe is), out to SSS_KERNEL_EXTENT widths of the widest
 * channel, each weighted by the profile times the stretch of surface it stands for, and normalised per channel.
 * Radius 0 is the centre alone. `jitter` (0..1) is where in its stretch each tap lands: the shader moves it per pixel
 * and per frame (`sssJitter`), so a thin bright feature does not show once per tap; 0.5 is the stretch's middle.
 */
export function kernel(color: Rgb, radius: number, taps: number, jitter = 0.5): KernelTap[] {
    const widths = scatterWidths(color, radius);
    const widest = Math.max(widths[0], widths[1], widths[2]);
    if (widest <= 0) return [{ offset: 0, weight: [1, 1, 1] }];
    const n = Math.max(1, Math.floor(taps));
    const extent = widest * SSS_KERNEL_EXTENT;
    const out: KernelTap[] = [];
    const sum = [0, 0, 0];
    for (let i = -n; i <= n; i++) {
        const f = i === 0 ? 0 : Math.min(Math.max((Math.abs(i) + jitter - 0.5) / n, 0), 1);
        const t = f * f * extent;
        // The stretch of surface the tap stands for, in units of the reach / n^2: from halfway to its inner
        // neighbour to halfway to its outer one, ((i + 1/2)^2 - (i - 1/2)^2) = 2i; the centre's is 1/2.
        const span = Math.max(2 * Math.abs(i), 0.5);
        const weight: [number, number, number] = [0, 1, 2].map(c => profileWeight(t, widths[c]) * span) as [number, number, number];
        for (let c = 0; c < 3; c++) sum[c] += weight[c];
        out.push({ offset: Math.sign(i) * t, weight });
    }
    for (const tap of out) for (let c = 0; c < 3; c++) tap.weight[c] /= Math.max(sum[c], 1e-12);
    return out;
}

/** Fallback: each channel's smoothing width, in radians of the angle to the light. */
export function wrapSigma(color: Rgb, radius: number): [number, number, number] {
    const s = sssSpread(color);
    const r = Math.max(radius, 0) * SSS_WRAP_ANGLE;
    return [0, 1, 2].map(c => Math.min(r * s[c], SSS_WRAP_MAX_SIGMA)) as [number, number, number];
}

/**
 * Fallback diffuse: N.L clamped at zero and smoothed by a Gaussian of `sigma` radians over the angle to the light
 * (Penner's pre-integration around a ring, with the ring's curvature folded into `sigma`). A surface facing the light
 * keeps about exp(-sigma^2 / 2) of it; past the shadow line some still arrives. Five-node Gauss–Hermite, as the shader.
 */
export function wrapDiffuse(noL: number, sigma: number): number {
    const n = Math.min(Math.max(noL, -1), 1);
    const s = Math.sqrt(Math.max(1 - n * n, 0));
    let out = SSS_GH_WEIGHTS[0] * Math.max(n, 0);
    for (let k = 1; k < 3; k++) {
        const d = sigma * SSS_GH_NODES[k];
        const c = Math.cos(d), sn = Math.sin(d);
        out += SSS_GH_WEIGHTS[k] * (Math.max(n * c - s * sn, 0) + Math.max(n * c + s * sn, 0));
    }
    return out;
}

/**
 * Fallback penumbra: a shadow's visibility `v` for a channel whose spread is `spread` (its `sssSpread`): the
 * channels that scatter further reach further into the shadow. Fully lit and fully shadowed stay as they are.
 */
export function penumbra(v: number, radius: number, spread: number): number {
    const x = Math.min(Math.max(v, 0), 1);
    return Math.pow(x, 1 / (1 + SSS_PENUMBRA * Math.max(radius, 0) * spread));
}

/**
 * The light that comes out of the far side of a part `thickness` thick (0..1, the extra's Thickness), per channel:
 * the scatter colour at no thickness, the channels it lacks absorbed first (Beer–Lambert, per channel), and nothing
 * at all at 1.
 */
export function transmittance(thickness: number, color: Rgb): [number, number, number] {
    const t = Math.min(Math.max(thickness, 0), 1);
    return [0, 1, 2].map(i => {
        const c = Math.min(Math.max(color[i], 0.05), 1);
        return (1 - t) * Math.min(Math.max(color[i], 0), 1) * Math.exp(-SSS_ABSORPTION * t * (1 / c - 1));
    }) as [number, number, number];
}
