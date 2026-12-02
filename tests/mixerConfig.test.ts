import { describe, it, expect } from 'vitest';
import {
    defaultMixerConfig, parseMixerConfig, soloMuted, routeOf, chainOf, dbToGain, gainToDb, mixerParamValues,
    mixerShapeOf, withEffectIds, VOLUME_MIN_DB,
} from '../src/audio/mixerConfig';
import { parseAudioProjectSettings, isDefaultAudioProjectSettings, defaultAudioProjectSettings } from '../src/audio/audioProjectSettings';
import { defaultEffect } from '../src/audio/soundSettings';

// The project's mixer as data. A project with no mixer must sound exactly as it did with the four fixed buses, and
// nothing a file says may build a graph with a loop or a bus that never reaches master.

describe('the default mixer', () => {
    it('reproduces the four fixed buses at unity into master, and adds only what is silent until used', () => {
        const config = defaultMixerConfig();
        const ids = config.buses.map(b => b.id);
        expect(ids).toEqual(['master', 'music', 'sfx', 'ui', 'voice', 'environment']);
        for (const id of ['music', 'sfx', 'ui']) {
            const bus = config.buses.find(b => b.id === id)!;
            expect(bus.volume).toBe(0);
            expect(bus.output).toBe('master');
            expect(bus.effects).toEqual([]);
        }
        const values = mixerParamValues(config);
        for (const id of ids) expect(values[`level:${id}`]).toBe(1);
        expect(config.buses.find(b => b.id === 'environment')).toMatchObject({ kind: 'aux', role: 'environment' });
        expect(config.ducking[0]).toMatchObject({ trigger: 'voice', target: 'music' });
    });

    it('is what a project without a mixer, or with junk, reads as', () => {
        for (const raw of [undefined, null, 3, 'x', {}]) expect(parseMixerConfig(raw)).toEqual(defaultMixerConfig());
        expect(parseMixerConfig(defaultMixerConfig())).toEqual(defaultMixerConfig());
    });
});

describe('parseMixerConfig', () => {
    it('keeps a project bus, adds a missing built-in, and drops a bad or repeated id', () => {
        const config = parseMixerConfig({ buses: [
            { id: 'ambience', volume: -6, output: 'sfx' },
            { id: 'music', volume: -3 },
            { id: 'Bad Id' },
            { id: 'ambience', volume: 3 },
        ] });
        const ids = config.buses.map(b => b.id);
        expect(ids[0]).toBe('master');
        expect(ids).toEqual(expect.arrayContaining(['master', 'ambience', 'music', 'sfx', 'ui']));
        expect(ids.filter(id => id === 'ambience')).toHaveLength(1);
        expect(config.buses.find(b => b.id === 'ambience')).toMatchObject({ volume: -6, output: 'sfx', name: 'Ambience' });
    });

    it('sends an output that is missing, itself, or part of a loop to master', () => {
        const config = parseMixerConfig({ buses: [
            { id: 'a', output: 'b' }, { id: 'b', output: 'a' }, { id: 'c', output: 'c' }, { id: 'd', output: 'nowhere' },
        ] });
        for (const id of ['c', 'd']) expect(config.buses.find(b => b.id === id)!.output).toBe('master');
        for (const bus of config.buses) expect(chainOf(config, bus.id).at(-1)!.id).toBe('master');
    });

    it('keeps a send only to an aux, and never one that closes a loop', () => {
        const config = parseMixerConfig({ buses: [
            { id: 'verb', kind: 'aux', sends: [{ to: 'echo', level: -6 }] },
            { id: 'echo', kind: 'aux', sends: [{ to: 'verb', level: -6 }] },
            { id: 'sfx', sends: [{ to: 'verb', level: -3, pre: true }, { to: 'music', level: 0 }] },
        ] });
        const verb = config.buses.find(b => b.id === 'verb')!;
        const echo = config.buses.find(b => b.id === 'echo')!;
        expect(verb.sends.length + echo.sends.length).toBe(1);
        expect(config.buses.find(b => b.id === 'sfx')!.sends).toEqual([{ to: 'verb', level: -3, pre: true }]);
    });

    it('never makes a built-in an aux, and lets only one aux be the environment', () => {
        const config = parseMixerConfig({ buses: [
            { id: 'music', kind: 'aux' },
            { id: 'env-a', kind: 'aux', role: 'environment' },
            { id: 'env-b', kind: 'aux', role: 'environment' },
        ] });
        expect(config.buses.find(b => b.id === 'music')!.kind).toBe('bus');
        expect(config.buses.filter(b => b.role === 'environment')).toHaveLength(1);
    });

    it('drops a ducking rule over a bus that is not there, and keeps an explicit empty list', () => {
        const config = parseMixerConfig({ buses: [], ducking: [
            { id: 'r1', trigger: 'sfx', target: 'music', amount: -100 },
            { id: 'r2', trigger: 'nope', target: 'music' },
        ] });
        expect(config.ducking.map(r => r.id)).toEqual(['r1']);
        expect(config.ducking[0].amount).toBe(-60);
        expect(parseMixerConfig({ buses: [], ducking: [] }).ducking).toEqual([]);
    });

    it('keeps only well-formed snapshot paths with values of the right type', () => {
        const config = parseMixerConfig({ buses: [], snapshots: [{ id: 'combat', values: {
            'bus.music.volume': -6, 'bus.music.muted': true, 'bus.sfx.send.environment': -12, 'bus.sfx.fx.eq-1.low': 3,
            'bus.music.muted.x': true, 'bus.ui.volume': 'loud', 'bus.ui.muted': 1, 'nonsense': 1,
        } }] });
        expect(config.snapshots[0].values).toEqual({
            'bus.music.volume': -6, 'bus.music.muted': true, 'bus.sfx.send.environment': -12, 'bus.sfx.fx.eq-1.low': 3,
        });
    });

    it('gives every bus insert a stable id, keeping the ones it has', () => {
        const effects = withEffectIds([{ ...defaultEffect('eq'), id: 'tone' }, defaultEffect('eq'), defaultEffect('filter')]);
        expect(effects.map(e => e.id)).toEqual(['tone', 'eq-1', 'filter-1']);
        expect(withEffectIds(effects).map(e => e.id)).toEqual(['tone', 'eq-1', 'filter-1']);
        const parsed = parseMixerConfig({ buses: [{ id: 'music', effects: [defaultEffect('compressor')] }] });
        expect(parsed.buses.find(b => b.id === 'music')!.effects[0].id).toBe('compressor-1');
    });
});

describe('reading a mixer', () => {
    it('routes a bus the mixer has no such bus for, or an aux, to sfx', () => {
        const config = defaultMixerConfig();
        expect(routeOf(config, 'music')).toBe('music');
        expect(routeOf(config, 'gone')).toBe('sfx');
        expect(routeOf(config, 'environment')).toBe('sfx');
    });

    it('solos in place: a soloed bus, what it feeds and what feeds it stay open', () => {
        const config = parseMixerConfig({ buses: [
            { id: 'master' }, { id: 'music' }, { id: 'sfx', sends: [{ to: 'environment', level: 0 }] },
            { id: 'ui' }, { id: 'steps', output: 'sfx' }, { id: 'environment', kind: 'aux', role: 'environment' },
        ] });
        expect([...soloMuted(config, new Set())]).toEqual([]);
        const muted = soloMuted(config, new Set(['sfx']));
        expect([...muted].sort()).toEqual(['music', 'ui']);
        expect([...soloMuted(config, new Set(['steps']))].sort()).toEqual(['music', 'ui']);
    });

    it('changes shape only for what rewires', () => {
        const a = defaultMixerConfig();
        const b = structuredClone(a);
        b.buses[1].volume = -12;
        b.buses[1].muted = true;
        expect(mixerShapeOf(b)).toBe(mixerShapeOf(a));
        b.buses[1].output = 'sfx';
        expect(mixerShapeOf(b)).not.toBe(mixerShapeOf(a));
    });

    it('converts dB and gain, with the floor as silence', () => {
        expect(dbToGain(0)).toBe(1);
        expect(dbToGain(VOLUME_MIN_DB)).toBe(0);
        expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
        expect(gainToDb(0)).toBe(VOLUME_MIN_DB);
        expect(gainToDb(0.5)).toBeCloseTo(-6.02, 2);
    });
});

describe('the project audio settings', () => {
    it('read a missing file as the defaults, which write nothing', () => {
        expect(parseAudioProjectSettings(undefined)).toEqual(defaultAudioProjectSettings());
        expect(isDefaultAudioProjectSettings(defaultAudioProjectSettings())).toBe(true);
        const changed = defaultAudioProjectSettings();
        changed.mixer.buses[1].volume = -3;
        expect(isDefaultAudioProjectSettings(changed)).toBe(false);
    });

    it('clamp the spatial budget', () => {
        const s = parseAudioProjectSettings({ spatial: { maxHrtfVoices: 1000, occlusionRaysPerFrame: -3 } });
        expect(s.spatial).toEqual({ maxHrtfVoices: 128, occlusionRaysPerFrame: 0 });
    });
});
