import type { RenderSettings } from './settingsTypes';

// The effects an application can switch on in play (`App.updateRenderSettings`), and which of them a project can use.
//
// A scene's shaders are built before it opens (Renderer.prepareShaders), and an effect off in its settings would
// otherwise compile the first time a script turned it on, a stall in play. So the sweep prepares the switchable
// effects the project can use: those on now, and those its scripts name. One neither on nor named builds when it
// is first switched on (in Studio, from the settings panel), not at every startup.
//
// A setting counts as named when its script source carries any setting of that effect, as a whole word
// (`bloomIntensity` as much as `bloomEnabled`): the renderer runs bloom on its intensity, so a script raising it
// switches bloom on. Erring toward including is the point: an effect named and never used costs one prepared
// pipeline, one missed costs a stall.

/** An effect an application can switch on in play, whose shaders a sweep prepares only when the project can use it. */
export type SwitchableEffect =
    | 'bloom' | 'chromatic' | 'depthOfField' | 'lensFlare' | 'vignette' | 'filmGrain' | 'fxaa'
    | 'motionBlur' | 'taa' | 'ssr' | 'ssil' | 'autoExposure' | 'shadowFilter';

export const SWITCHABLE_EFFECTS: readonly SwitchableEffect[] = [
    'bloom', 'chromatic', 'depthOfField', 'lensFlare', 'vignette', 'filmGrain', 'fxaa',
    'motionBlur', 'taa', 'ssr', 'ssil', 'autoExposure', 'shadowFilter',
];

/**
 * Every render setting of each effect, by name (settingsTypes.ts): a script naming any of them, as a whole word, can
 * switch it on (`bloomIntensity` as much as `bloomEnabled`). Typed against RenderSettings, so a renamed setting
 * fails to compile here instead of quietly dropping out.
 */
const SETTINGS: Readonly<Record<SwitchableEffect, readonly (keyof RenderSettings)[]>> = {
    bloom: ['bloomEnabled', 'bloomIntensity', 'bloomThreshold', 'bloomKnee', 'bloomMode', 'bloomMix', 'bloomMaskEnabled'],
    chromatic: ['chromaticAberrationStrength'],
    depthOfField: ['dofEnabled', 'dofFocusDistance', 'dofFocusRange', 'dofAperture', 'dofMaxBlur', 'dofNearCutoff'],
    lensFlare: ['lensFlareIntensity', 'lensFlareThreshold', 'lensFlareGhosts', 'lensFlareHaloWidth', 'lensDirtTexture',
                'lensDirtIntensity'],
    vignette: ['vignetteStrength', 'vignetteRoundness', 'vignetteSmoothness'],
    filmGrain: ['filmGrainIntensity', 'filmGrainSize', 'filmGrainColored'],
    fxaa: ['fxaaEnabled', 'fxaaQuality', 'fxaaSubpixel', 'fxaaEdgeThreshold'],
    motionBlur: ['motionBlurEnabled', 'motionBlurIntensity', 'motionBlurSamples', 'motionBlurJitter', 'motionBlurMaxLength'],
    taa: ['taaEnabled', 'taaFeedback', 'taaMotionFeedback', 'taaClipStrength', 'taaHistoryFilter', 'taaSharpness'],
    ssr: ['ssrEnabled', 'ssrResolutionScale', 'ssrSteps', 'ssrMaxRoughness', 'ssrMaxDistance', 'ssrThickness'],
    ssil: ['ssaoEnabled', 'ssilEnabled', 'ssilIntensity', 'ssaoRadius', 'ssaoPower', 'ssaoBias', 'ssaoThickness',
           'ssaoSamples', 'ssaoResolutionScale'],
    autoExposure: ['autoExposureEnabled'],
    shadowFilter: ['shadowFilterMode'],
};

const NAMED: Readonly<Record<SwitchableEffect, RegExp>> = Object.fromEntries(
    SWITCHABLE_EFFECTS.map(e => [e, new RegExp(`\\b(?:${SETTINGS[e].join('|')})\\b`)])) as Record<SwitchableEffect, RegExp>;

/** What a quality preset (`quality: 'high'`) can switch on: every effect a tier sets (settingsTypes.ts QualityTier). */
const BY_QUALITY: readonly SwitchableEffect[] = ['bloom', 'fxaa', 'motionBlur', 'taa', 'ssr', 'ssil', 'shadowFilter'];

/** The effects any of `sources` (script text) can switch on. */
export function effectsNamedIn(sources: readonly unknown[]): Set<SwitchableEffect> {
    const text = sources.filter((s): s is string => typeof s === 'string').join('\n');
    const out = new Set<SwitchableEffect>();
    if (!text) return out;
    for (const effect of SWITCHABLE_EFFECTS) if (NAMED[effect].test(text)) out.add(effect);
    if (/\bquality\s*:/.test(text)) for (const effect of BY_QUALITY) out.add(effect);
    return out;
}

/** A program each effect cannot run without: a published program list that has it shipped the effect. */
const EFFECT_PROGRAM: Readonly<Record<Exclude<SwitchableEffect, 'shadowFilter'>, string>> = {
    bloom: 'bloom',
    chromatic: 'chromaticAberration',
    depthOfField: 'dofCoc',
    lensFlare: 'lensFlare',
    vignette: 'vignette',
    filmGrain: 'filmGrain',
    fxaa: 'fxaa',
    motionBlur: 'motionBlur',
    taa: 'taaResolve',
    ssr: 'ssr',
    ssil: 'ssil',
    autoExposure: 'exposureMeter',
};

/**
 * The effects a published application's program list ships (programUsage.ts, built from its settings and scripts): the
 * ones it can switch on. `shadowFilter` when it ships the deferred lighting of both filters.
 */
export function effectsShippedIn(programs: Iterable<string>): Set<SwitchableEffect> {
    const list = [...programs];
    const has = (name: string) => list.some(p => p === name || p.startsWith(name + '~'));
    const out = new Set<SwitchableEffect>();
    for (const [effect, program] of Object.entries(EFFECT_PROGRAM) as [SwitchableEffect, string][])
        if (has(program)) out.add(effect);
    const lighting = list.filter(p => p === 'deferredLighting' || p.startsWith('deferredLighting~'));
    if (lighting.length > 1) out.add('shadowFilter');
    return out;
}
