// Which shader programs a published application needs, worked out from its serialized scenes and settings.
//
// A first launch compiles every program the renderer builds at boot, and on Windows (ANGLE -> D3D) that
// is the black screen a player waits through: ~50 s for all ~80. An application uses far fewer — no cel
// shading, no clouds, no decals, one shadow filter, particles without force fields — so publish writes
// the list this module produces into `config.graphics.programs`, and the player builds only those.
//
// The rule throughout is CONSERVATIVE: when the JSON cannot tell, include. A name missing from the list
// is not a crash — the renderer builds it on first use, with a warning (ProgramRegistry.buildOnDemand) — but
// it is a hitch in the middle of play, which is exactly what the list exists to avoid.
//
// Names are PHYSICAL (programVariants.ts): `pbr~pcf`, `particleSim~s9`. Every program-table name is
// classified in PROGRAM_CLASS, and tests/programUsage.test.ts fails when a new program is not, so a
// program added later cannot silently be left out of published applications.

import { physicalFor, particleSimProgram, type ShadowFilter } from './programVariants';
import { packEmitter, simStripMask } from '../particles/particlePack';
import { parseParticleSystem } from '../particles/particleSystemAsset';
import { spriteEffectSystem } from '../particles/spriteEffectSystem';
import { parseSpriteEffect } from '../particles/spriteEffect';
import { resolveSubEmitters } from '../particles/particleRuntime';
import { precipitationSystem, type FallingKind } from '../particles/precipitation';
import { SPRAY_LOOKS, sprayLookSystem } from '../water/spray/sprayParticles';
import { particleDrawProgramName } from './particles/particlePrograms';
import { parsePrecipitationSprite } from '../core/scene/nodes/weatherNode';
import { QUALITY_TIERS, type RenderSettings, type QualityPreset } from './render/settingsTypes';
import { effectsNamedIn, type SwitchableEffect } from './render/switchableEffects';
import { PROGRAM_CLASS } from './programClass';

export { PROGRAM_CLASS };

/** What an application uses, accumulated over every scene and template. Logical names, plus the filter. */
export interface ProgramUsage {
    /** Logical program names (`pbrPom`, `cel`, `particleSim~s9`...). */
    readonly names: Set<string>;
    /** Shadow filters any of the application's render settings select. */
    readonly filters: Set<ShadowFilter>;
}

export function createProgramUsage(): ProgramUsage {
    return { names: new Set(), filters: new Set() };
}

const FORWARD: Record<string, string> = { basic: 'basic', blinn_phong: 'blinn_phong', pbr: 'pbr', cel: 'cel' };

/** The material JSONs a serialized model carries (single or per-submesh). */
function materialsOf(model: any): any[] {
    const out: any[] = [];
    if (model?.material) out.push(model.material);
    if (Array.isArray(model?.materials)) out.push(...model.materials);
    return out;
}

/**
 * Whether a serialized custom material declares a cubemap uniform: its panorama is wrapped onto a cube
 * at runtime (render/panoramaCubes.ts), through the `panoramaCube` program.
 */
function declaresCubemap(m: any): boolean {
    return Array.isArray(m?.uniforms) && m.uniforms.some((u: any) => u?.type === 'samplerCube');
}

/** The serialized form of the parallax test in `usesParallax` (programVariants.ts). */
function marches(m: any): boolean {
    return m?.type === 'pbr' && !!m.textures?.displacementMap && m.uvProjection !== 'triplanar' && !antiTiledJson(m);
}

/**
 * The serialized form of `antiTiled` (programVariants.ts): a box or triplanar projection with Anti-tiling above 0.
 * Its reads are compiled into the `extras` programs only (chunks/uvProjection.wgsl), so it takes them as an extra does.
 */
function antiTiledJson(m: any): boolean {
    return (m?.uvProjection === 'box' || m?.uvProjection === 'triplanar') && Number(m?.uvAntiTiling) > 0;
}

/**
 * The serialized form of `usesExtras` (programVariants.ts): a material EXTRA switched on (graphics/materialExtras.ts
 * writes `extras.<id>.on`). Foliage is not one: it has variants of its own.
 */
function hasExtrasJson(m: any): boolean {
    const extras = m?.extras;
    if (!extras || typeof extras !== 'object') return false;
    return Object.keys(extras).some(id => id !== 'foliage' && extras[id]?.on === true);
}

/** The transparency extras (graphics/materialExtras.ts): forward only, never in the G-buffer. */
const TRANSPARENCY_EXTRAS = new Set(['refraction', 'depthFade', 'fresnelOpacity', 'distanceFade', 'backFacesFirst']);

/** Whether a serialized material has an extra its G-buffer program draws: any but Foliage and the transparency ones. */
function geometryExtrasJson(m: any): boolean {
    const extras = m?.extras;
    if (!extras || typeof extras !== 'object') return false;
    return Object.keys(extras).some(id => id !== 'foliage' && !TRANSPARENCY_EXTRAS.has(id) && extras[id]?.on === true);
}

/** Whether a serialized material has a LIGHTING extra: the deferred lighting pass then draws its extras variant. */
function litExtrasJson(m: any): boolean {
    const extras = m?.extras;
    return !!extras && ['subsurface', 'clearcoat', 'anisotropy', 'iridescence'].some(id => extras[id]?.on === true);
}

/** Whether a serialized material dissolves (its shadow then draws through the cutout program). */
function dissolvesJson(m: any): boolean {
    return m?.extras?.dissolve?.on === true;
}

/**
 * Whether a serialized material casts a Translucent Shadow (graphics/translucentShadow.ts), and whether a
 * refracting solid's caustics come with it: lit, Transparent, Refraction on with a Thickness above 0.
 */
function translucentShadowJson(m: any): { casts: boolean; lens: boolean } {
    const casts = m?.config?.translucentShadow === true && m?.config?.castShadow !== false;
    const r = m?.extras?.refraction;
    const lens = casts && m?.config?.transparent === true && r?.on === true && (r.refractThickness ?? 0.05) > 0;
    return { casts, lens };
}

/** Add the programs one serialized model can draw with: forward and G-buffer, static or skinned. */
function addModel(model: any, use: ProgramUsage, shadows: boolean): void {
    const skinned = !!model?.skin;
    const mats = materialsOf(model);
    const pom = mats.some(marches) ? 'Pom' : '';
    // One submesh with an extra (or anti-tiling) puts the whole model on the extras variants, as usesExtras does at
    // draw time.
    const extras = mats.some(m => hasExtrasJson(m) || antiTiledJson(m)) ? 'Extras' : '';
    const geometryExtras = mats.some(m => geometryExtrasJson(m) || antiTiledJson(m)) ? 'Extras' : '';
    const add = (n: string) => use.names.add(n);
    for (const m of mats) {
        const type: string = typeof m?.type === 'string' ? m.type : 'pbr';
        const cutout = (m?.alphaCutoff ?? 0) > 0 || !!m?.textures?.maskMap || dissolvesJson(m);
        if (m?.terrainMaterial || type === 'terrain') { add('terrain'); add('terrainGeometry'); continue; }
        if (m?.customMaterial || type.startsWith('custom')) {
            // Compiled at runtime from its own source; the stand-ins it falls back to are the PBR pair.
            add(skinned ? 'pbrSkinned' : 'pbr'); add(skinned ? 'pbrGeometrySkinned' : 'pbrGeometry');
            if (declaresCubemap(m)) add('panoramaCube');
            continue;
        }
        const base = FORWARD[type] ?? 'pbr';
        // Forward (transparent, cel, blinn-phong, the forward path, probe captures) and deferred both:
        // which one a material takes depends on runtime state the JSON does not pin down.
        add(base + (skinned ? 'Skinned' : '') + (base === 'pbr' ? pom : ''));
        // The extras variants, beside the plain ones: Studio and a running application switch extras on and off.
        // Basic's are forward only (its transparency extras); a lit model's G-buffer twin only for the others.
        if (extras) {
            add(base + (skinned ? 'Skinned' : '') + (base === 'pbr' ? pom : '') + extras);
            if (base === 'pbr' && geometryExtras) add(`pbrGeometry${skinned ? 'Skinned' : ''}${pom}${geometryExtras}`);
            if (base === 'pbr' && litExtrasJson(m)) add('deferredLightingExtras');
            // Subsurface's screen-space scattering (render/subsurface.ts): the lighting variant that hands it the
            // diffuse light, and its two blurs. Whatever the render settings say: a script can switch it on.
            if (base === 'pbr' && m?.extras?.subsurface?.on === true)
                for (const n of ['deferredLightingSubsurface', 'subsurfaceBlur', 'subsurfaceComposite']) add(n);
        }
        if (base === 'pbr' || base === 'blinn_phong' || base === 'basic') {
            add(`${base}Geometry${skinned ? 'Skinned' : ''}${base === 'pbr' ? pom : ''}`);
            if (!skinned && base !== 'basic') add(`${base}GeometryInstanced${base === 'pbr' ? pom : ''}`);
            // The no-discard twin an opaque PBR material draws with. The plain one above stays: a despawn
            // dissolve needs its discard, and it is the same material.
            if (base === 'pbr' && !pom && !cutout) {
                add(`pbrGeometry${skinned ? 'Skinned' : ''}Opaque`);
                if (!skinned) add('pbrGeometryInstancedOpaque');
            }
        }
        if (shadows) {
            if (base === 'basic') add(cutout ? (skinned ? 'shadowMapBasicSkinnedCutout' : 'shadowMapBasicCutout') : skinned ? 'shadowMapSkinned' : 'shadowMap');
            else add(cutout ? (skinned ? 'shadowMapSkinnedCutout' : 'shadowMapCutout') : skinned ? 'shadowMapSkinned' : 'shadowMap');
            if (!skinned) add(cutout ? 'shadowMapInstancedCutout' : 'shadowMapInstanced');
            const tint = translucentShadowJson(m);
            if (tint.casts) {
                add(base === 'basic' ? (skinned ? 'translucentShadowBasicSkinned' : 'translucentShadowBasic')
                    : skinned ? 'translucentShadowSkinned' : 'translucentShadow');
                if (tint.lens && base !== 'basic') add(skinned ? 'shadowCausticSkinned' : 'shadowCaustic');
            }
        }
        add(skinned ? (base === 'basic' ? 'objectVelocityBasicSkinned' : 'objectVelocitySkinned') : 'objectVelocity');
    }
}

/** Add the simulation and draw programs of one serialized particle system. */
function addParticles(payload: any, use: ProgramUsage): void {
    use.names.add('particleBillboard'); use.names.add('particleMesh'); use.names.add('particleSort');
    let defs;
    try {
        defs = resolveSubEmitters(parseParticleSystem(payload?.system ?? payload ?? {}).emitters);
    } catch {
        use.names.add('particleSim');
        return;
    }
    defs.defs.forEach((def, i) => {
        try {
            const packed = packEmitter(def);
            use.names.add(packed.custom ? 'particleSim' : particleSimProgram(simStripMask(packed.simMask, !!defs.links[i])));
        } catch {
            use.names.add('particleSim');
        }
        // A lit emitter takes the sun's shadow and every point and spot light per pixel: its draw program's lit variant.
        if (def.render.lit) use.names.add(particleDrawProgramName(def.render.mode === 'mesh', true));
    });
}

/** What a foliage layer draws through: a landscape's plants and an Instanced Model's props alike. */
const FOLIAGE_PROGRAMS = ['foliageBillboardInstanced', 'foliageImpostorInstanced', 'blinn_phongGeometryInstanced',
    'pbrGeometryInstanced', 'pbrGeometryInstancedLean', 'shadowMapInstanced', 'shadowMapInstancedCutout',
    'shadowMapImpostorInstanced',
    // Foliage materials on its foliage layers (Material.Foliage): with or without wind,
    // they draw through the foliage variants (variation, weather, interaction).
    'pbrGeometryInstancedFoliage', 'pbrGeometryInstancedLeanFoliage',
    'shadowMapInstancedFoliage', 'shadowMapInstancedCutoutFoliage',
    // Blinn-Phong and Cel foliage (the Foliage extra on those shading models); Cel draws
    // forward. A landscape's prototypes' materials are not in the scene JSON, so these come with any
    // foliage owner.
    'blinn_phongGeometryInstancedFoliage', 'celInstanced', 'celInstancedFoliage'];

/**
 * Accumulate what one serialized subtree uses — a scene root or a template node. `shadows`: whether any
 * light in the application casts them (a scene's lights decide for its models; pass true when unsure).
 */
export function usageFromSceneJson(node: any, use: ProgramUsage, shadows = true): void {
    if (!node || typeof node !== 'object') return;
    const add = (n: string) => use.names.add(n);
    switch (node.type) {
        case 'model': addModel(node.model, use, shadows); break;
        case 'sprite':
        case 'animatedSprite': {
            const type = node.sprite?.material?.type;
            add(FORWARD[type] ?? 'basic');
            if (type === 'pbr' || type === 'blinn_phong') add(`${type}Geometry`);
            // Every sprite can draw through the batched program: an unlit one always, a lit one in a flat 2D
            // frame (Scene.dimension), which has no 3D lights for it. A lit one in 3D takes its own (Sprite.lit).
            add('sprite');
            if (node.sprite?.lit === true) add('spriteLit');
            break;
        }
        case 'landscape':
            add('terrain'); add('terrainGeometry');
            for (const n of FOLIAGE_PROGRAMS) add(n);
            break;
        // Its props draw through the same foliage passes as a landscape's plants (render/foliage.ts).
        case 'instancedModel':
            for (const n of FOLIAGE_PROGRAMS) add(n);
            break;
        // The far cards' wind: built only for an application that has a Wind node, or a Force Field that moves the
        // air (local wind sways the cards on its own).
        case 'wind':
            for (const n of ['foliageBillboardInstancedWind', 'shadowMapInstancedCutoutWind']) add(n);
            break;
        case 'forceField':
            if (node.forceField?.affectsWind === true)
                for (const n of ['foliageBillboardInstancedWind', 'shadowMapInstancedCutoutWind']) add(n);
            break;
        case 'tilemap':
            add('tilemap');
            // A lit layer takes the 2D scene's lights through its own program (TilemapLayerConfig.lit).
            if ((node.tilemap?.layers ?? []).some((l: any) => l?.lit === true)) add('tilemapLit');
            break;
        // A pixel-perfect 2D camera draws its frame at art resolution and scales it up (render/frame2d.ts).
        case 'camera2D': if (node.camera2D?.pixelPerfect !== false) add('pixelUpscale'); break;
        // A Wide Camera joins its picture from the views round it (render/wideView.ts).
        case 'wideCamera': add('wideResolve'); break;
        // A physical camera's lens always has its depth of field, vignetting and sensor noise, and its light meter
        // reads the scene, whatever the render settings (render/physicalView.ts).
        case 'physicalCamera':
            for (const n of ['dofCoc', 'dofGather', 'dofComposite', 'vignette', 'filmGrain', 'exposureMeter']) add(n);
            break;
        case 'parallaxLayer': add('sprite'); break;
        case 'decal': add('decalSurface'); add('decalResolve'); add('decalColor'); break;
        case 'pointCloud': add('pointCloud'); add('pointCloudForward'); add('pointCloudEdl'); break;
        case 'splats': add('splatDraw'); add('splatColor'); break;
        case 'volumeScan': add('volumeScan'); break;
        case 'mapTiles': add('mapTile'); add('mapTileForward'); add('mapTileCover'); add('mapTileComposite'); break;
        case 'line': case 'trail': add('ribbon'); break;
        case 'shape2D': add('ribbon'); if (node.shape2D?.lit === true) add('ribbonLit'); break;
        // Its ghosts and its Flat with edges look draw their edges through these (render/elementEdges.ts).
        case 'elementModel':
            // Its batches draw through the element programs (graphics/elementStates.ts), its edges through the edge pass.
            for (const n of ['pbrGeometryElement', 'pbrElement', 'pbrElementGhost', 'elementEdges', 'elementEdgesPost']) add(n);
            if (shadows) add('shadowMapElement');
            break;
        case 'waterVolume': add('water'); add('waterUnderwater'); add('waterWaveField'); add('waterWaveAdvect'); add('waterWaveStep');
            for (const p of ['Ground', 'Shift', 'Advect', 'Limit', 'Depth', 'Accelerate', 'Waves', 'Surface']) add(`waterFlow${p}`);
            // The spray its running water throws (water/spray/): its three particle systems.
            for (const look of SPRAY_LOOKS) addParticles({ system: sprayLookSystem(look) }, use);
            break;
        case 'fluidVolume': add('fluidVolume'); add('fluidVolumeResolve'); add('fluidVolumeComposite'); break;
        case 'volumetricFog': add('volumetricFogInject'); add('volumetricFogIntegrate'); add('volumetricFogApply');
            // Baked again for the transparents and particles seen through it (render/transparentFog.ts).
            add('transparentFogBuild'); break;
        case 'volumetricClouds':
            for (const n of ['volumetricClouds', 'cloudNoiseBake', 'cloudTemporalResolve', 'cloudUpsample']) add(n);
            break;
        case 'skyAtmosphere': {
            add('skyAtmosphere'); add('skyProject');
            const a = node.atmosphere ?? {};
            if (a.fogEnabled !== false) { add('skyFog'); add('transparentFogBuild'); }
            if (a.godRaysEnabled !== false) add('godRays');
            break;
        }
        // A probe captures its scene as a G-buffer through the scene's own geometry programs, relights it
        // with the deferred pass, prefilters it into the reflection atlas and projects its lighting.
        case 'lightProbe': add('prefilterOct'); add('skyProject'); break;
        case 'giVolume': add('giReduce'); add('giVisibility'); add('giRadiance'); add('giIntegrate'); add('giResolve'); add('giAmbientCube'); add('giRescale'); add('giStateStamp'); break;
        case 'particleSystem': addParticles(node.particleSystem, use); break;
        // Drawn as the one-particle system it stands for (particles/spriteEffectSystem.ts), and the card it casts into
        // the sun's shadow when it casts one (render/shadows.ts, shadowMapCard.wgsl).
        case 'spriteEffect': {
            const effect = parseSpriteEffect(node.spriteEffect?.effect);
            addParticles({ system: spriteEffectSystem(effect) }, use);
            if (shadows && effect.castShadow && effect.spray) add('shadowMapCard');
            break;
        }
        // Rain or snow falls from it: the scene's precipitation runs it as a particle system (Scene.precipitation).
        case 'weather': {
            const w = node.weather ?? {};
            // `mixed` falls as both, so it warms both.
            const kinds: FallingKind[] = w.precipitation === 'mixed' ? ['rain', 'snow']
                : w.precipitation === 'rain' || w.precipitation === 'snow' ? [w.precipitation] : [];
            for (const kind of kinds) {
                const style = { rate: 1, size: 1, speed: 1, sprite: parsePrecipitationSprite(w.precipitationSprite) };
                addParticles({ system: precipitationSystem(kind, style, { wind: [0, 0], density: 1, prewarm: true }) }, use);
            }
            // Rain thickens the air into sheets: the rig's haze is a fog volume (PrecipitationRig.haze).
            if (kinds.includes('rain')) {
                add('volumetricFogInject'); add('volumetricFogIntegrate'); add('volumetricFogApply'); add('transparentFogBuild');
            }
            break;
        }
    }
    // A camera's screen materials are custom materials too, and can sample a cubemap.
    if (Array.isArray(node.screenMaterials) && node.screenMaterials.some(declaresCubemap)) add('panoramaCube');
    for (const child of Array.isArray(node.children) ? node.children : []) usageFromSceneJson(child, use, shadows);
}

/** Whether any light in the subtree casts shadows. */
export function castsShadows(node: any): boolean {
    if (!node || typeof node !== 'object') return false;
    if (node.type === 'light' && node.castShadows) return true;
    return (Array.isArray(node.children) ? node.children : []).some(castsShadows);
}

/**
 * Accumulate what one render-settings object switches on. Applied as the renderer applies it: the
 * quality tier first, explicit keys over it; and anything neither states counts as ON.
 */
export function usageFromRenderSettings(settings: Partial<RenderSettings> | null | undefined, use: ProgramUsage): void {
    const s = settings ?? {};
    const tier = s.quality && s.quality !== 'custom' ? QUALITY_TIERS[s.quality as Exclude<QualityPreset, 'custom'>] : undefined;
    const on = (key: keyof RenderSettings, tierKey?: string): boolean => {
        const v = s[key] ?? (tierKey && tier ? (tier as unknown as Record<string, unknown>)[tierKey] : undefined);
        return v === undefined ? true : !!v;
    };
    const positive = (key: keyof RenderSettings): boolean => {
        const v = s[key];
        return v === undefined || (typeof v === 'number' && v > 0);
    };
    const add = (...names: string[]) => names.forEach(n => use.names.add(n));
    const filter = (s.shadowFilterMode ?? (tier as { shadowFilterMode?: number } | undefined)?.shadowFilterMode ?? 0) === 1 ? 1 : 0;
    use.filters.add(filter);
    if (on('bloomEnabled', 'bloomEnabled')) add('bloom', 'bloomDownsample', 'bloomUpsample');
    if (on('ssaoEnabled', 'ssaoEnabled')) add('ssil', 'ssilTemporal', 'ssilBlur', 'ssilHistory');
    // Reflections trace the same copy of last frame's light SSIL bounces, so they need its program too.
    if (on('ssrEnabled', 'ssrEnabled')) add('ssr', 'ssrResolve', 'ssrTemporal', 'ssilHistory');
    if (on('autoExposureEnabled')) add('exposureMeter');
    if (on('dofEnabled')) add('dofCoc', 'dofGather', 'dofComposite');
    if (positive('lensFlareIntensity')) add('lensFlare', 'lensFlareComposite');
    if (on('localExposureEnabled', 'localExposureEnabled')) add('localExposureLum', 'localExposureDown');
    if (positive('chromaticAberrationStrength')) add('chromaticAberration');
    if (positive('vignetteStrength')) add('vignette');
    if (positive('filmGrainIntensity')) add('filmGrain');
    const taa = on('taaEnabled', 'taaEnabled');
    const blur = on('motionBlurEnabled', 'motionBlurEnabled');
    if (taa) add('taaResolve', 'taaSharpen');
    if (on('fxaaEnabled', 'fxaaEnabled')) add('fxaa');
    if (taa || blur) add('motionBlurVelocity');
    if (blur) add('motionBlurTileMax', 'motionBlurNeighborMax', 'motionBlur');
    // The foliage depth prepass is opt-in and off by default, so only an application that turns it on ships it.
    if (s.foliagePrepass === true)
        add('pbrGeometryInstancedPrepass', 'pbrGeometryInstancedPrepassFoliage',
            'pbrGeometryInstancedLeanOpaque', 'pbrGeometryInstancedLeanOpaqueFoliage');
}

/**
 * The setting, with the value that means on, that switches each script-switchable effect on (render/switchableEffects.ts
 * finds which a script names, by any of its settings).
 */
const EFFECT_ON: Readonly<Record<Exclude<SwitchableEffect, 'shadowFilter'>, [keyof RenderSettings, boolean | number]>> = {
    bloom: ['bloomEnabled', true], ssil: ['ssaoEnabled', true], ssr: ['ssrEnabled', true],
    autoExposure: ['autoExposureEnabled', true], depthOfField: ['dofEnabled', true], taa: ['taaEnabled', true],
    motionBlur: ['motionBlurEnabled', true], fxaa: ['fxaaEnabled', true], lensFlare: ['lensFlareIntensity', 1],
    chromatic: ['chromaticAberrationStrength', 1], vignette: ['vignetteStrength', 1], filmGrain: ['filmGrainIntensity', 1],
};

/** Script-switchable settings with no effect of their own in the sweep, found by their own name. */
const OTHER_SWITCHABLE: Partial<Record<keyof RenderSettings, boolean>> = { localExposureEnabled: true, foliagePrepass: true };

/**
 * Accumulate what the application's scripts can switch on: every effect any of whose render settings their source names
 * (a `App.updateRenderSettings({ dofEnabled: true })` aiming a gun, a `bloomIntensity` raised for a flash). The
 * published settings are only how the application starts; a program a script turns on later would otherwise be missing
 * from the list and link on the spot, a stall, the first time the effect runs. A name is enough to count: the list
 * errs toward including. A script naming `shadowFilterMode` gets both filters' programs.
 */
export function usageFromScriptSources(sources: readonly string[], use: ProgramUsage): void {
    const text = sources.filter(s => typeof s === 'string').join('\n');
    if (!text) return;
    const effects = effectsNamedIn([text]);
    // Everything off but what a script names, so only that is added (an unstated setting counts as ON there).
    const settings: Partial<Record<keyof RenderSettings, unknown>> = {};
    let any = false;
    for (const [effect, [key, on]] of Object.entries(EFFECT_ON) as [SwitchableEffect, [keyof RenderSettings, boolean | number]][]) {
        const hit = effects.has(effect);
        settings[key] = hit ? on : (typeof on === 'number' ? 0 : false);
        any ||= hit;
    }
    for (const [key, on] of Object.entries(OTHER_SWITCHABLE) as [keyof RenderSettings, boolean][]) {
        const hit = new RegExp(`\\b${key}\\b`).test(text);
        settings[key] = hit ? on : false;
        any ||= hit;
    }
    if (any) usageFromRenderSettings(settings as Partial<RenderSettings>, use);
    if (effects.has('shadowFilter')) { use.filters.add(0); use.filters.add(1); }
}

/** Logical names the velocity pass needs only when TAA or motion blur runs. */
const VELOCITY = ['objectVelocity', 'objectVelocitySkinned', 'objectVelocityBasicSkinned'];

/**
 * The physical program list for `use`, in no particular order (the renderer builds in table order).
 * Each filter-dependent name contributes the variant of every filter the settings select, so an application
 * whose scenes disagree on the filter still has both ready.
 */
export function programsFor(use: ProgramUsage): string[] {
    const names = new Set(use.names);
    for (const [name, cls] of Object.entries(PROGRAM_CLASS)) if (cls === 'core') names.add(name);
    if (!names.has('motionBlurVelocity')) for (const v of VELOCITY) names.delete(v);
    const filters = use.filters.size ? [...use.filters] : [0 as ShadowFilter];
    const out = new Set<string>();
    for (const name of names) {
        if (PROGRAM_CLASS[name] === 'editor') continue;
        for (const filter of filters) out.add(physicalFor(name, filter));
    }
    return [...out].sort();
}
