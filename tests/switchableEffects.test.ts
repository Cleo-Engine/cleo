import { describe, it, expect } from 'vitest';
import { effectsNamedIn, effectsShippedIn } from '../src/graphics/render/switchableEffects';
import { createProgramUsage, usageFromScriptSources, programsFor } from '../src/graphics/programUsage';

// Which effects a project can switch on in play: what a scene's shader sweep prepares beside what is on, so an
// effect neither on nor named builds when it is first switched on rather than at every startup.

describe('the effects scripts can switch on', () => {
    it('counts an effect named by any of its settings, not only its switch', () => {
        expect([...effectsNamedIn(['Game.updateRenderSettings({ bloomIntensity: 2 })'])]).toEqual(['bloom']);
        expect([...effectsNamedIn(['renderer.dofEnabled = aiming'])]).toEqual(['depthOfField']);
        expect([...effectsNamedIn(['settings.vignetteStrength = 0.4; settings.ssaoRadius = 1'])].sort())
            .toEqual(['ssil', 'vignette']);
    });

    it('takes a name as a whole word', () => {
        expect(effectsNamedIn(['const ssrEnabledButton = 1; const myBloomIntensity = 2']).size).toBe(0);
        expect(effectsNamedIn([]).size).toBe(0);
        expect(effectsNamedIn([42, null, undefined]).size).toBe(0);
    });

    it('counts a quality preset as everything a tier can switch on, and the shadow filter by its setting', () => {
        const preset = effectsNamedIn(["Game.updateRenderSettings({ quality: 'high' })"]);
        for (const e of ['bloom', 'fxaa', 'motionBlur', 'taa', 'ssr', 'ssil', 'shadowFilter'] as const) expect(preset.has(e)).toBe(true);
        expect(preset.has('depthOfField')).toBe(false);
        expect([...effectsNamedIn(['renderer.shadowFilterMode = 1'])]).toEqual(['shadowFilter']);
    });
});

describe('the effects a published program list ships', () => {
    it('reads each effect off a program it cannot run without, variants included', () => {
        const shipped = effectsShippedIn(['bloom', 'bloomDownsample', 'dofCoc', 'taaResolve', 'exposureMeter', 'ssil',
                                          'deferredLighting~pcf', 'pbr~pcf']);
        expect([...shipped].sort()).toEqual(['autoExposure', 'bloom', 'depthOfField', 'ssil', 'taa']);
        expect(effectsShippedIn(['deferredLighting~pcf', 'deferredLighting~poisson']).has('shadowFilter')).toBe(true);
    });
});

describe('a published list from what scripts name', () => {
    it('ships bloom for a script that only raises its intensity', () => {
        const use = createProgramUsage();
        usageFromScriptSources(['Game.updateRenderSettings({ bloomIntensity: 3 })'], use);
        expect(programsFor(use)).toEqual(expect.arrayContaining(['bloom', 'bloomDownsample', 'bloomUpsample']));
        expect(programsFor(use)).not.toContain('dofGather');
    });

    it('still finds the settings with no effect of their own by their name', () => {
        const use = createProgramUsage();
        usageFromScriptSources(['Game.updateRenderSettings({ localExposureEnabled: true })'], use);
        expect(programsFor(use)).toEqual(expect.arrayContaining(['localExposureLum', 'localExposureDown']));
    });
});
