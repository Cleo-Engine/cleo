import { afterEach, describe, expect, it } from 'vitest';
import { parseMusic, type MusicData } from '../src/audio/music/musicData';
import { MusicPlayer, MUSIC_LEAD, type MusicPlayerHost } from '../src/audio/music/musicPlayer';
import { MUSIC_CHANNEL } from '../src/audio/audioEvents';
import { getChannel } from '../src/core/events/hub';
import { FakeAudioContext, FakeBuffer, type FakeNode } from './helpers/fakeAudioContext';

// The music's clock as heard: music time across loops and moves, the playback timeline (scheduled, then predicted)
// that a script lays what it shows ahead of the music on, segment serials and pass numbers kept through a pause,
// events fired when heard rather than when rendered, and starting from a music time.

// 120 bpm, 4/4: a beat is 0.5 s, a bar 2 s.
const piece = (): MusicData => parseMusic({
    tempo: 120, beatsPerBar: 4, offset: 0.25, start: 'calm',
    stems: [{ id: 'pads', name: 'Pads', sampleId: 'pads.wav', volume: 0 }],
    sections: [
        { id: 'calm', name: 'Calm', startBar: 1, bars: 4, loop: true },
        { id: 'combat', name: 'Combat', startBar: 5, bars: 4, loop: true },
        { id: 'outro', name: 'Outro', startBar: 9, bars: 2, loop: false, next: null },
        { id: 'intro', name: 'Intro', startBar: 11, bars: 1, loop: false, next: 'calm' },
    ],
    transitions: [{ from: 'calm', to: 'combat', at: 'beat', fade: 0 }],
});

function host(ctx: FakeAudioContext, delay = 0): MusicPlayerHost {
    const inputs = new Map<string, FakeNode>();
    return {
        ctx: () => ctx as unknown as BaseAudioContext,
        heard: () => ctx.currentTime - delay,
        buffer: () => new FakeBuffer(2, 48000 * 60, 48000) as unknown as AudioBuffer,
        input: id => { if (!inputs.has(id)) inputs.set(id, ctx.createGain()); return inputs.get(id) as unknown as AudioNode; },
    };
}

const at = MUSIC_LEAD;            // where play() at time 0 starts the music

describe('music time', () => {
    it('runs from bar 1 and comes back to a looping section\'s start each pass', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        player.play();
        expect(player.musicTimeAt(at + 3)).toBeCloseTo(3, 9);
        expect(player.musicTimeAt(at + 9)).toBeCloseTo(1, 9);
        expect(player.musicTimeAt(at - 0.01)).toBeNull();
    });

    it('holds where a pause stopped it, the music time a resume goes on from', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        player.play();
        expect(player.pausedTime).toBeNull();
        ctx.currentTime = at + 2.5;
        player.update();
        player.pause();
        expect(player.isPlaying).toBe(false);
        expect(player.pausedTime).toBeCloseTo(2.5, 6);
        player.resume();
        expect(player.pausedTime).toBeNull();
    });

    it('jumps to where the new section lies after a move', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        player.play();
        ctx.currentTime = 1.0;
        player.update();
        player.goTo('combat');                          // on the next beat: music position 1.0 is on one
        expect(player.musicTimeAt(1.0 + at + 0.5)).toBeCloseTo(8.5, 9);
        expect(player.musicTimeAt(1.0 + at - 0.25)).toBeCloseTo(0.75, 9);
    });

    it('finds the beat nearest a moment', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        player.play();
        expect(player.nearestBeat(at + 1.2)).toBeCloseTo(at + 1.0, 9);
        expect(player.nearestBeat(at + 1.3)).toBeCloseTo(at + 1.5, 9);
    });
});

describe('the playback timeline', () => {
    it('lists the passes of a loop, and predicts what a section leads on to', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        player.play('intro');
        const spans = player.timeline(0, 20);
        expect(spans.map(s => [s.section.name, s.serial, s.pass, s.scheduled, +s.ctxStart.toFixed(3), s.musicStart])).toEqual([
            ['Intro', 1, 0, true, 0.05, 20],
            ['Calm', 2, 0, false, 2.05, 0],
            ['Calm', 2, 1, false, 10.05, 0],
            ['Calm', 2, 2, false, 18.05, 0],
        ]);
        // Once the intro's end is near, what follows is scheduled: as the same serial the prediction gave it.
        ctx.currentTime = 1.9;
        player.update();
        const after = player.timeline(0, 12);
        expect(after.map(s => [s.section.name, s.serial, s.pass, s.scheduled])).toEqual([
            ['Intro', 1, 0, true], ['Calm', 2, 0, true], ['Calm', 2, 1, true],
        ]);
    });

    it('cuts a loop where a move ends it and starts the new section there', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        player.play();
        ctx.currentTime = 1.0;
        player.update();
        player.goTo('combat');
        const spans = player.timeline(0, 10);
        expect(spans[0]).toMatchObject({ serial: 1, pass: 0, musicStart: 0 });
        expect(spans[0].ctxEnd).toBeCloseTo(1.05, 9);
        expect(spans[1]).toMatchObject({ serial: 2, pass: 0, musicStart: 8, scheduled: true });
        expect(spans[1].ctxStart).toBeCloseTo(1.05, 9);
    });

    it('resumes a pause as the same segment and pass', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        player.play();
        ctx.currentTime = at + 8 + 3;                   // the second pass, 3 s in
        player.update();
        player.pause();
        ctx.currentTime = 20;
        player.resume();
        const spans = player.timeline(20, 30);
        expect(spans[0]).toMatchObject({ serial: 1, pass: 1 });
        expect(spans[0].musicStart).toBeCloseTo(3, 6);
        expect(spans[0].ctxStart).toBeCloseTo(20 + at, 9);
        expect(spans[1]).toMatchObject({ serial: 1, pass: 2, musicStart: 0 });
        expect(spans[1].ctxStart).toBeCloseTo(20 + at + 5, 6);
    });
});

describe('heard, not rendered', () => {
    const offs: (() => void)[] = [];
    afterEach(() => { for (const off of offs.splice(0)) off(); });

    it('fires a beat when it is heard: the output delay after it is rendered', () => {
        const fired: number[] = [];
        offs.push(getChannel(MUSIC_CHANNEL).on('Bar', (info: any) => fired.push(info.time)));
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx, 0.2));
        player.play();
        ctx.currentTime = 0.2; player.update();         // rendered past bar 1 (0.05), heard only up to 0.0
        expect(fired).toEqual([]);
        ctx.currentTime = 0.3; player.update();         // heard 0.1
        expect(fired).toEqual([at]);
        // Music time follows what is heard, too.
        expect(player.musicTime).toBeCloseTo(0.1 - at, 9);
    });

    it('starts from a music time in the section that holds it', () => {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(piece(), host(ctx));
        player.playFrom(9);
        const src = ctx.nodes.filter(n => n.kind === 'source').at(-1) as any;
        expect(src.starts).toEqual([{ when: at, offset: 0.25 + 9 }]);
        expect(player.musicTimeAt(at + 0.5)).toBeCloseTo(9.5, 9);
        expect(player.timeline(0, 1)[0]).toMatchObject({ section: expect.objectContaining({ name: 'Combat' }) });
    });
});
