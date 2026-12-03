import { describe, it, expect } from 'vitest';
import { vec3 } from 'gl-matrix';
import {
    blendEnvironments, decayStep, decayStepWithHysteresis, environmentOf, parseEnvironmentSetting, reverbPreset, stepDecay,
    DECAY_STEPS, ENVIRONMENT_NONE,
} from '../src/audio/reverbPresets';
import { Environment, ENVIRONMENT_CROSSFADE } from '../src/audio/environment';
import { occlusionCutoff, occlusionGain, pickOcclusionTests } from '../src/audio/occlusion';
import { ReverbZoneNode } from '../src/core/scene/nodes/reverbZoneNode';
import { AudioRecorder, buildAudioSchedule, keyValueAt } from '../src/audio/movieAudio';
import { defaultMixerConfig } from '../src/audio/mixerConfig';
import { FakeAudioContext, fake } from './helpers/fakeAudioContext';

// The sense of a place: the reverb of where the listener stands (reverb zones over the project's environment, played
// by the environment aux), and sounds muffled through walls (occlusion). What blends, what swaps impulses without a
// click, which emitters a frame's rays go to, and what a movie hears.

describe('reverb presets and blending', () => {
    it('reads a setting from anything, a custom one with params of its own', () => {
        expect(parseEnvironmentSetting(undefined)).toEqual({ preset: 'none' });
        expect(parseEnvironmentSetting({ preset: 'hall' })).toEqual({ preset: 'hall' });
        expect(parseEnvironmentSetting({ preset: 'nope' })).toEqual({ preset: 'none' });
        const custom = parseEnvironmentSetting({ preset: 'custom', params: { decay: 99, wet: -6 } });
        expect(custom.params!.decay).toBe(12);
        expect(environmentOf(custom).wet).toBe(-6);
        expect(environmentOf({ preset: 'cave' })).toEqual(reverbPreset('cave')!.params);
    });

    it('blends a zone in by its weight: decay in octaves, level by gain, so its edge fades rather than drops', () => {
        const hall = reverbPreset('hall')!.params;
        const full = blendEnvironments(ENVIRONMENT_NONE, [{ params: hall, weight: 1 }]);
        for (const k of ['decay', 'preDelay', 'damping', 'wet'] as const) expect(full[k]).toBeCloseTo(hall[k], 6);
        expect(blendEnvironments(ENVIRONMENT_NONE, [{ params: hall, weight: 0 }])).toEqual(ENVIRONMENT_NONE);
        const half = blendEnvironments(ENVIRONMENT_NONE, [{ params: hall, weight: 0.5 }]);
        expect(half.decay).toBeCloseTo(Math.sqrt(ENVIRONMENT_NONE.decay * hall.decay), 9);
        // Half the hall's gain: 6 dB under it, not half way in dB to -80.
        expect(half.wet).toBeCloseTo(hall.wet - 6.02, 1);
    });

    it('cuts the decay into steps, and only moves a step with a margin past its edge', () => {
        expect(decayStep(0.1)).toBe(0);
        expect(decayStep(12)).toBe(DECAY_STEPS - 1);
        expect(stepDecay(decayStep(2))).toBeCloseTo(2, 0);
        const s = decayStep(2);
        const edge = Math.sqrt(stepDecay(s) * stepDecay(s + 1));
        expect(decayStepWithHysteresis(edge * 1.01, s)).toBe(s);
        expect(decayStepWithHysteresis(stepDecay(s + 1), s)).toBe(s + 1);
    });
});

describe('the environment stage', () => {
    it('loads an impulse at once the first time, then crossfades to a new one, never during a crossfade', () => {
        const ctx = new FakeAudioContext();
        const env = new Environment(ctx.asContext);
        const conv = ctx.nodes.filter(n => n.kind === 'convolver');
        const gains = ctx.nodes.filter(n => n.kind === 'gain');
        env.setParams(reverbPreset('room')!.params);
        expect(conv[0].buffer).not.toBeNull();
        expect(conv[1].buffer).toBeNull();
        const step = env.step;
        env.setParams(reverbPreset('cathedral')!.params);
        expect(env.step).not.toBe(step);
        expect(conv[1].buffer).not.toBeNull();
        // Gain A (the first convolver's) ramps out, B in, over the crossfade.
        const gainA = gains[1], gainB = gains[2];
        ctx.currentTime = ENVIRONMENT_CROSSFADE;
        expect(gainA.params.gain.value).toBeCloseTo(0, 6);
        expect(gainB.params.gain.value).toBeCloseTo(1, 6);
        ctx.currentTime = ENVIRONMENT_CROSSFADE * 0.5;
        const mid = env.step;
        env.setParams(reverbPreset('room')!.params);
        expect(env.step).toBe(mid);
    });

    it('is silent at the floor and reaches the bus through the stage', () => {
        const ctx = new FakeAudioContext();
        const env = new Environment(ctx.asContext);
        env.setParams(ENVIRONMENT_NONE, 0);
        const wet = ctx.nodes.filter(n => n.kind === 'gain').find(n => [...n.outputs].includes(fake(env.output)))!;
        expect(wet.params.gain.value).toBe(0);
        expect(ctx.reaches(fake(env.input), fake(env.output))).toBe(true);
    });
});

describe('reverb zones', () => {
    it('weigh the listener by the box, feathered at the faces', () => {
        const zone = new ReverbZoneNode('Cave', { size: [10, 4, 10], blendDistance: 2, preset: 'cave' });
        zone.updateTransforms();
        expect(zone.weightAt(vec3.fromValues(0, 0, 0))).toBe(1);
        expect(zone.weightAt(vec3.fromValues(4, 0, 0))).toBeGreaterThan(0);
        expect(zone.weightAt(vec3.fromValues(4, 0, 0))).toBeLessThan(1);
        expect(zone.weightAt(vec3.fromValues(20, 0, 0))).toBe(0);
        zone.enabled = false;
        expect(zone.weightAt(vec3.fromValues(0, 0, 0))).toBe(0);
    });

    it('become custom when a param moves, and keep it through a save', async () => {
        const zone = new ReverbZoneNode('Hall', { preset: 'hall', snapshot: 'Indoors' });
        expect(zone.environment).toEqual(reverbPreset('hall')!.params);
        zone.decay = 4;
        expect(zone.preset).toBe('custom');
        const json = await zone.serialize();
        expect(json.reverbZone.params.decay).toBe(4);
        const back = new ReverbZoneNode(json.name, json.reverbZone);
        expect(back.preset).toBe('custom');
        expect(back.decay).toBe(4);
        expect(back.snapshot).toBe('Indoors');
        back.preset = 'room';
        expect(back.environment).toEqual(reverbPreset('room')!.params);
    });
});

describe('occlusion', () => {
    it('spends the frame budget on the emitters tested longest ago, nearer first, never the silent ones', () => {
        const cands = [
            { id: 'a', distance: 5, audible: true, lastTest: 1.0 },
            { id: 'b', distance: 50, audible: true, lastTest: -Infinity },
            { id: 'c', distance: 2, audible: true, lastTest: -Infinity },
            { id: 'd', distance: 1, audible: false, lastTest: -Infinity },
            { id: 'e', distance: 1, audible: true, lastTest: 1.95 },
        ];
        expect(pickOcclusionTests(cands, 2, 2)).toEqual(['c', 'b']);
        expect(pickOcclusionTests(cands, 2, 8)).toEqual(['c', 'b', 'a']);
        expect(pickOcclusionTests(cands, 2, 0)).toEqual([]);
    });

    it('muffles in octaves and lowers by its dB', () => {
        expect(occlusionCutoff(0, 900)).toBeCloseTo(20000, 6);
        expect(occlusionCutoff(1, 900)).toBeCloseTo(900, 6);
        expect(occlusionCutoff(0.5, 900)).toBeCloseTo(Math.sqrt(20000 * 900), 6);
        expect(occlusionGain(1, -10)).toBeCloseTo(Math.pow(10, -0.5), 9);
        expect(occlusionGain(0, -10)).toBe(1);
    });
});

describe('a movie hears the place', () => {
    it('records the environment it started in and each change, and a voice muffled through a wall', () => {
        const clock = { t: 0 };
        const rec = new AudioRecorder(() => clock.t, defaultMixerConfig(), 1, reverbPreset('room')!.params);
        clock.t = 1;
        rec.env(reverbPreset('cave')!.params);
        const sound = { id: 's', duration: 10, settings: { volume: 1, rate: 1, pan: 0, loop: false, loopStart: 0, loopEnd: 0, fadeIn: 0, fadeOut: 0, bus: 'sfx', preload: true, effects: [] }, source: { bytes: new Uint8Array(4), mime: 'audio/wav' } };
        const v = rec.play(sound as never);
        clock.t = 2;
        rec.setOcclusion(v, 900, 0.3, 0.08);
        const schedule = buildAudioSchedule(rec.finish(5));
        expect(schedule.environment).toEqual(reverbPreset('room')!.params);
        expect(schedule.env).toEqual([{ t: 1, params: reverbPreset('cave')!.params }]);
        const occ = schedule.voices[0].occlusion!;
        expect(keyValueAt(occ.cutoff, 1.5, 0)).toBe(20000);
        expect(keyValueAt(occ.cutoff, 3, 0)).toBeCloseTo(900, 0);
        expect(keyValueAt(occ.gain, 3, 1)).toBeCloseTo(0.3, 3);
    });
});
