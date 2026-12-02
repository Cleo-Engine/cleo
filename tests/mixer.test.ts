import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FakeAudioContext, fake } from './helpers/fakeAudioContext';

// The live mixer on howler's context (faked here). It keeps what a script set until the authored mixer changes that
// same value, routes a sample on a bus it lacks to sfx, rewires listeners when buses come and go, and logs its moves
// into a recording movie without the editor's solo.

const fakeHowler = vi.hoisted(() => ({
    ctx: null as unknown,
    masterGain: null as unknown,
    _volume: 1,
    volume(v?: number) { if (typeof v === 'number') this._volume = v; return this._volume; },
}));
vi.mock('howler', () => ({ Howler: fakeHowler, Howl: class {} }));

import { Mixer } from '../src/audio/buses';
import { AudioRecorder, setAudioRecorder } from '../src/audio/movieAudio';
import { defaultMixerConfig, parseMixerConfig } from '../src/audio/mixerConfig';

let ctx: FakeAudioContext;
beforeEach(() => {
    ctx = new FakeAudioContext();
    fakeHowler.ctx = ctx;
    fakeHowler.masterGain = ctx.createGain();
    fakeHowler._volume = 1;
    setAudioRecorder(null);
});

function levelOf(mixer: Mixer, bus: string): number {
    return fake(mixer.graph!.bus(bus)!.level).params.gain.valueAt(10);
}

describe('the live mixer', () => {
    it('keeps a value a script set until the authored mixer changes that value', () => {
        const mixer = new Mixer();
        mixer.configure(defaultMixerConfig());
        mixer.setVolume('music', -12);
        mixer.setVolume('sfx', -6);
        const edited = defaultMixerConfig();
        edited.buses.find(b => b.id === 'sfx')!.volume = -3;
        mixer.configure(edited);
        expect(mixer.volume('music')).toBe(-12);
        expect(mixer.volume('sfx')).toBe(-3);
        mixer.resetToConfig();
        expect(mixer.volume('music')).toBe(0);
    });

    it('routes a bus it does not have to sfx, once warned', () => {
        const mixer = new Mixer();
        expect(mixer.inputFor('nowhere')).toBe(mixer.inputFor('sfx'));
        expect(mixer.routeOf('nowhere')).toBe('sfx');
        expect(mixer.inputFor('music')).not.toBe(mixer.inputFor('sfx'));
    });

    it('ends master at howler\'s master gain, which is the output volume', () => {
        const mixer = new Mixer();
        const master = fake(mixer.inputFor('master'));
        expect(ctx.reaches(fake(mixer.inputFor('music')), fakeHowler.masterGain as never)).toBe(true);
        expect(ctx.reaches(master, fakeHowler.masterGain as never)).toBe(true);
        mixer.setVolume('master', -6);
        expect(levelOf(mixer, 'master')).toBeCloseTo(0.501, 3);
        expect(mixer.masterVolume).toBe(1);
        mixer.masterVolume = 0.5;
        expect(mixer.masterVolume).toBe(0.5);
        expect(levelOf(mixer, 'master')).toBeCloseTo(0.501, 3);
    });

    it('tells its listeners when buses are added or removed, not when a fader moves', () => {
        const mixer = new Mixer();
        mixer.inputFor('sfx');
        const calls: number[] = [];
        mixer.onRoutesChanged(() => calls.push(1));
        const louder = defaultMixerConfig();
        louder.buses[1].volume = 3;
        mixer.configure(louder);
        expect(calls).toHaveLength(0);
        mixer.configure(parseMixerConfig({ buses: [...defaultMixerConfig().buses, { id: 'ambience' }] }));
        expect(calls).toHaveLength(1);
        expect(mixer.inputFor('ambience')).not.toBe(mixer.inputFor('sfx'));
    });

    it('solos in place and lets go', () => {
        const mixer = new Mixer();
        mixer.inputFor('sfx');
        mixer.setSolo('sfx', true);
        expect(levelOf(mixer, 'music')).toBe(0);
        expect(levelOf(mixer, 'sfx')).toBe(1);
        expect(levelOf(mixer, 'master')).toBe(1);
        expect(mixer.soloMutedBy('music')).toBe(true);
        mixer.setSolo('sfx', false);
        expect(levelOf(mixer, 'music')).toBe(1);
    });

    it('multiplies faders and mutes down to master for a voice with no Web Audio', () => {
        fakeHowler.ctx = null;
        const mixer = new Mixer();
        mixer.configure(parseMixerConfig({ buses: [{ id: 'steps', output: 'sfx', volume: -6 }, { id: 'sfx', volume: -6 }] }));
        expect(mixer.fallbackGain('steps')).toBeCloseTo(0.251, 3);
        mixer.setMuted('sfx', true);
        expect(mixer.fallbackGain('steps')).toBe(0);
    });

    it('logs its moves into a recording movie, without the solo', () => {
        const mixer = new Mixer();
        mixer.inputFor('sfx');
        const clock = { t: 0 };
        const recorder = new AudioRecorder(() => clock.t, mixer.liveConfig(), 1);
        setAudioRecorder(recorder);
        mixer.beginRecording();
        clock.t = 1;
        mixer.setVolume('music', -6, 2);
        mixer.setSolo('sfx', true);
        mixer.setVolume('music', -6);
        const log = recorder.finish(4);
        setAudioRecorder(null);
        const params = log.ops.filter(op => op.op === 'param');
        expect(params).toHaveLength(1);
        expect(params[0]).toMatchObject({ t: 1, key: 'level:music', tau: 2 / 4.6 });
        expect((params[0] as { v: number }).v).toBeCloseTo(0.501, 3);
    });
});
