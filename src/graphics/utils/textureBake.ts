/**
 * Maps an imported material carries that have no slot of their own in the engine, BAKED at import into maps that do:
 * the pixel half of utils/importMaterialRules.ts. Pure arithmetic on RGBA8 images (row 0 at the top, as ImageData),
 * so it runs in the import worker and in Node tests; decoding and encoding are utils/importMaterials.ts's.
 *
 *   KHR_materials_pbrSpecularGlossiness -> a base colour and a metallic/roughness map, by the per-texel
 *       `solveMetallic` conversion of Khronos's sample code (the one Babylon.js's exporter and Microsoft's glTF
 *       Toolkit use): the metal is solved from how bright the specular is against the diffuse, and the base colour
 *       blended from the two by it. Roughness = 1 - glossiness.
 *   KHR_materials_specular -> a SPECULAR LEVEL map (Material.PBR `specularMap`, the engine's Filament-style
 *       reflectance, F0 = 0.16 r^2): F0 = ((ior - 1) / (ior + 1))^2 x specular x max(specular colour), its colour
 *       folded into its strength as a scalar specular input (Unreal's, Filament's) has no hue.
 *   KHR_materials_transmission's texture -> an OPACITY map (config.opacityFromMask): opacity = 1 - factor x T.r,
 *       so the share that refracts is exactly glTF's transmission, texel by texel.
 *
 * Colour maps are sRGB (the engine decodes them with pow 2.2), data maps linear, as glTF stores them.
 */

export interface RgbaImage {
    data: Uint8ClampedArray;
    width: number;
    height: number;
}

type Rgb = [number, number, number];

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
/** An sRGB byte to linear, the engine's decode (pow 2.2). */
export const srgbToLinear = (byte: number): number => Math.pow(byte / 255, 2.2);
/** Linear to an sRGB byte, the inverse of the engine's decode. */
export const linearToSrgbByte = (v: number): number => Math.round(Math.pow(clamp01(v), 1 / 2.2) * 255);

/** A new image filled with one RGBA byte value. */
export function blankImage(width: number, height: number, fill: [number, number, number, number] = [255, 255, 255, 255]): RgbaImage {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) { data[i] = fill[0]; data[i + 1] = fill[1]; data[i + 2] = fill[2]; data[i + 3] = fill[3]; }
    return { data, width, height };
}

/** The texel of `img` at normalised `u, v` (nearest; images of different sizes meet on a common grid). */
function texel(img: RgbaImage, u: number, v: number, out: number[]): number[] {
    const x = Math.min(img.width - 1, Math.floor(u * img.width));
    const y = Math.min(img.height - 1, Math.floor(v * img.height));
    const o = (y * img.width + x) * 4;
    out[0] = img.data[o]; out[1] = img.data[o + 1]; out[2] = img.data[o + 2]; out[3] = img.data[o + 3];
    return out;
}

/** The size a bake of these inputs comes out at: the largest of them, capped. */
export function bakeSize(images: readonly (RgbaImage | null | undefined)[], cap: number = 4096): { width: number; height: number } {
    let width = 1, height = 1;
    for (const img of images) if (img) { width = Math.max(width, img.width); height = Math.max(height, img.height); }
    return { width: Math.min(width, cap), height: Math.min(height, cap) };
}

// ---- Spec/gloss -> metal/rough --------------------------------------------------------------------------

const DIELECTRIC_SPECULAR = 0.04;
const EPSILON = 1e-6;

/** Perceived brightness, as the conversion weighs a colour (sqrt of the weighted squares). */
export function perceivedBrightness(c: readonly number[]): number {
    return Math.sqrt(0.299 * c[0] * c[0] + 0.587 * c[1] * c[1] + 0.114 * c[2] * c[2]);
}

/**
 * The metallic a spec/gloss texel converts to: the root of the quadratic that matches a dielectric's diffuse and a
 * metal's specular to the authored pair. 0 below a dielectric's own specular (4%).
 */
export function solveMetallic(diffuse: number, specular: number, oneMinusSpecularStrength: number): number {
    if (specular < DIELECTRIC_SPECULAR) return 0;
    const a = DIELECTRIC_SPECULAR;
    const b = diffuse * oneMinusSpecularStrength / (1 - DIELECTRIC_SPECULAR) + specular - 2 * DIELECTRIC_SPECULAR;
    const c = DIELECTRIC_SPECULAR - specular;
    const d = Math.max(b * b - 4 * a * c, 0);
    return clamp01((-b + Math.sqrt(d)) / (2 * a));
}

/** One texel (or one set of factors) converted: linear colours in, linear base colour out. */
export function specGlossTexel(diffuse: Rgb, specular: Rgb, glossiness: number): { baseColor: Rgb; metallic: number; roughness: number } {
    const oneMinusSpecularStrength = 1 - Math.max(specular[0], specular[1], specular[2]);
    const metallic = solveMetallic(perceivedBrightness(diffuse), perceivedBrightness(specular), oneMinusSpecularStrength);
    const baseColor = [0, 1, 2].map(i => {
        const fromDiffuse = diffuse[i] * oneMinusSpecularStrength / (1 - DIELECTRIC_SPECULAR) / Math.max(1 - metallic, EPSILON);
        const fromSpecular = (specular[i] - DIELECTRIC_SPECULAR * (1 - metallic)) / Math.max(metallic, EPSILON);
        return clamp01(fromDiffuse + (fromSpecular - fromDiffuse) * metallic * metallic);
    }) as Rgb;
    return { baseColor, metallic, roughness: clamp01(1 - glossiness) };
}

/**
 * KHR_materials_pbrSpecularGlossiness baked: a base colour (sRGB, the diffuse's alpha kept) and a metallic/roughness
 * map (G roughness, B metallic, linear). The factors are folded in, so the material's own factors become 1.
 * `diffuseFactor` and `specularFactor` linear, as glTF stores them; the textures' rgb sRGB, the gloss (alpha) linear.
 */
export function bakeSpecGloss(diffuse: RgbaImage | null, specGloss: RgbaImage | null,
                              diffuseFactor: readonly number[], specularFactor: Rgb, glossinessFactor: number,
                              cap: number = 4096): { baseColor: RgbaImage; metallicRoughness: RgbaImage } {
    const { width, height } = bakeSize([diffuse, specGloss], cap);
    const base = blankImage(width, height);
    const mr = blankImage(width, height);
    const d = [255, 255, 255, 255], s = [255, 255, 255, 255];
    for (let y = 0; y < height; y++) {
        const v = (y + 0.5) / height;
        for (let x = 0; x < width; x++) {
            const u = (x + 0.5) / width;
            if (diffuse) texel(diffuse, u, v, d);
            if (specGloss) texel(specGloss, u, v, s);
            const dl: Rgb = [srgbToLinear(d[0]) * diffuseFactor[0], srgbToLinear(d[1]) * diffuseFactor[1], srgbToLinear(d[2]) * diffuseFactor[2]];
            const sl: Rgb = specGloss
                ? [srgbToLinear(s[0]) * specularFactor[0], srgbToLinear(s[1]) * specularFactor[1], srgbToLinear(s[2]) * specularFactor[2]]
                : [specularFactor[0], specularFactor[1], specularFactor[2]];
            const gloss = (specGloss ? s[3] / 255 : 1) * glossinessFactor;
            const t = specGlossTexel(dl, sl, gloss);
            const o = (y * width + x) * 4;
            base.data[o] = linearToSrgbByte(t.baseColor[0]);
            base.data[o + 1] = linearToSrgbByte(t.baseColor[1]);
            base.data[o + 2] = linearToSrgbByte(t.baseColor[2]);
            base.data[o + 3] = Math.round(clamp01((diffuse ? d[3] / 255 : 1)) * 255);
            mr.data[o] = 255;
            mr.data[o + 1] = Math.round(t.roughness * 255);
            mr.data[o + 2] = Math.round(t.metallic * 255);
            mr.data[o + 3] = 255;
        }
    }
    return { baseColor: base, metallicRoughness: mr };
}

// ---- KHR_materials_specular -> a specular level ---------------------------------------------------------

/** A dielectric's F0 at index `ior`. */
export function f0OfIor(ior: number): number {
    const n = Math.max(1, ior);
    return Math.pow((n - 1) / (n + 1), 2);
}

/** The engine's reflectance (F0 = 0.16 r^2) of an F0, clamped to its range (F0 0..0.16). */
export function reflectanceOfF0(f0: number): number {
    return Math.sqrt(clamp01(f0 / 0.16));
}

/** KHR_materials_specular's factors (and KHR_materials_ior's index) as one reflectance. */
export function reflectanceOfSpecular(ior: number, specularFactor: number, specularColor: readonly number[]): number {
    return reflectanceOfF0(f0OfIor(ior) * Math.max(0, specularFactor) * Math.max(0, specularColor[0], specularColor[1], specularColor[2]));
}

/**
 * KHR_materials_specular's textures baked into one specular level map (red = reflectance, linear), with its factors
 * and the index folded in: the material's own reflectance becomes 1. `strength` is read from ALPHA
 * (specularTexture), `color` from RGB as sRGB (specularColorTexture), as the extension stores them.
 */
export function bakeSpecularLevel(strength: RgbaImage | null, color: RgbaImage | null, ior: number,
                                  specularFactor: number, specularColorFactor: Rgb, cap: number = 4096): RgbaImage {
    const { width, height } = bakeSize([strength, color], cap);
    const out = blankImage(width, height);
    const f0 = f0OfIor(ior);
    const a = [255, 255, 255, 255], c = [255, 255, 255, 255];
    for (let y = 0; y < height; y++) {
        const v = (y + 0.5) / height;
        for (let x = 0; x < width; x++) {
            const u = (x + 0.5) / width;
            if (strength) texel(strength, u, v, a);
            if (color) texel(color, u, v, c);
            const s = specularFactor * (strength ? a[3] / 255 : 1);
            const tint = Math.max(srgbToLinear(c[0]) * specularColorFactor[0], srgbToLinear(c[1]) * specularColorFactor[1],
                                  srgbToLinear(c[2]) * specularColorFactor[2]);
            const r = Math.round(reflectanceOfF0(f0 * Math.max(0, s) * Math.max(0, color ? tint : Math.max(...specularColorFactor))) * 255);
            const o = (y * width + x) * 4;
            out.data[o] = r; out.data[o + 1] = r; out.data[o + 2] = r; out.data[o + 3] = 255;
        }
    }
    return out;
}

// ---- KHR_materials_transmission's texture -> an opacity map --------------------------------------------

/** The transmission texture (red, linear) as an opacity map: 1 - factor x T.r, grey. */
export function bakeTransmissionOpacity(transmission: RgbaImage, factor: number, cap: number = 4096): RgbaImage {
    const { width, height } = bakeSize([transmission], cap);
    const out = blankImage(width, height);
    const t = [0, 0, 0, 255];
    for (let y = 0; y < height; y++) {
        const v = (y + 0.5) / height;
        for (let x = 0; x < width; x++) {
            texel(transmission, (x + 0.5) / width, v, t);
            const opacity = Math.round(clamp01(1 - factor * t[0] / 255) * 255);
            const o = (y * width + x) * 4;
            out.data[o] = opacity; out.data[o + 1] = opacity; out.data[o + 2] = opacity; out.data[o + 3] = 255;
        }
    }
    return out;
}
