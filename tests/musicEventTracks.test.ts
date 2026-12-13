import { describe, it, expect, afterEach } from 'vitest';
import { MAX_TRACK_EVENTS, parseMusic, type MusicData } from '../src/audio/music/musicData';
import { sectionNamed, trackCrossings } from '../src/audio/music/musicTime';
import { MusicPlayer, MUSIC_LEAD, type MusicPlayerHost } from '../src/audio/music/musicPlayer';
import { MUSIC_CHANNEL } from '../src/audio/audioEvents';
import { allChannels, Events, getChannel, resetScriptChannels } from '../src/core/events';
import { FakeAudioContext, FakeBuffer } from './helpers/fakeAudioContext';

// Event tracks: lanes of a piece of music's events, each sent on a channel as the music passes it — a light show on `lights`,
// spawns on `enemies`. Parsed tolerantly (old markers become one), crossed by the same rules as beats, fired at the
// heard time on every pass of a looping section.

// 120 bpm, 4/4: a beat is 0.5 s, a bar 2 s. Calm loops bars 1-2 (4 s); Combat is bars 3-4.
const piece = (extra: Partial<Record<string, unknown>> = {}): MusicData => parseMusic({
    tempo: 120, beatsPerBar: 4, start: 'calm',
    stems: [{ id: 'pads', name: 'Pads', sampleId: 'pads.wav', volume: 0 }],
    sections: [
        { id: 'calm', name: 'Calm', startBar: 1, bars: 2, loop: true },
        { id: 'combat', name: 'Combat', startBar: 3, bars: 2, loop: true },
    ],
    transitions: [{ from: '*', to: 'combat', at: 'now', fade: 0 }],
    eventTracks: [
        { id: 'lights', name: 'Lights', channel: 'lights', events: [
            { beat: 0, name: 'Flash' }, { beat: 1.5, name: 'Strobe', length: 2, value: 'red' }, { beat: 6, name: 'Flash', value: 3 },
        ] },
        { id: 'enemies', name: 'Enemies', channel: 'enemies', events: [{ beat: 2, name: 'Spawn' }, { beat: 9, name: 'Spawn' }] },
        { id: 'own', name: 'Own', channel: '', events: [{ beat: 1, name: 'Cue' }, { beat: 3, name: 'fx:Burst' }] },
    ],
    ...extra,
});

function host(ctx: FakeAudioContext): MusicPlayerHost {
    const inputs = new Map<string, unknown>();
    return {
        ctx: () => ctx.asContext,
        buffer: () => new FakeBuffer(2, 48000 * 60, 48000) as unknown as AudioBuffer,
        input: id => { if (!inputs.has(id)) inputs.set(id, ctx.createGain()); return inputs.get(id) as AudioNode; },
    };
}

afterEach(() => resetScriptChannels());

describe('event track data', () => {
    it('reads tracks tolerantly: events in time order, one per beat and name, the last given winning', () => {
        const d = parseMusic({ eventTracks: [{ name: '', channel: ' lights ', events: [
            { beat: 2, name: 'B', value: 1 }, { beat: 1, name: '' }, { beat: -1, name: 'Gone' }, { beat: 'x' },
            { beat: 2, name: 'B', value: 2 }, { beat: 2, name: 'A', length: 0.5, value: '' }, null,
        ] }, 'not a track'] });
        const [t] = d.eventTracks!;
        expect([t.name, t.channel]).toEqual(['Events', 'lights']);
        expect(t.events).toEqual([{ beat: 1, name: 'Event' }, { beat: 2, name: 'A', length: 0.5 }, { beat: 2, name: 'B', value: 2 }]);
        expect(d.eventTracks).toHaveLength(1);
    });

    it('keeps a piece of music without tracks as it was, and caps a track\'s events', () => {
        expect('eventTracks' in parseMusic({})).toBe(false);
        const many = Array.from({ length: MAX_TRACK_EVENTS + 5 }, (_, i) => ({ beat: i, name: 'E' }));
        expect(parseMusic({ eventTracks: [{ events: many }] }).eventTracks![0].events).toHaveLength(MAX_TRACK_EVENTS);
    });

    it('turns old markers into a Markers track on the node\'s channel, by the tempo map', () => {
        const d = parseMusic({
            tempo: 120, beatsPerBar: 4, meterChanges: [{ bar: 3, beatsPerBar: 3 }],
            markers: [{ id: 'm', name: 'Drop', bar: 2, beat: 3 }, { name: 'Late', bar: 4, beat: 1 }],
        });
        expect(d.eventTracks).toEqual([{ id: 'markers', name: 'Markers', channel: '', events: [{ beat: 6, name: 'Drop' }, { beat: 11, name: 'Late' }] }]);
        expect('markers' in d).toBe(false);
        // Written back, it reads the same.
        expect(parseMusic(JSON.parse(JSON.stringify(d)))).toEqual(d);
    });
});

describe('crossing track events', () => {
    const d = piece();
    const calm = sectionNamed(d, 'calm')!, combat = sectionNamed(d, 'combat')!;

    it('passes those in (from, to], at from with inclusive, never at the section\'s end', () => {
        const names = (from: number, to: number, inclusive = false, s = calm) =>
            trackCrossings(d, s, from, to, inclusive).map(c => `${d.eventTracks![c.track].events[c.index].name}@${c.at}`);
        expect(names(0, 4, true)).toEqual(['Flash@0', 'Strobe@0.75', 'Flash@3', 'Spawn@1', 'Cue@0.5', 'fx:Burst@1.5']);
        expect(names(0, 0.75)).toEqual(['Strobe@0.75', 'Cue@0.5']);
        expect(names(0.75, 1)).toEqual(['Spawn@1']);
        // Beat 6 (3 s) is in Calm; 9 is in Combat, 0.5 s in.
        expect(names(2, 3.99)).toEqual(['Flash@3']);
        expect(names(0, 4, true, combat)).toEqual(['Spawn@0.5']);
    });
});

describe('a player firing its event tracks', () => {
    function play(d = piece()) {
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(d, host(ctx), 'Theme');
        player.play();
        const to = (t: number) => { for (let x = ctx.currentTime; x <= t + 1e-9; x += 0.05) { ctx.currentTime = x; player.update(); } };
        return { ctx, player, to };
    }

    it('fires each event on its track\'s channel, at its time, with what it carries', () => {
        const heard: string[] = [];
        const infos: any[] = [];
        Events.on('lights:*', (info: any) => { heard.push(`lights ${Events.current!.name}@${+(info.time - MUSIC_LEAD).toFixed(3)}`); infos.push(info); });
        Events.on('enemies:Spawn', (info: any) => heard.push(`enemies Spawn@${+(info.time - MUSIC_LEAD).toFixed(3)}`));
        Events.on(['music:Cue', 'fx:Burst'], () => heard.push(Events.current!.qualifiedName));
        const { to } = play();
        to(3.2);
        expect(heard).toEqual(['lights Flash@0', 'music:Cue', 'lights Strobe@0.75', 'enemies Spawn@1', 'fx:Burst', 'lights Flash@3']);
        const strobe = infos[1];
        expect(strobe).toMatchObject({ event: 'Strobe', source: 'music', music: 'Theme', section: 'Calm', track: 'Lights', musicBeat: 1.5, value: 'red', length: 2, bar: 1, beat: 2 });
        expect(strobe.duration).toBeCloseTo(1, 9);
        expect(infos[2]).toMatchObject({ event: 'Flash', value: 3, bar: 2, beat: 3 });
        expect(infos[2].length).toBeUndefined();
    });

    it('fires after the bar and beat it falls on, and again on every pass of a loop', () => {
        const log: string[] = [];
        Events.on(['music:Bar', 'music:Beat', 'lights:Flash'], () => log.push(Events.current!.name));
        const { to } = play();
        to(4.3);
        expect(log.slice(0, 3)).toEqual(['Bar', 'Beat', 'Flash']);
        expect(log.filter(n => n === 'Flash')).toHaveLength(3);   // beat 0, beat 6, then beat 0 of the next pass
    });

    it('a move cuts the old section\'s events off, and plays the new one\'s', () => {
        const log: string[] = [];
        Events.on(['lights:*', 'enemies:*'], () => log.push(Events.current!.name));
        const { player, to } = play();
        to(0.2);
        player.goTo('Combat');
        to(1.2);
        expect(log).toEqual(['Flash', 'Spawn']);
    });

    it('builds nothing, and makes no channel, while nobody listens', () => {
        const before = allChannels().map(c => c.name);
        const { to, player } = play();
        to(4.5);
        expect(allChannels().map(c => c.name)).toEqual(before);
        expect(player.isPlaying).toBe(true);
    });

    it('a track with no channel, or one that can\'t be one, fires on the player\'s', () => {
        const d = piece({ eventTracks: [{ name: 'Bad', channel: 'not one', events: [{ beat: 0, name: 'Go' }] }] });
        const heard: string[] = [];
        getChannel('radio').on('Go', () => heard.push('radio'));
        getChannel(MUSIC_CHANNEL).on('Go', () => heard.push('music'));
        const ctx = new FakeAudioContext();
        const player = new MusicPlayer(d, host(ctx), 'Theme');
        player.channel = 'radio';
        player.play();
        for (let t = 0; t <= 0.2; t += 0.05) { ctx.currentTime = t; player.update(); }
        expect(heard).toEqual(['radio']);
    });
});
