import { afterEach, describe, expect, it } from 'vitest';
import { parseMusic, type MusicData } from '../src/audio/music/musicData';
import { MusicPlayer, MUSIC_LEAD, type MusicPlayerHost } from '../src/audio/music/musicPlayer';
import { loopRange, untilBoundary } from '../src/audio/music/musicTime';
import { MUSIC_CHANNEL } from '../src/audio/audioEvents';
import { getChannel } from '../src/core/events/hub';
import { FakeAudioContext, FakeBuffer, type FakeNode } from './helpers/fakeAudioContext';

// A looping section's loop bars: the bars before them play once on the way in, the loop goes round its own bars only,
// and the clock, the passes, the events, a move on the section's end, a pause and a start past the loop follow it.

// 120 bpm, 4/4: a beat is 0.5 s, a bar 2 s. "Theme" is bars 1-6; it loops bars 3 to 5 (4 s to 10 s of it).
const piece = (loop: { loopFrom?: number; loopTo?: number } = { loopFrom: 3, loopTo: 5 }): MusicData => parseMusic({
    tempo: 120, beatsPerBar: 4, offset: 0.25, start: 'theme',
    stems: [{ id: 'pads', name: 'Pads', sampleId: 'pads.wav', volume: 0 }],
    sections: [
        { id: 'theme', name: 'Theme', startBar: 1, bars: 6, loop: true, ...loop },
        { id: 'combat', name: 'Combat', startBar: 7, bars: 4, loop: true },
    ],
    transitions: [{ from: 'theme', to: 'combat', at: 'end', fade: 0 }],
    eventTracks: [{ id: 'cues', name: 'Cues', channel: '', events: [{ beat: 0, name: 'Intro' }, { beat: 8, name: 'LoopTop' }, { beat: 20, name: 'Outro' }] }],
});

function host(ctx: FakeAudioContext): MusicPlayerHost {
    const inputs = new Map<string, FakeNode>();
    return {
        ctx: () => ctx as unknown as BaseAudioContext,
        buffer: () => new FakeBuffer(2, 48000 * 60, 48000) as unknown as AudioBuffer,
        input: id => { if (!inputs.has(id)) inputs.set(id, ctx.createGain()); return inputs.get(id) as unknown as AudioNode; },
    };
}

const at = MUSIC_LEAD;
const sources = (ctx: FakeAudioContext) => ctx.nodes.filter(n => n.kind === 'source') as any[];

describe('loop bars in the data', () => {
    it('keeps them inside the section, from before to, and writes only what narrows the loop', () => {
        const m = parseMusic({ sections: [
            { id: 'a', bars: 6, loopFrom: 3, loopTo: 5 },
            { id: 'b', bars: 4, loopFrom: 9, loopTo: 2 },
            { id: 'c', bars: 4, loopFrom: 1, loopTo: 4 },
            { id: 'd', bars: 4, loopFrom: 2 },
        ] });
        expect(m.sections.map(s => [s.loopFrom, s.loopTo])).toEqual([[3, 5], [4, undefined], [undefined, undefined], [2, undefined]]);
        expect(Object.keys(m.sections[2])).not.toContain('loopFrom');
    });

    it('lies from the start of its first bar to the end of its last', () => {
        const m = piece();
        expect(loopRange(m, m.sections[0])).toEqual({ start: 4, end: 10 });
        expect(loopRange(m, m.sections[1])).toEqual({ start: 0, end: 8 });
    });

    it('ends a looping section, for a move on its end, where the loop goes round', () => {
        const m = piece();
        expect(untilBoundary(m, m.sections[0], 7, 'end')).toBeCloseTo(3, 9);
        expect(untilBoundary(m, m.sections[0], 9.6, 'bar')).toBeCloseTo(0.4, 9);
        // Past the loop (a start there), the section's own end.
        expect(untilBoundary(m, m.sections[0], 10.5, 'end')).toBeCloseTo(1.5, 9);
    });
});

describe('a loop with an intro', () => {
    const offs: (() => void)[] = [];
    afterEach(() => { for (const off of offs.splice(0)) off(); });

    it('loops its stems over the loop bars, from the section start', () => {
        const ctx = new FakeAudioContext();
        new MusicPlayer(piece(), host(ctx)).play();
        const [src] = sources(ctx);
        expect(src.loop).toBe(true);
        expect(src.loopStart).toBeCloseTo(0.25 + 4, 9);
        expect(src.loopEnd).toBeCloseTo(0.25 + 10, 9);
        expect(src.starts).toEqual([{ when: at, offset: 0.25 }]);
    });

    it('plays the intro once, then goes round the loop bars', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        player.play();
        expect(player.musicTimeAt(at + 3)).toBeCloseTo(3, 9);       // the intro
        expect(player.musicTimeAt(at + 9)).toBeCloseTo(9, 9);       // first time through the loop
        expect(player.musicTimeAt(at + 10)).toBeCloseTo(4, 9);      // round: back to bar 3
        expect(player.musicTimeAt(at + 17)).toBeCloseTo(5, 9);      // 6 s a pass from there
        const r = (x: number) => +x.toFixed(3);
        expect(player.timeline(0, 23).map(s => [s.pass, r(s.ctxStart), s.musicStart])).toEqual([
            [0, r(at), 0], [1, r(at + 10), 4], [2, r(at + 16), 4], [3, r(at + 22), 4],
        ]);
    });

    it('fires Loop as it goes round, and the bars and events of the loop bars each pass, not those after them', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        const loops: number[] = [], cues: string[] = [], bars: number[] = [];
        offs.push(getChannel(MUSIC_CHANNEL).on('Loop', (i: any) => loops.push(+i.time.toFixed(3))));
        offs.push(getChannel(MUSIC_CHANNEL).on('Bar', (i: any) => bars.push(i.bar)));
        for (const name of ['Intro', 'LoopTop', 'Outro']) offs.push(getChannel(MUSIC_CHANNEL).on(name, () => cues.push(name)));
        player.play();
        for (let t = 0; t <= 23; t += 0.25) { ctx.currentTime = t; player.update(); }
        expect(loops).toEqual([at + 10, at + 16, at + 22].map(x => +x.toFixed(3)));
        expect(cues).toEqual(['Intro', 'LoopTop', 'LoopTop', 'LoopTop', 'LoopTop']);
        expect(bars).toEqual([1, 2, 3, 4, 5, 3, 4, 5, 3, 4, 5, 3]);
    });

    it('moves on the section end where the loop goes round', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        player.play();
        ctx.currentTime = 12; player.update();                      // second pass, music 4 + (12 - 10 - at)
        player.goTo('combat');
        const spans = player.timeline(0, 30);
        const combat = spans.find(s => s.section.name === 'Combat')!;
        expect(combat.ctxStart).toBeCloseTo(at + 16, 9);
    });

    it('resumes a pause in the loop as the same pass, and goes round from there', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        player.play();
        ctx.currentTime = at + 13; player.update();                 // pass 1, music 7
        player.pause();
        expect(player.pausedTime).toBeCloseTo(7, 6);
        ctx.currentTime = 40;
        player.resume();
        const spans = player.timeline(40, 50);
        expect(spans[0]).toMatchObject({ pass: 1 });
        expect(spans[0].musicStart).toBeCloseTo(7, 6);
        expect(spans[1]).toMatchObject({ pass: 2, musicStart: 4 });
        expect(spans[1].ctxStart).toBeCloseTo(40 + at + 3, 6);
    });

    it('started past its loop bars, plays the rest of the section once, then the loop', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        player.playFrom(11);                                        // bar 6, after the loop
        const [rest, round] = sources(ctx);
        expect(rest.loop).toBe(false);
        expect(rest.starts).toEqual([{ when: at, offset: 0.25 + 11 }]);
        expect(rest.stops).toEqual([at + 1]);
        expect(round.loop).toBe(true);
        expect(round.starts).toEqual([{ when: at + 1, offset: 0.25 + 4 }]);
        expect(player.musicTimeAt(at + 0.5)).toBeCloseTo(11.5, 9);
        expect(player.musicTimeAt(at + 1.5)).toBeCloseTo(4.5, 9);
        expect(player.musicTimeAt(at + 7.5)).toBeCloseTo(4.5, 9);
    });

    it('without loop bars, goes round the whole section as before', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece({}), host(ctx));
        player.play();
        const [src] = sources(ctx);
        expect(src.loopStart).toBeCloseTo(0.25, 9);
        expect(src.loopEnd).toBeCloseTo(0.25 + 12, 9);
        expect(player.musicTimeAt(at + 13)).toBeCloseTo(1, 9);
    });
});
