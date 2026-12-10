import { describe, it, expect, afterEach } from 'vitest';
import { defaultMusic, musicSampleIds, parseMusic, type MusicData } from '../src/audio/music/musicData';
import { barBeatAt, crossings, sectionNamed, transitionFor, untilBoundary } from '../src/audio/music/musicTime';
import { MusicPlayer, MUSIC_LEAD, type MusicPlayerHost } from '../src/audio/music/musicPlayer';
import { MUSIC_CHANNEL } from '../src/audio/audioEvents';
import { getChannel } from '../src/core/events/hub';
import { MusicNode } from '../src/core/scene/nodes/musicNode';
import { Node } from '../src/core/scene/nodes/node';
import { Scene } from '../src/core/scene/scene';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { FakeAudioContext, FakeBuffer, type FakeNode } from './helpers/fakeAudioContext';

/**
 * Adaptive music: the music data and its tolerant parse, the clock arithmetic (bars and beats, the next boundary, which
 * rule a move follows, what a stretch of playback passes), and the player on a fake Web Audio context: its stems started
 * together and looping a section's bars, moves landing on the bar with their fades, a section that leads on, stingers on
 * the beat, layers, and the events it fires as the clock passes them.
 */

// 120 bpm, 4/4: a beat is 0.5 s, a bar 2 s.
const piece = (): MusicData => parseMusic({
    tempo: 120, beatsPerBar: 4, offset: 0.25, start: 'calm',
    stems: [
        { id: 'pads', name: 'Pads', sampleId: 'pads.wav', volume: -6 },
        { id: 'drums', name: 'Drums', sampleId: 'drums.wav', volume: 0, intensity: [0.5, 1] },
    ],
    sections: [
        { id: 'calm', name: 'Calm', startBar: 1, bars: 4, loop: true },
        { id: 'combat', name: 'Combat', startBar: 5, bars: 4, loop: true },
        { id: 'outro', name: 'Outro', startBar: 9, bars: 2, loop: false, next: null },
        { id: 'intro', name: 'Intro', startBar: 11, bars: 1, loop: false, next: 'calm' },
    ],
    markers: [{ id: 'm1', name: 'Drop', bar: 2, beat: 3 }],
    transitions: [
        { from: 'calm', to: 'combat', at: 'beat', fade: 0.5 },
        { from: '*', to: 'outro', at: 'end', fade: 0 },
    ],
    stingers: [{ id: 's1', name: 'Hit', sampleId: 'hit.wav', at: 'bar', volume: -3 }],
});

describe('music data', () => {
    it('reads a piece of music from anything, clamped, with ids that are unique and links that resolve', () => {
        const d = parseMusic({ tempo: 9999, beatsPerBar: 0, sections: [{ id: 'a', bars: 0, next: 'nowhere' }, { id: 'a' }], stems: [{ name: 'no sample' }] });
        expect(d.tempo).toBe(400);
        expect(d.beatsPerBar).toBe(1);
        expect(d.sections[0].bars).toBe(1);
        expect(d.sections[0].next).toBeNull();
        expect(d.sections[1].id).not.toBe('a');
        expect(d.stems).toEqual([]);
        expect(d.start).toBe('a');
        expect(defaultMusic().sections[0].loop).toBe(true);
        expect(musicSampleIds(piece())).toEqual(['pads.wav', 'drums.wav', 'hit.wav']);
    });
});

describe('the music clock', () => {
    const d = piece();
    const calm = sectionNamed(d, 'calm')!;

    it('counts bars and beats, and how long until the next one', () => {
        expect(barBeatAt(d, 0)).toEqual({ bar: 1, beat: 1 });
        expect(barBeatAt(d, 2.6)).toEqual({ bar: 2, beat: 2 });
        expect(untilBoundary(d, calm, 0.2, 'beat')).toBeCloseTo(0.3);
        expect(untilBoundary(d, calm, 0.2, 'bar')).toBeCloseTo(1.8);
        // On a beat: the move waits for none.
        expect(untilBoundary(d, calm, 1, 'beat')).toBeCloseTo(0);
        expect(untilBoundary(d, calm, 3, 'end')).toBeCloseTo(5);
        expect(untilBoundary(d, calm, 3, 'now')).toBe(0);
    });

    it('takes the exact rule, then from-any, then any-to, then the next bar', () => {
        expect(transitionFor(d, 'calm', 'combat')).toEqual({ at: 'beat', fade: 0.5 });
        expect(transitionFor(d, 'combat', 'outro')).toEqual({ at: 'end', fade: 0 });
        expect(transitionFor(d, 'combat', 'calm')).toEqual({ at: 'bar', fade: 0 });
    });

    it('lists the beats and bars a stretch passes, in order', () => {
        const passed = crossings(d, calm, 1.9, 3.1);
        expect(passed.map(c => `${c.kind}@${c.bar}.${c.beat}`))
            .toEqual(['Bar@2.1', 'Beat@2.1', 'Beat@2.2', 'Beat@2.3']);
        expect(crossings(d, calm, 0, 0.1, true).map(c => c.kind)).toEqual(['Bar', 'Beat']);
        expect(crossings(d, calm, 0, 0.1).map(c => c.kind)).toEqual([]);
    });
});

/** A host on a fake context: every sample decoded to a 60 s buffer, each into a gain of its own. */
function host(ctx: FakeAudioContext, decoded = true): MusicPlayerHost & { inputs: Map<string, FakeNode> } {
    const inputs = new Map<string, FakeNode>();
    return {
        inputs,
        ctx: () => ctx.asContext,
        buffer: id => (decoded ? new FakeBuffer(2, 48000 * 60, 48000) as unknown as AudioBuffer : (void id, null)),
        input: id => { if (!inputs.has(id)) inputs.set(id, ctx.createGain()); return inputs.get(id) as unknown as AudioNode; },
    };
}

const sources = (ctx: FakeAudioContext) => ctx.nodes.filter(n => n.kind === 'source') as any[];

describe('the music player', () => {
    const offs: (() => void)[] = [];
    afterEach(() => { for (const off of offs.splice(0)) off(); });
    const listen = (names: string[]) => {
        const log: string[] = [];
        for (const name of names) offs.push(getChannel(MUSIC_CHANNEL).on(name, (info: any) => log.push(`${name}:${info.section}@${info.bar}.${info.beat}`)));
        return log;
    };

    it('starts every stem together, looping the section, into its sample', () => {
        const ctx = new FakeAudioContext();
        const h = host(ctx);
        const player = new MusicPlayer(piece(), h, 'Theme');
        player.play();
        const [pads, drums] = sources(ctx);
        expect(pads.starts).toEqual([{ when: MUSIC_LEAD, offset: 0.25 }]);
        expect(drums.starts).toEqual([{ when: MUSIC_LEAD, offset: 0.25 }]);
        expect([pads.loop, pads.loopStart, pads.loopEnd]).toEqual([true, 0.25, 8.25]);
        expect(ctx.reaches(pads, h.inputs.get('pads.wav')!)).toBe(true);
        expect(ctx.reaches(drums, h.inputs.get('drums.wav')!)).toBe(true);
    });

    it('waits for its stems to decode before it starts', () => {
        const ctx = new FakeAudioContext();
        let decoded = false;
        const h = host(ctx);
        const player = new MusicPlayer(piece(), { ...h, buffer: id => (decoded ? h.buffer(id) : null) }, 'Theme');
        player.play();
        expect(sources(ctx)).toHaveLength(0);
        expect(player.isPlaying).toBe(true);
        decoded = true;
        player.update();
        expect(sources(ctx)).toHaveLength(2);
    });

    it('fires the sections, bars, beats and the old markers (now track events) as the clock passes them', () => {
        const ctx = new FakeAudioContext();
        const log = listen(['MusicStart', 'Section', 'Bar', 'Marker', 'Drop', 'Loop']);
        const player = new MusicPlayer(piece(), host(ctx), 'Theme');
        player.play();
        for (let t = 0; t <= 8.2; t += 0.05) { ctx.currentTime = t; player.update(); }
        expect(log.slice(0, 3)).toEqual(['MusicStart:Calm@1.1', 'Section:Calm@1.1', 'Bar:Calm@1.1']);
        expect(log).not.toContain('Marker:Calm@2.3');
        expect(log.filter(e => e.startsWith('Drop'))).toEqual(['Drop:Calm@2.3']);
        expect(log.filter(e => e.startsWith('Bar:'))).toEqual(['Bar:Calm@1.1', 'Bar:Calm@2.1', 'Bar:Calm@3.1', 'Bar:Calm@4.1', 'Bar:Calm@1.1']);
        expect(log).toContain('Loop:Calm@1.1');
        expect(player.section).toBe('Calm');
    });

    it('moves on the beat by the rule, crossfading, and the new section starts at its own bars', () => {
        const ctx = new FakeAudioContext();
        const log = listen(['Transition', 'Section']);
        const player = new MusicPlayer(piece(), host(ctx), 'Theme');
        player.play();
        ctx.currentTime = 1.2; player.update();
        player.goTo('Combat');
        const all = sources(ctx);
        const [oldPads] = all, combatPads = all[2];
        // Now 1.2 (+ the lead): the section is 1.2 s in, the next beat is at 1.5 s in.
        const at = MUSIC_LEAD + 1.5;
        expect(combatPads.starts[0].when).toBeCloseTo(at);
        expect(combatPads.starts[0].offset).toBeCloseTo(0.25 + 8);
        expect(oldPads.stops[0]).toBeCloseTo(at + 0.5 + 0.01);
        expect(combatPads.gain).toBeUndefined();
        for (let t = 1.2; t <= 2; t += 0.05) { ctx.currentTime = t; player.update(); }
        expect(log).toEqual(['Section:Calm@1.1', 'Transition:Combat@1.1', 'Section:Combat@1.1']);
        expect(player.section).toBe('Combat');
    });

    it('a section that does not loop leads on to its next one at its end, seamlessly', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx), 'Theme');
        player.play('Intro');
        const intro = sources(ctx)[0];
        expect(intro.loop).toBe(false);
        expect(intro.stops[0]).toBeCloseTo(MUSIC_LEAD + 2);
        ctx.currentTime = 1.9; player.update();
        const calm = sources(ctx)[2];
        expect(calm.starts[0].when).toBeCloseTo(MUSIC_LEAD + 2);
        expect(calm.loop).toBe(true);
    });

    it('lays a stinger on the next bar, and fades intensity-ranged stems', () => {
        const ctx = new FakeAudioContext();
        const h = host(ctx);
        const player = new MusicPlayer(piece(), h, 'Theme');
        player.play();
        ctx.currentTime = 0.6; player.update();
        expect(player.stinger('Hit')).toBe(true);
        const hit = sources(ctx).at(-1);
        expect(hit.starts[0].when).toBeCloseTo(MUSIC_LEAD + 2);
        player.intensity = 0.2;
        const drumsGain = [...ctx.nodes].find(n => n.kind === 'gain' && n.outputs.has(h.inputs.get('drums.wav')!)) as any;
        expect(drumsGain.gain.valueAt(10)).toBeCloseTo(0, 2);
        player.intensity = 0.9;
        expect(drumsGain.gain.valueAt(20)).toBeCloseTo(1, 2);
    });

    it('stops with a fade, and holds its place through a pause', () => {
        const ctx = new FakeAudioContext();
        const log = listen(['MusicEnd']);
        const player = new MusicPlayer(piece(), host(ctx), 'Theme');
        player.play();
        ctx.currentTime = 1; player.update();
        player.pause();
        expect(player.isPlaying).toBe(false);
        ctx.currentTime = 5; player.resume();
        const resumed = sources(ctx).at(-1);
        expect(resumed.starts[0].offset).toBeCloseTo(0.25 + 1 - MUSIC_LEAD, 2);
        player.stop(0.5);
        expect(log).toEqual(['MusicEnd:Calm@1.1']);
        expect(player.isPlaying).toBe(false);
    });
});

describe('a Music node', () => {
    it('falls silent for good when its scene is dropped, a looping section too (Studio\'s Stop)', () => {
        const ctx = new FakeAudioContext();
        const scene = new Scene();
        const node = new MusicNode('Score', { music: piece(), playOnStart: false });
        scene.addNode(node);
        // Its player on the fake context, playing a looping section: sources with no end of their own.
        const player = new MusicPlayer(node.music, host(ctx), 'Theme');
        (node as any)._player = player;
        player.play();
        for (let t = 0; t <= 0.5; t += 0.1) { ctx.currentTime = t; player.update(); }
        const started = sources(ctx).filter(s => s.starts.length);
        expect(started.length).toBeGreaterThan(0);
        expect(started.some(s => s.loop && !s.stops.length)).toBe(true);

        scene.dispose();

        expect(started.every(s => s.stops.length > 0)).toBe(true);
        expect(player.isPlaying).toBe(false);
        expect(node.isPlaying).toBe(false);
    });

    it('keeps its music and settings through a save', async () => {
        const node = new MusicNode('Score', { musicId: 'theme', musicName: 'Theme', music: piece(), playOnStart: false, volume: 0.5, intensity: 0.3, pausesWithGame: true });
        const json = await node.serialize() as any;
        const root = new Node('root');
        parseNodeJson(root, json);
        const back = root.children[0] as MusicNode;
        expect(back).toBeInstanceOf(MusicNode);
        expect([back.musicId, back.musicName, back.playOnStart, back.volume, back.intensity, back.pausesWithGame]).toEqual(['theme', 'Theme', false, 0.5, 0.3, true]);
        expect(back.music.sections.map(s => s.name)).toEqual(['Calm', 'Combat', 'Outro', 'Intro']);
        expect((json.music as any).channel).toBeUndefined();
    });

    it('fires on the channel it names, else on music, and keeps it through a save', async () => {
        const node = new MusicNode('Radio', { music: piece(), playOnStart: false, channel: 'radio' });
        expect(node.eventChannel).toBe('radio');
        const root = new Node('root');
        parseNodeJson(root, await node.serialize());
        expect((root.children[0] as MusicNode).channel).toBe('radio');
        node.channel = 'two words';
        expect(node.eventChannel).toBe(MUSIC_CHANNEL);
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx), 'Theme');
        player.channel = 'radio';
        const heard: string[] = [];
        const offs = [getChannel('radio').on('Bar', (i: any) => heard.push(`radio ${i.event}`)), getChannel(MUSIC_CHANNEL).on('Bar', () => heard.push('music'))];
        player.play();
        for (let t = 0; t <= 0.2; t += 0.05) { ctx.currentTime = t; player.update(); }
        expect(heard).toEqual(['radio Bar']);
        for (const off of offs) off();
    });
});
