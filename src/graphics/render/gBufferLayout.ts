import { Framebuffer } from '../framebuffer';

/**
 * The G-buffer's layout, in ONE place. The frame's G-buffer, every light probe's capture faces and the GI
 * Volumes' capture atlas all use it: they are drawn by the frame's own geometry pipelines, which take their
 * attachment formats from the target, so a probe face laid out differently would fail WebGPU validation.
 *
 *   0  gAlbedoMetallic   rgba16f  rgb albedo, a SIGNED metallic (negative = translucency)
 *   1  gNormalRoughness  rgba16f  rg octahedral normal, b reflectance (or the packed translucency tint), a roughness
 *   2  gEmissiveAO       rgba16f  rgb emissive, a ambient occlusion
 *   3  gExtras           rgba8    a material's lighting extras (graphics/materialExtras.ts):
 *                                r = its slot in the frame's extras table / 255 (0 = none),
 *                                g = subsurface thickness, b = anisotropy direction, a = clearcoat mask
 *
 * The fourth target is 8-bit: every value in it is a 0..1 quantity or a small integer, and it is written by
 * every G-buffer draw, so half-float would double its bandwidth for nothing.
 */
export const GBUFFER_TARGETS = 4;

/**
 * The three surface targets every reader before the extras target knows. The decal resolve rewrites exactly
 * these (a decal changes a surface's colour and normal, never its shading model), through a target that
 * aliases them alone, so it leaves `gExtras` as the geometry pass wrote it.
 */
export const GBUFFER_SURFACE_TARGETS = 3;

/**
 * The per-attachment clear overrides of a pass that clears a G-buffer (PassEncoder.beginFullscreenPass):
 * whatever the colour targets clear to, `gExtras` clears to 0, "no extras". A custom deferred material does
 * not write it (its stored WGSL predates it), so where one is visible this is the value the lighting reads.
 */
export const GBUFFER_CLEARS: readonly ([number, number, number, number] | undefined)[] =
    [undefined, undefined, undefined, [0, 0, 0, 0]];

/** A G-buffer-shaped framebuffer: allocate it with `create(width, height)`. */
export function createGBuffer(): Framebuffer {
    return new Framebuffer({
        colorAttachments: GBUFFER_TARGETS,
        colorTextureOptions: { mipMap: false, precision: 'high' },
        colorAttachmentOptions: [undefined, undefined, undefined, { mipMap: false, precision: 'low' }],
    });
}
