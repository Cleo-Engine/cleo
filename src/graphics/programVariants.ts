// Program variants: which build-time variant of a program the renderer actually binds.
//
// A program family's WGSL declares variants (`// @variant <tag> NAME=VAL` lines, see
// tools/shaderIncludes.mjs), each the same source with code compiled out: one shadow filter instead of
// a runtime branch over both, the parallax march only where a material uses it, particle modules an
// emitter does not have. The import carries them under `variants[tag]`.
//
// Call sites keep asking for LOGICAL names — 'pbr', 'pbrPom', 'deferredLighting' — and ShaderManager
// registers each logical name as an alias of the PHYSICAL program behind it, so nothing that binds or
// writes uniforms has to know variants exist. A physical name is `<table name>~<tag>`; '~' never
// appears in a program-table name.
//
// Variants are only used where the program set is planned up front (a published application, which knows its
// shadow filter and materials) or when asked for explicitly. Studio builds the base programs, whose
// runtime branches cover every setting it can toggle without a recompile — with ONE exception: the
// parallax march is never compiled into a base program, because the march writes frag_depth and that
// costs early-Z for every draw of the program. So the `Pom` names below mean their `pom` variant
// everywhere, Studio included (see ProgramRegistry.physicalOf).

import { hasExtras, type ExtrasMaterial } from './materialExtras';

/** The shadow filter a variant compiles in: 0 = 3x3 PCF, 1 = rotated Poisson. */
export type ShadowFilter = 0 | 1;

interface Rule {
    /** The program-table entry whose import declares the variants. */
    readonly base: string;
    readonly tag: (filter: ShadowFilter) => string;
}

const FILTER_TAG = (f: ShadowFilter) => f === 1 ? 'poisson' : 'pcf';
const filtered = (base: string): Rule => ({ base, tag: FILTER_TAG });
const filteredPom = (base: string): Rule => ({ base, tag: f => FILTER_TAG(f) + '.pom' });
const fixed = (base: string, tag: string): Rule => ({ base, tag: () => tag });
const filteredExtras = (base: string): Rule => ({ base, tag: f => FILTER_TAG(f) + '.extras' });
const filteredPomExtras = (base: string): Rule => ({ base, tag: f => FILTER_TAG(f) + '.pom.extras' });
const filteredSubsurfaceExtras = (base: string): Rule => ({ base, tag: f => FILTER_TAG(f) + '.sss.extras' });

/** Every logical name that resolves to a variant, by name. */
const RULES: Readonly<Record<string, Rule>> = {
    pbr: filtered('pbr'),
    pbrPom: filteredPom('pbr'),
    pbrSkinned: filtered('pbrSkinned'),
    pbrSkinnedPom: filteredPom('pbrSkinned'),
    blinn_phong: filtered('blinn_phong'),
    blinn_phongSkinned: filtered('blinn_phongSkinned'),
    cel: filtered('cel'),
    celSkinned: filtered('celSkinned'),
    celInstanced: filtered('celInstanced'),
    // A Cel FOLIAGE material on a landscape (the Foliage extra): wind, interaction, variation, weather.
    celInstancedFoliage: { base: 'celInstanced', tag: f => FILTER_TAG(f) + '.foliage' },
    blinn_phongGeometryInstancedFoliage: fixed('blinn_phongGeometryInstanced', 'foliage'),
    deferredLighting: filtered('deferredLighting'),
    pbrGeometry: fixed('pbrGeometry', 'flat'),
    pbrGeometryPom: fixed('pbrGeometry', 'pom'),
    pbrGeometrySkinned: fixed('pbrGeometrySkinned', 'flat'),
    pbrGeometrySkinnedPom: fixed('pbrGeometrySkinned', 'pom'),
    pbrGeometryInstanced: fixed('pbrGeometryInstanced', 'flat'),
    pbrGeometryInstancedPom: fixed('pbrGeometryInstanced', 'pom'),
    // No-discard G-buffer programs for opaque materials (chunks/pbrGBuffer.wgsl, CLEO_OPAQUE).
    pbrGeometryOpaque: fixed('pbrGeometry', 'opaque'),
    pbrGeometrySkinnedOpaque: fixed('pbrGeometrySkinned', 'opaque'),
    pbrGeometryInstancedOpaque: fixed('pbrGeometryInstanced', 'opaque'),
    // The lean foliage programs (chunks/pbrGBuffer.wgsl, CLEO_LEAN): mesh-uv materials on terrain foliage.
    pbrGeometryInstancedLean: fixed('pbrGeometryInstanced', 'lean'),
    pbrGeometryInstancedLeanFoliage: fixed('pbrGeometryInstanced', 'leanFoliage'),
    // The foliage depth prepass and the no-discard colour pass after it (Renderer.foliagePrepass).
    pbrGeometryInstancedPrepass: fixed('pbrGeometryInstanced', 'prepass'),
    pbrGeometryInstancedPrepassFoliage: fixed('pbrGeometryInstanced', 'prepassFoliage'),
    pbrGeometryInstancedLeanOpaque: fixed('pbrGeometryInstanced', 'leanOpaque'),
    pbrGeometryInstancedLeanOpaqueFoliage: fixed('pbrGeometryInstanced', 'leanOpaqueFoliage'),
    // FOLIAGE materials (Material.Foliage): wind, interaction, weather and the foliage surface compiled in
    // (chunks/foliageWind.wgsl, chunks/foliageSurface.wgsl). No other material draws through these.
    pbrGeometryInstancedFoliage: fixed('pbrGeometryInstanced', 'foliage'),
    shadowMapInstancedFoliage: fixed('shadowMapInstanced', 'foliage'),
    shadowMapInstancedCutoutFoliage: fixed('shadowMapInstancedCutout', 'foliage'),
    // The far cards of a foliage rule: the wind alone.
    foliageBillboardInstancedWind: fixed('foliageBillboardInstanced', 'wind'),
    shadowMapInstancedCutoutWind: fixed('shadowMapInstancedCutout', 'wind'),
    // The material EXTRAS (graphics/materialExtras.ts, chunks/materialExtras.wgsl): a model with any extra
    // switched on draws through these. No other material compiles or runs any of it.
    pbrExtras: filteredExtras('pbr'),
    pbrPomExtras: filteredPomExtras('pbr'),
    pbrSkinnedExtras: filteredExtras('pbrSkinned'),
    pbrSkinnedPomExtras: filteredPomExtras('pbrSkinned'),
    blinn_phongExtras: filteredExtras('blinn_phong'),
    blinn_phongSkinnedExtras: filteredExtras('blinn_phongSkinned'),
    celExtras: filteredExtras('cel'),
    celSkinnedExtras: filteredExtras('celSkinned'),
    deferredLightingExtras: filteredExtras('deferredLighting'),
    // The same with Subsurface's diffuse light handed to the screen-space blur (render/subsurface.ts).
    deferredLightingSubsurface: filteredSubsurfaceExtras('deferredLighting'),
    pbrGeometryExtras: fixed('pbrGeometry', 'extras'),
    pbrGeometryPomExtras: fixed('pbrGeometry', 'pom.extras'),
    pbrGeometrySkinnedExtras: fixed('pbrGeometrySkinned', 'extras'),
    pbrGeometrySkinnedPomExtras: fixed('pbrGeometrySkinned', 'pom.extras'),
    // Basic takes the transparency extras alone (forward only: a transparent material is never in the G-buffer).
    basicExtras: fixed('basic', 'extras'),
    basicSkinnedExtras: fixed('basicSkinned', 'extras'),
    // An Element Model batch (graphics/elementStates.ts): each vertex's element look read from a buffer of its own.
    // The G-buffer, its glass, its ghosts, and its shadow casters.
    pbrGeometryElement: fixed('pbrGeometry', 'element'),
    pbrElement: { base: 'pbr', tag: f => FILTER_TAG(f) + '.element' },
    pbrElementGhost: { base: 'pbr', tag: f => FILTER_TAG(f) + '.elementGhost' },
    shadowMapElement: fixed('shadowMap', 'element'),
};

/**
 * Logical names that are not program-table entries, each mapped to the table entry whose import
 * declares its variant. These always resolve to the `pom` variant (with or without the variant
 * system), never to the base program — the base has the march compiled out.
 */
export const EXTRA_LOGICAL_NAMES: Readonly<Record<string, string>> = {
    pbrPom: 'pbr',
    pbrSkinnedPom: 'pbrSkinned',
    pbrGeometryPom: 'pbrGeometry',
    pbrGeometrySkinnedPom: 'pbrGeometrySkinned',
    pbrGeometryInstancedPom: 'pbrGeometryInstanced',
    // Opaque names always mean their no-discard variant: the base programs keep every cutout test.
    pbrGeometryOpaque: 'pbrGeometry',
    pbrGeometrySkinnedOpaque: 'pbrGeometrySkinned',
    pbrGeometryInstancedOpaque: 'pbrGeometryInstanced',
    pbrGeometryInstancedLean: 'pbrGeometryInstanced',
    pbrGeometryInstancedLeanFoliage: 'pbrGeometryInstanced',
    pbrGeometryInstancedPrepass: 'pbrGeometryInstanced',
    pbrGeometryInstancedPrepassFoliage: 'pbrGeometryInstanced',
    pbrGeometryInstancedLeanOpaque: 'pbrGeometryInstanced',
    pbrGeometryInstancedLeanOpaqueFoliage: 'pbrGeometryInstanced',
    // Foliage and wind names likewise always mean their variant: the base programs have it compiled out.
    pbrGeometryInstancedFoliage: 'pbrGeometryInstanced',
    blinn_phongGeometryInstancedFoliage: 'blinn_phongGeometryInstanced',
    celInstancedFoliage: 'celInstanced',
    shadowMapInstancedFoliage: 'shadowMapInstanced',
    shadowMapInstancedCutoutFoliage: 'shadowMapInstancedCutout',
    foliageBillboardInstancedWind: 'foliageBillboardInstanced',
    shadowMapInstancedCutoutWind: 'shadowMapInstancedCutout',
    // The material extras likewise: the base programs have them compiled out.
    pbrExtras: 'pbr',
    pbrPomExtras: 'pbr',
    pbrSkinnedExtras: 'pbrSkinned',
    pbrSkinnedPomExtras: 'pbrSkinned',
    blinn_phongExtras: 'blinn_phong',
    blinn_phongSkinnedExtras: 'blinn_phongSkinned',
    celExtras: 'cel',
    celSkinnedExtras: 'celSkinned',
    deferredLightingExtras: 'deferredLighting',
    deferredLightingSubsurface: 'deferredLighting',
    pbrGeometryExtras: 'pbrGeometry',
    pbrGeometryPomExtras: 'pbrGeometry',
    pbrGeometrySkinnedExtras: 'pbrGeometrySkinned',
    pbrGeometrySkinnedPomExtras: 'pbrGeometrySkinned',
    basicExtras: 'basic',
    basicSkinnedExtras: 'basicSkinned',
    // The element programs likewise: the base programs read no element states.
    pbrGeometryElement: 'pbrGeometry',
    pbrElement: 'pbr',
    pbrElementGhost: 'pbr',
    shadowMapElement: 'shadowMap',
};

/**
 * Whether a variant tag reads a vertex input its base program does not: the element variants (an Element Model batch's
 * element states, graphics/elementStates.ts). No base program can stand in for one while it compiles.
 */
export function readsOwnVertexInput(tag: string): boolean {
    return /(^|\.)element(Ghost)?$/.test(tag);
}

/** The Element Model batch programs (above): built only once an Element Model draws. */
export const ELEMENT_LOGICAL_NAMES: readonly string[] = ['pbrGeometryElement', 'pbrElement', 'pbrElementGhost', 'shadowMapElement'];

/** The material-extras program names (above): an opt-in feature, built only when something draws with one. */
export const EXTRAS_LOGICAL_NAMES: readonly string[] = [
    'pbrExtras', 'pbrPomExtras', 'pbrSkinnedExtras', 'pbrSkinnedPomExtras',
    'blinn_phongExtras', 'blinn_phongSkinnedExtras', 'celExtras', 'celSkinnedExtras',
    'pbrGeometryExtras', 'pbrGeometryPomExtras', 'pbrGeometrySkinnedExtras', 'pbrGeometrySkinnedPomExtras',
    'deferredLightingExtras', 'deferredLightingSubsurface', 'basicExtras', 'basicSkinnedExtras',
];

/**
 * Variant names Studio does NOT build at boot: they serve an opt-in feature (the foliage prepass), so
 * paying their compile on every launch would tax everyone for something few use. The first draw that asks
 * compiles them in the background while the family's base program stands in (ProgramRegistry.buildOnDemand).
 */
export const LAZY_LOGICAL_NAMES: ReadonlySet<string> = new Set([
    'pbrGeometryInstancedPrepass', 'pbrGeometryInstancedPrepassFoliage',
    'pbrGeometryInstancedLeanOpaque', 'pbrGeometryInstancedLeanOpaqueFoliage',
    // Foliage on a Blinn-Phong or Cel material (the Foliage extra): rare, so built when first drawn.
    'blinn_phongGeometryInstancedFoliage', 'celInstancedFoliage',
    ...EXTRAS_LOGICAL_NAMES,
    ...ELEMENT_LOGICAL_NAMES,
]);

/** Logical names whose program depends on the shadow filter. */
export const FILTER_DEPENDENT: readonly string[] = Object.keys(RULES).filter(n => RULES[n].tag(0) !== RULES[n].tag(1));

/** The physical program a logical name means under `filter`, or the name itself when it has no variants. */
export function physicalFor(logical: string, filter: ShadowFilter): string {
    const rule = RULES[logical];
    return rule ? `${rule.base}~${rule.tag(filter)}` : logical;
}

/** `[table name, tag]` of a physical name, or null for a plain program-table name. */
export function splitPhysical(name: string): readonly [string, string] | null {
    const at = name.indexOf('~');
    return at < 0 ? null : [name.slice(0, at), name.slice(at + 1)];
}

/** Every logical name that resolves to `physical` under `filter`, the physical name itself first. */
export function logicalNamesFor(physical: string, filter: ShadowFilter): string[] {
    return [physical, ...Object.keys(RULES).filter(n => physicalFor(n, filter) === physical)];
}

/** Every logical name with a variant rule. */
export function variantLogicalNames(): string[] { return Object.keys(RULES); }

/**
 * Whether every one of `materials` can take a no-discard (`Opaque`) G-buffer program: no cutout of any
 * kind (an `alphaCutoff` is what arms both the mask and the base-colour alpha test). The draw-side half —
 * no despawn dissolve and no LOD crossfade on this draw — is the caller's to check.
 */
export function opaqueEligible(materials: readonly { properties: Map<string, unknown> }[]): boolean {
    return materials.every(m => !((m.properties.get('alphaCutoff') as number) > 0));
}

/**
 * Whether any of `materials` runs the parallax march — the condition chunks/pbrForward.wgsl and
 * chunks/pbrGBuffer.wgsl test, read off the material's properties: a height map, not triplanar
 * (uvProjection 2), which has no single surface to march, and not anti-tiled (a projection with
 * `uvAntiTiling` above 0), whose colour blends two offset reads that one marched height field cannot follow.
 * There is no on/off flag: the map being there IS the request. Such a model draws with the `Pom` variant,
 * which keeps that same test inside, so one marching submesh is enough to choose it.
 */
export function usesParallax(materials: readonly { properties: Map<string, unknown> }[]): boolean {
    return materials.some(m => !!m.properties.get('hasDisplacementMap')
                               && m.properties.get('uvProjection') !== 2
                               && !antiTiled(m.properties));
}

/**
 * Whether a material's textures anti-tile (chunks/uvProjection.wgsl `SurfaceUv.antiTiled`): a box or triplanar
 * projection with Anti-tiling above 0. Mesh uv ignores the setting.
 */
export function antiTiled(properties: Map<string, unknown>): boolean {
    return ((properties.get('uvProjection') as number) ?? 0) > 0 && ((properties.get('uvAntiTiling') as number) ?? 0) > 0;
}

/**
 * Whether any of `materials` draws through its program's `extras` variant (see {@link drawsExtras}), which keeps
 * every extra behind its own runtime bit, so one submesh that needs it is enough to choose it.
 */
export function usesExtras(materials: readonly ExtrasMaterial[]): boolean {
    return materials.some(drawsExtras);
}

/**
 * Whether a material needs the `extras` programs: it has a material EXTRA that draws (graphics/materialExtras.ts
 * `activeExtrasMask`: on, drawable by its shading model, and a transparency extra only while the material is
 * transparent), or it anti-tiles ({@link antiTiled}), whose reads only those programs compile
 * (chunks/uvProjection.wgsl). Foliage is not counted: it has variants of its own. Such a material is not
 * instanced either: the instanced programs have no `extras` variant.
 */
export function drawsExtras(m: ExtrasMaterial): boolean {
    return hasExtras(m) || antiTiled(m.properties);
}

// --- Particle simulation ----------------------------------------------------------------------------

/** Bits of a particle strip mask: modules compiled out of `particleSim~s<mask>`. */
export const SIM_STRIP = { NOISE: 1, FIELDS: 2, COLLIDE: 4, SUB: 8 } as const;

/** The particle-simulation program for a strip mask: the full program at 0. */
export function particleSimProgram(stripMask: number): string {
    return PARTICLE_SIM_NAMES[stripMask] ?? 'particleSim';
}

/** Precomputed: asked for on every simulation step, where a template string would be garbage per step. */
const PARTICLE_SIM_NAMES: readonly string[] =
    Array.from({ length: 16 }, (_unused, mask) => mask > 0 ? `particleSim~s${mask}` : 'particleSim');

/**
 * The program a terrain foliage layer draws one model with (Renderer._foliagePass). `foliage`: the model's
 * material is a FOLIAGE material and the layer runs the foliage path -- the only way into the `…Foliage`
 * variants, so no other material compiles or runs wind, interaction, variation or weather. `sway` is the
 * far cards' wind (billboards only). `pbr`: a PBR-shaded material (foliage included); anything else draws
 * through the Blinn-Phong program, still.
 */
export function foliageProgramFor(o: { billboard: boolean; sway: boolean; foliage: boolean; parallax: boolean;
                                       afterPrepass: boolean; lean: boolean; pbr: boolean }): string {
    if (o.billboard) return o.sway ? 'foliageBillboardInstancedWind' : 'foliageBillboardInstanced';
    // Blinn-Phong (and, in a G-buffer capture, Cel): a foliage material takes its own variant.
    if (!o.pbr) return o.foliage ? 'blinn_phongGeometryInstancedFoliage' : 'blinn_phongGeometryInstanced';
    if (o.parallax) return 'pbrGeometryInstancedPom';
    const suffix = o.foliage ? 'Foliage' : '';
    if (o.afterPrepass) return 'pbrGeometryInstancedLeanOpaque' + suffix;
    if (o.lean) return 'pbrGeometryInstancedLean' + suffix;
    return 'pbrGeometryInstanced' + suffix;
}
