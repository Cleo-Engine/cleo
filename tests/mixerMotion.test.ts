import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Ducker, duckEnvelope } from '../src/audio/ducking';
import { SnapshotMixer, blendValue } from '../src/audio/snapshots';
import { FakeAudioContext, fake } from './helpers/fakeAudioContext';
import type { DuckRule, SnapshotConfig } from '../src/audio/mixerConfig';

// What moves the mix while an application plays: ducking (a trigger bus's voices turning a target down, attack, hold
// and release) and snapshots (a base crossfaded, overlays stacked). Both pure, then through the live mixer.

const fakeHowler = vi.hoisted(() => ({
    ctx: null as unknown, masterGain: null as unknown, _volume: 1,
    volume(v?: number) { if (typeof v === 'number') this._volume = v; return this._volume; },
}));
vi.mock('howler', () => ({ Howler: fakeHowler, Howl: class {} }));

import { Mixer } from '../src/audio/buses';
import { AudioRecorder, buildAudioSchedule, keyValueAt, setAudioRecorder } from '../src/audio/movieAudio';
import { defaultMixerConfig, parseMixerConfig } from '../src/audio/mixerConfig';

const rule: DuckRule = { id: 'r', enabled: true, trigger: 'voice', target: 'music', amount: -12, threshold: -40, attack: 0.1, hold: 0.2, release: 0.4 };

describe('ducking', () => {
    it('goes down over the attack, holds after the trigger stops, and comes back over the release', () => {
        const d = new Ducker();
        const speak = new Map([['voice', -10]]);
        const quiet = new Map<string, number>();
        let t = 0;
        const run = (levels: Map<string, number>, until: number) => {
            let gain = 1;
            while (t < until - 1e-9) { t += 0.01; gain = d.update([rule], levels, t, 0.01).get('music')!; }
            return 20 * Math.log10(gain);
        };
        expect(run(speak, 0.05)).toBeCloseTo(-6, 5);
        expect(run(speak, 0.5)).toBeCloseTo(-12, 5);
        expect(run(quiet, 0.65)).toBeCloseTo(-12, 5);
        // About half way back (the hold's last frame may fall either side of its end).
        expect(run(quiet, 0.9)).toBeCloseTo(-6, 0);
        expect(run(quiet, 1.2)).toBeCloseTo(0, 5);
    });

    it('ignores a trigger under its threshold and takes the deepest of two rules on one target', () => {
        const d = new Ducker();
        const soft = new Map([['voice', -50], ['sfx', -5]]);
        const rules = [rule, { ...rule, id: 'r2', trigger: 'sfx', amount: -3, attack: 0 }];
        const gains = d.update(rules, soft, 1, 1);
        expect(20 * Math.log10(gains.get('music')!)).toBeCloseTo(-3, 6);
        const both = d.update(rules, new Map([['voice', -10], ['sfx', -5]]), 2, 1);
        expect(20 * Math.log10(both.get('music')!)).toBeCloseTo(-12, 6);
    });

    it('draws the envelope it plays', () => {
        expect(duckEnvelope(rule, 1, 0.05)).toBeCloseTo(-6, 9);
        expect(duckEnvelope(rule, 1, 1.1)).toBe(-12);
        expect(duckEnvelope(rule, 1, 1.4)).toBeCloseTo(-6, 9);
        expect(duckEnvelope(rule, 1, 3)).toBe(0);
    });
});

const snaps: SnapshotConfig[] = [
    { id: 'combat', name: 'Combat', fade: 1, values: { 'bus.music.volume': -12, 'bus.sfx.fx.eq-1.lowFrequency': 1000 } },
    { id: 'quiet', name: 'Quiet', fade: 1, values: { 'bus.music.volume': -24, 'bus.ui.muted': true } },
    { id: 'water', name: 'Water', fade: 0, values: { 'bus.music.volume': -40 } },
];
const live = new Map<string, number | boolean>([['bus.music.volume', 0], ['bus.sfx.fx.eq-1.lowFrequency', 100], ['bus.ui.muted', false]]);

describe('snapshots', () => {
    it('blend levels linearly, frequencies in log space, and flip a mute half way', () => {
        expect(blendValue('bus.music.volume', 0, -12, 0.25)).toBe(-3);
        expect(blendValue('bus.sfx.fx.eq-1.lowFrequency', 100, 10000, 0.5)).toBeCloseTo(1000, 6);
        expect(blendValue('bus.ui.muted', false, true, 0.49)).toBe(false);
        expect(blendValue('bus.ui.muted', false, true, 0.5)).toBe(true);
    });

    it('crossfade one base into another without passing through the live mix', () => {
        const m = new SnapshotMixer();
        m.setBase('combat', 0);
        expect(m.values(snaps, live).get('bus.music.volume')).toBe(-12);
        m.setBase('quiet', 1);
        m.advance(0.5);
        // Half combat, half quiet: -18, never the live 0 in between.
        expect(m.values(snaps, live).get('bus.music.volume')).toBeCloseTo(-18, 9);
        m.advance(0.5);
        expect(m.base).toBe('quiet');
        expect(m.values(snaps, live).get('bus.music.volume')).toBe(-24);
        expect(m.values(snaps, live).get('bus.ui.muted')).toBe(true);
        m.setBase(null, 1);
        m.advance(1);
        expect(m.active).toBe(false);
    });

    it("lays overlays over the base at their intensity, in the project's order", () => {
        const m = new SnapshotMixer();
        m.setBase('combat', 0);
        m.setOverlay('water', 0.5, 0);
        expect(m.values(snaps, live).get('bus.music.volume')).toBeCloseTo(-26, 9);
        m.setOverlay('water', 0, 1);
        m.advance(0.5);
        expect(m.overlays()[0].intensity).toBeCloseTo(0.25, 9);
        m.advance(0.5);
        expect(m.overlays()).toEqual([]);
    });
});

describe('the live mixer, moving', () => {
    let ctx: FakeAudioContext;
    beforeEach(() => {
        ctx = new FakeAudioContext();
        fakeHowler.ctx = ctx;
        fakeHowler.masterGain = ctx.createGain();
        setAudioRecorder(null);
    });
    const config = () => parseMixerConfig({
        ...defaultMixerConfig(),
        buses: [...defaultMixerConfig().buses.filter(b => b.id !== 'sfx'), { id: 'sfx', effects: [{ kind: 'eq', id: 'eq-1' }] }],
        snapshots: snaps,
    });

    it("ducks music while voice speaks, from the voices' levels, and lets it back", () => {
        const mixer = new Mixer();
        mixer.configure(config());
        mixer.inputFor('music');
        let t = 0;
        for (let i = 0; i < 40; i++) { t += 0.02; mixer.frame(t, 0.02, new Map([['voice', 0.5]])); }
        expect(20 * Math.log10(mixer.duckGain('music'))).toBeCloseTo(-9, 5);
        const duck = fake(mixer.graph!.bus('music')!.duck).params.gain;
        expect(duck.events.some(e => e.type === 'target')).toBe(true);
        for (let i = 0; i < 80; i++) { t += 0.02; mixer.frame(t, 0.02, new Map()); }
        expect(mixer.duckGain('music')).toBe(1);
    });

    it('moves the graph through a snapshot crossfade, and back at reset', () => {
        const mixer = new Mixer();
        mixer.configure(config());
        mixer.inputFor('music');
        mixer.snapshot('Combat', 1);
        let t = 0;
        for (let i = 0; i < 25; i++) { t += 0.02; mixer.frame(t, 0.02); }
        expect(mixer.effectiveVolume('music')).toBeCloseTo(-6, 6);
        expect(mixer.volume('music')).toBe(0);
        for (let i = 0; i < 30; i++) { t += 0.02; mixer.frame(t, 0.02); }
        expect(mixer.effectiveVolume('music')).toBeCloseTo(-12, 6);
        const lowShelf = [...fake(mixer.graph!.bus('sfx')!.rack.input).outputs][0] as ReturnType<FakeAudioContext['createBiquadFilter']>;
        expect(lowShelf.params.frequency.base).toBeCloseTo(1000, 6);
        mixer.resetToConfig();
        expect(mixer.effectiveVolume('music')).toBe(0);
        expect(lowShelf.params.frequency.base).toBeCloseTo(200, 6);
    });

    it("records the duck and a snapshot's insert changes into a movie", () => {
        const mixer = new Mixer();
        mixer.configure(config());
        mixer.inputFor('music');
        const clock = { t: 0 };
        const recorder = new AudioRecorder(() => clock.t, mixer.liveConfig(), 1);
        setAudioRecorder(recorder);
        mixer.beginRecording();
        mixer.snapshot('combat', 0);
        for (let i = 0; i < 30; i++) { clock.t += 0.02; mixer.frame(clock.t, 0.02, new Map([['voice', 0.5]])); }
        const log = recorder.finish(1);
        setAudioRecorder(null);
        const schedule = buildAudioSchedule(log);
        expect(20 * Math.log10(keyValueAt(schedule.params['duck:music'], 0.6, 1))).toBeLessThan(-8);
        expect(schedule.fx.length).toBeGreaterThan(0);
        expect((schedule.fx[0].effects[0] as { lowFrequency: number }).lowFrequency).toBeCloseTo(1000, 6);
    });
});
