/**
 * How much of a TRANSPARENT surface is there: its COVERAGE, the alpha it blends with (or, while it refracts, the
 * share of it that is its own colour rather than the scene seen through it). Always the material's `opacity`; and,
 * by its two opt-in switches, a texture too:
 *
 *   alphaFromTexture  the base colour texture's ALPHA multiplies it: glTF's `alphaMode: BLEND`, where
 *                     alpha = baseColorFactor.a x baseColorTexture.a. Off by default, because a material authored
 *                     before this existed may carry an alpha channel it never meant (Basic always read its
 *                     texture's alpha, and still does without the switch).
 *   opacityFromMask   the mask map's RED multiplies it, as an opacity map: where an FBX/OBJ opacity map, a glTF
 *                     transmission texture (baked: graphics/utils/textureBake.ts) or a Poly Haven opacity map
 *                     goes. The mask is then not a cutout; a cutout reads the base colour's alpha instead.
 *
 * The shaders read the result as `u_material.coverageMaps` (bits below), written by MaterialBinder beside the
 * material's own properties. It is 0 on every draw that is not transparent: an opaque forward Blinn-Phong or Cel
 * surface's alpha is the bloom mask (taaResolve.wgsl), which texture alpha must never reach.
 *
 * Structural types only, so it runs in Node tests.
 */

/** The bits of `u_material.coverageMaps`. */
export const COVERAGE_BITS = { textureAlpha: 1, opacityMap: 2 } as const;

/** The minimum of a material this module reads. */
export interface CoverageMaterial {
    type: string;
    config: { transparent?: boolean; alphaFromTexture?: boolean; opacityFromMask?: boolean };
    properties: Map<string, any>;
    textures: Map<string, string>;
}

/** The flag that says a shading model's base colour texture is bound; null for Basic, which reads its alpha always. */
function baseTextureFlagOf(type: string): string | null {
    if (type.startsWith('pbr') || type === 'foliage') return 'hasBaseColorTexture';
    if (type.startsWith('blinn_phong') || type.startsWith('cel')) return 'hasBaseTexture';
    return null;
}

/** Whether the mask map is an OPACITY map on this material (transparent, switched on, and bound). */
export function masksOpacity(m: CoverageMaterial | null | undefined): boolean {
    return !!m && m.config.transparent === true && m.config.opacityFromMask === true
        && !!m.properties.get('hasMaskMap') && !!m.textures.get('maskMap');
}

/** The material's `coverageMaps` bits: 0 unless it is transparent. */
export function coverageMapsOf(m: CoverageMaterial | null | undefined): number {
    if (!m || m.config.transparent !== true) return 0;
    let bits = 0;
    const flag = baseTextureFlagOf(m.type);
    if (flag && m.config.alphaFromTexture === true && !!m.properties.get(flag)) bits |= COVERAGE_BITS.textureAlpha;
    if (masksOpacity(m)) bits |= COVERAGE_BITS.opacityMap;
    return bits;
}

/**
 * Whether the mask map CUTS (discards below `alphaCutoff`). Not while it is the opacity map: a cutout then reads the
 * base colour's alpha, so a glTF MASK material with a baked transmission map keeps both.
 */
export function masksCutout(m: CoverageMaterial | null | undefined): boolean {
    return !!m && !!m.properties.get('hasMaskMap') && !masksOpacity(m);
}
