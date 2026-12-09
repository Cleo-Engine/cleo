import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAudioContext } from './helpers/fakeAudioContext';

const fakeHowler = vi.hoisted(() => ({
    ctx: null as unknown,
    masterGain: null as unknown,
    noAudio: false,
    autoSuspend: true,
    _volume: 1,
    volume(v?: number) { if (typeof v === 'number') this._volume = v; return this._volume; },
    mute() { /* */ },
}));
vi.mock('howler', () => ({ Howler: fakeHowler, Howl: class {} }));

import { AudioManager } from '../src/audio/audioManager';
import { AudioClock } from '../src/audio/audioClock';
import { InputSystem } from '../src/input/inputSystem';
import type { InputPress } from '../src/input/resolveActions';
import { MusicNode } from '../src/core/scene/nodes/musicNode';
import { RhythmNode } from '../src/core/scene/nodes/rhythmNode';
import { Node } from '../src/core/scene/nodes/node';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { parseMusic, type MusicData } from '../src/audio/music/musicData';
import { RHYTHM_CHANNEL } from '../src/audio/audioEvents';
import { getChannel } from '../src/core/events/hub';
import { Rhythm } from '../src/audio/rhythm/rhythmApi';
import { resetPlayerPrefs } from '../src/core/save/playerPrefs';

// A Rhythm node over a Music node, on a fake audio context whose clock the test moves: notes laid on the song's
// passes, presses judged at their own times, the calibration taken off, judgements kept through a pause.

// 120 bpm: a beat is 0.5 s. One looping section of 2 bars (4 s). No stems: the song's clock runs silent.
const song = (loop = true): MusicData => parseMusic({
    tempo: 120, beatsPerBar: 4, start: 'main',
    sections: [{ id: 'main', name: 'Main', startBar: 1, bars: 2, loop }],
    charts: [{
        id: 'easy', name: 'Easy', lanes: [{ id: 'l', name: 'Left' }, { id: 'r', name: 'Right' }],
        notes: [{ beat: 0, lane: 0 }, { beat: 2, lane: 1 }, { beat: 4, lane: 0 }, { beat: 6, lane: 1, length: 1 }],
    }],
});

const LEAD = 0.05;                     // play() at time 0 starts the song here
let ctx: FakeAudioContext;
let perf = 1000;
const pending = new Map<string, InputPress[]>();

/** Move both clocks to audio time `t` (heard = rendered: no output delay). */
function at(t: number) {
    ctx.currentTime = t;
    perf = 1000 + t * 1000;
    ctx.outputTimestamp = { contextTime: t, performanceTime: perf };
}
const perfOf = (t: number) => 1000 + t * 1000;

/** A frame at audio time `t`: the presses given, then the music's clock and the judge. */
function frame(music: MusicNode, rhythm: RhythmNode, t: number, presses: Record<string, number[]> = {}) {
    pending.clear();
    for (const [action, times] of Object.entries(presses)) pending.set(action, times.map(p => ({ time: perfOf(p), down: true, device: 'key' })));
    at(t);
    rhythm.judgeFrame();
    music.frame(false);
}

function setup(loop = true) {
    const music = new MusicNode('Score', { music: song(loop), playOnStart: false });
    const rhythm = new RhythmNode('Chart', { laneActions: ['Left', 'Right'] });
    music.addChild(rhythm);
    at(0);
    music.play();
    return { music, rhythm };
}

const offs: (() => void)[] = [];
function listen(names: string[]) {
    const log: string[] = [];
    for (const name of names) offs.push(getChannel(RHYTHM_CHANNEL).on(name, (info: any) => log.push(`${name}:${info.lane}:${info.judgement ?? '-'}`)));
    return log;
}

beforeEach(() => {
    ctx = new FakeAudioContext();
    fakeHowler.ctx = ctx;
    fakeHowler.masterGain = ctx.createGain();
    (AudioManager.Instance as any)._clock = new AudioClock(() => ctx as any, () => perf);
    vi.spyOn(InputSystem.instance, 'frameTime', 'get').mockImplementation(() => perf);
    vi.spyOn(InputSystem.instance, 'presses').mockImplementation((action: string) => pending.get(action) ?? []);
    resetPlayerPrefs();
    Rhythm.reset();
});
afterEach(() => { for (const off of offs.splice(0)) off(); vi.restoreAllMocks(); });

describe('the notes ahead', () => {
    it('lays the chart on the song: each note at its time, the next pass after', () => {
        const { music, rhythm } = setup();
        frame(music, rhythm, 0.01);
        const ahead = rhythm.upcoming(5);
        expect(ahead.map(n => [n.id, n.lane, +n.at.toFixed(3)])).toEqual([
            ['1.0.0', 0, 0.05], ['1.0.1', 1, 1.05], ['1.0.2', 0, 2.05], ['1.0.3', 1, 3.05], ['1.1.0', 0, 4.05],
        ]);
        expect(ahead[0].timeUntil).toBeCloseTo(0.04, 6);
        expect(ahead[3]).toMatchObject({ hold: true, state: 'pending' });
        expect(ahead[3].endUntil - ahead[3].timeUntil).toBeCloseTo(0.5, 6);
        expect(rhythm.upcoming(5, 1).map(n => n.id)).toEqual(['1.0.1', '1.0.3']);
    });

    it('places notes for what is seen: the visual calibration moves them', () => {
        const { music, rhythm } = setup();
        frame(music, rhythm, 0.01);
        Rhythm.visualOffset = 20;
        expect(rhythm.upcoming(1)[0].timeUntil).toBeCloseTo(0.02, 6);
    });
});

describe('judging', () => {
    it('hits a note pressed near its time, misses one left alone, and keeps score', () => {
        const { music, rhythm } = setup();
        const log = listen(['Hit', 'Miss', 'Judgement']);
        frame(music, rhythm, 0.06, { Left: [0.058] });            // 8 ms late
        expect(log).toEqual(['Hit:0:Perfect', 'Judgement:0:Perfect']);
        frame(music, rhythm, 1.3);                                // the Right note at 1.05 went by
        expect(log.slice(2)).toEqual(['Miss:1:Miss', 'Judgement:1:Miss']);
        expect([rhythm.judged, rhythm.combo, rhythm.counts.Perfect, rhythm.counts.Miss]).toEqual([2, 0, 1, 1]);
        expect(rhythm.accuracy).toBeCloseTo(0.5, 9);
        expect(rhythm.upcoming(0.1).find(n => n.id === '1.0.0')).toBeUndefined();
    });

    it('takes the player\'s audio calibration off each press', () => {
        const { music, rhythm } = setup();
        Rhythm.audioOffset = 40;
        const log = listen(['Hit']);
        frame(music, rhythm, 0.1, { Left: [0.09] });              // 40 ms late as pressed: on time as heard
        expect(log).toEqual(['Hit:0:Perfect']);
    });

    it('judges the next pass of a loop as new notes', () => {
        const { music, rhythm } = setup();
        const log = listen(['Hit']);
        for (let t = 0.01; t < 4; t += 0.1) frame(music, rhythm, t);
        frame(music, rhythm, 4.06, { Left: [4.05] });
        expect(log).toEqual(['Hit:0:Perfect']);
    });

    it('keeps a note judged before a pause judged after it', () => {
        const { music, rhythm } = setup();
        const log = listen(['Hit', 'Miss']);
        frame(music, rhythm, 0.06, { Left: [0.05] });
        frame(music, rhythm, 0.97, { Right: [0.97] });           // the 1.05 note, 80 ms early
        music.pause();
        for (let t = 1; t < 10; t += 0.5) frame(music, rhythm, t);
        music.resume();                                           // from where it was: just before that note
        // That note is heard again at 9.63: judged before the pause, it is not missed now. (The next, at 10.63, is
        // still to come.)
        for (let t = 10; t < 10.7; t += 0.05) frame(music, rhythm, t);
        expect(log).toEqual(['Hit:0:Perfect', 'Hit:1:Good']);
    });

    it('takes a script\'s own presses', () => {
        const { music, rhythm } = setup();
        const log = listen(['Hit']);
        at(1.04);
        rhythm.press(1, perfOf(1.04));
        frame(music, rhythm, 1.06);
        expect(log).toEqual(['Hit:1:Perfect']);
    });

    it('ends the chart when the song ends with every note judged', () => {
        const { music, rhythm } = setup(false);
        const log = listen(['ChartEnd', 'Miss']);
        for (let t = 0.01; t < 5; t += 0.1) frame(music, rhythm, t);
        expect(log.filter(l => l.startsWith('Miss'))).toHaveLength(4);
        expect(log.filter(l => l.startsWith('ChartEnd'))).toHaveLength(1);
    });
});

describe('a Rhythm node', () => {
    it('keeps its settings through a save', async () => {
        const node = new RhythmNode('Chart', {
            musicNodeId: 'score', chart: 'Hard', laneActions: ['A', '', 'C'], windows: { perfect: 30, bad: 150 },
            lookahead: 2, assistTick: true, assistVolume: 0.5,
        });
        const json = await node.serialize() as any;
        const root = new Node('root');
        parseNodeJson(root, json);
        const back = root.children[0] as RhythmNode;
        expect(back).toBeInstanceOf(RhythmNode);
        expect([back.musicNodeId, back.chart, back.laneActions, back.lookahead, back.assistTick, back.assistVolume])
            .toEqual(['score', 'Hard', ['A', '', 'C'], 2, true, 0.5]);
        expect(back.windows).toMatchObject({ perfect: 30, bad: 150 });
    });

    it('fires on the channel it names, else on rhythm, and keeps it through a save', async () => {
        const { music, rhythm } = setup();
        rhythm.channel = 'drums';
        const heard: string[] = [];
        offs.push(getChannel('drums').on('*', (info: any) => heard.push(`${info.event}:${info.lane}`)));
        const onRhythm = listen(['Hit']);
        frame(music, rhythm, 0.06, { Left: [0.058] });
        expect(heard).toEqual(['ChartStart:-1', 'Hit:0', 'Judgement:0']);
        expect(onRhythm).toEqual([]);
        rhythm.channel = 'not a channel';
        expect(rhythm.eventChannel).toBe(RHYTHM_CHANNEL);
        rhythm.channel = 'drums';
        const root = new Node('root');
        parseNodeJson(root, await rhythm.serialize());
        expect((root.children[0] as RhythmNode).channel).toBe('drums');
        expect(((await new RhythmNode('Plain').serialize()) as any).rhythm.channel).toBeUndefined();
    });

    it('keeps its windows in order', () => {
        const node = new RhythmNode('Chart', { windows: { perfect: 80, great: 40 } });
        expect(node.windows.great).toBeGreaterThanOrEqual(node.windows.perfect);
        expect(node.windows.bad).toBeGreaterThanOrEqual(node.windows.good);
    });
});
