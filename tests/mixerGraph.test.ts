import { describe, it, expect } from 'vitest';
import { MixerGraph, moveParam } from '../src/audio/mixerGraph';
import { defaultMixerConfig, mixerParamValues, parseMixerConfig } from '../src/audio/mixerConfig';
import { defaultEffect } from '../src/audio/soundSettings';
import { FakeAudioContext, fake } from './helpers/fakeAudioContext';

// The one graph builder the live mixer and the movie's mixdown share. Every bus must reach the output THROUGH master
// (a movie once skipped the master bus), a bus's input must survive every edit but its deletion, and values must move
// without being written outright under a sounding note.

function build(raw: unknown = defaultMixerConfig()) {
    const ctx = new FakeAudioContext();
    const out = ctx.createGain();
    const graph = new MixerGraph(ctx.asContext, out as unknown as AudioNode);
    const config = parseMixerConfig(raw);
    graph.apply(config, mixerParamValues(config));
    return { ctx, out, graph, config };
}

describe('the mixer graph', () => {
    it('routes every bus to the output through master', () => {
        const { ctx, out, graph, config } = build();
        const master = graph.bus('master')!;
        for (const bus of config.buses) {
            if (bus.role === 'environment') continue;
            const input = fake(graph.input(bus.id));
            expect(ctx.reaches(input, out)).toBe(true);
            if (bus.id === 'master') continue;
            // Through master's own input, not around it.
            expect(ctx.reaches(input, fake(master.input))).toBe(true);
        }
        expect(ctx.reaches(fake(master.level), out)).toBe(true);
    });

    it('nests a bus under its parent', () => {
        const { ctx, graph } = build({ buses: [{ id: 'steps', output: 'sfx' }] });
        expect(ctx.reaches(fake(graph.input('steps')), fake(graph.input('sfx')))).toBe(true);
        expect(ctx.reaches(fake(graph.input('steps')), fake(graph.input('music')))).toBe(false);
    });

    it('keeps the environment silent until it has a stage, then runs it through the stage', () => {
        const { ctx, out, graph } = build();
        const env = fake(graph.input('environment'));
        expect(ctx.reaches(env, out)).toBe(false);
        const stage = ctx.createGain();
        graph.setEnvironmentStage('environment', { input: stage as unknown as AudioNode, output: stage as unknown as AudioNode });
        expect(ctx.reaches(env, stage)).toBe(true);
        expect(ctx.reaches(env, out)).toBe(true);
        graph.setEnvironmentStage('environment', null);
        expect(ctx.reaches(env, out)).toBe(false);
    });

    it('taps a pre-fader send before the fader and a post-fader one after it', () => {
        const { graph } = build({ buses: [
            { id: 'sfx', sends: [{ to: 'verb', level: -6, pre: true }] },
            { id: 'music', sends: [{ to: 'verb', level: -6, pre: false }] },
            { id: 'verb', kind: 'aux' },
        ] });
        const sfx = graph.bus('sfx')!;
        const music = graph.bus('music')!;
        const sfxSend = fake(sfx.sends.get('verb')!.gain);
        const musicSend = fake(music.sends.get('verb')!.gain);
        expect(fake(sfx.duck).outputs.has(sfxSend)).toBe(true);
        expect(fake(sfx.level).outputs.has(sfxSend)).toBe(false);
        expect(fake(music.level).outputs.has(musicSend)).toBe(true);
        expect(fake(sfx.sends.get('verb')!.gain).params.gain.base).toBeCloseTo(0.501, 3);
    });

    it('keeps every surviving input across a rewire, and reports the removed ones', () => {
        const { ctx, out, graph } = build({ buses: [{ id: 'steps', output: 'sfx' }, { id: 'old' }] });
        const inputs = new Map(['master', 'music', 'sfx', 'steps'].map(id => [id, graph.input(id)]));
        const next = parseMixerConfig({ buses: [{ id: 'steps', output: 'music' }, { id: 'new' }] });
        const removed = graph.apply(next, mixerParamValues(next));
        expect(removed).toEqual(['old']);
        for (const [id, input] of inputs) expect(graph.input(id)).toBe(input);
        expect(ctx.reaches(fake(graph.input('steps')), fake(graph.input('music')))).toBe(true);
        expect(ctx.reaches(fake(graph.input('steps')), fake(graph.input('sfx')))).toBe(false);
        expect(ctx.reaches(fake(graph.input('new')), out)).toBe(true);
        expect(graph.input('old')).toBeNull();
    });

    it('builds a bus rack with its inserts, in order', () => {
        const { ctx, graph } = build({ buses: [{ id: 'music', effects: [defaultEffect('eq'), defaultEffect('compressor')] }] });
        const music = graph.bus('music')!;
        const kinds: string[] = [];
        let node = fake(music.rack.input);
        const seen = new Set();
        while (node && !seen.has(node)) {
            seen.add(node);
            kinds.push(node.kind);
            node = [...node.outputs].find(o => (o as { kind?: string }).kind) as typeof node;
            if (node === fake(music.rack.output)) break;
        }
        expect(kinds).toContain('biquad');
        expect(kinds).toContain('compressor');
        expect(kinds.indexOf('biquad')).toBeLessThan(kinds.indexOf('compressor'));
        expect(ctx.reaches(fake(music.rack.input), fake(music.level))).toBe(true);
    });

    it('replaces the dry signal with the inserts, never mixes the two', () => {
        // An empty rack passes signal straight through; once it has inserts, that straight link must be gone.
        const { graph } = build({ buses: [{ id: 'music', effects: [defaultEffect('filter')] }] });
        const rack = graph.bus('music')!.rack;
        expect(fake(rack.input).outputs.has(fake(rack.output))).toBe(false);
        rack.rebuild([]);
        expect(fake(rack.input).outputs.has(fake(rack.output))).toBe(true);
        rack.rebuild([defaultEffect('delay')]);
        expect(fake(rack.input).outputs.has(fake(rack.output))).toBe(false);
    });

    it('sets values outright on the first build and approaches them afterwards', () => {
        const { ctx, graph } = build({ buses: [{ id: 'music', volume: -6 }] });
        const level = fake(graph.bus('music')!.level).params.gain;
        expect(level.base).toBeCloseTo(0.501, 3);
        expect(level.events).toEqual([]);
        const next = parseMixerConfig({ buses: [{ id: 'music', volume: 0 }] });
        graph.apply(next, mixerParamValues(next));
        expect(level.events.some(e => e.type === 'target' && e.v === 1)).toBe(true);
        ctx.currentTime = 1;
        expect(level.value).toBeCloseTo(1, 6);
    });

    it('meters only while asked to', () => {
        const { graph } = build();
        expect(graph.bus('music')!.analyser).toBeNull();
        graph.setMetering(true);
        expect(graph.bus('music')!.analyser).not.toBeNull();
        graph.setMetering(false);
        expect(graph.bus('music')!.analyser).toBeNull();
    });

    it('moves a parameter from where it is, never by writing it', () => {
        const ctx = new FakeAudioContext();
        const gain = ctx.createGain();
        const param = gain.params.gain;
        moveParam(param as unknown as AudioParam, 0.25, ctx.asContext, 0.1);
        expect(param.base).toBe(1);
        ctx.currentTime = 0.1;
        expect(param.value).toBeCloseTo(0.25 + 0.75 * Math.exp(-1), 6);
    });
});
