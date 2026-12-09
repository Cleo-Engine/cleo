import { describe, expect, it } from 'vitest';
import { parseMusic } from '../src/audio/music/musicData';
import { tempoMap } from '../src/audio/music/tempoMap';
import { barBeatAt, crossings, sectionLength, sectionStart, trackCrossings, untilBoundary } from '../src/audio/music/musicTime';

// The tempo map: where beats and bars fall when the tempo or the meter changes. Without changes it is the constant
// arithmetic the music clock always used.

describe('a song without tempo changes', () => {
    const d = parseMusic({ tempo: 120, beatsPerBar: 4, sections: [{ id: 's', startBar: 3, bars: 2 }] });
    const map = tempoMap(d);

    it('is the constant arithmetic', () => {
        expect(map.constant).toBe(true);
        for (const beat of [0, 0.5, 3, 7.25, 100]) expect(map.secondsAtBeat(beat)).toBeCloseTo(beat * 0.5, 12);
        for (const t of [0, 0.3, 2, 9.9]) expect(map.beatAtSeconds(t)).toBeCloseTo(t * 2, 12);
        expect(map.beatAtBar(3)).toBe(8);
        expect(map.barAt(9.5)).toEqual({ bar: 3, beatInBar: 1.5, beatsPerBar: 4 });
        expect(sectionStart(d, d.sections[0])).toBeCloseTo(4, 12);
        expect(sectionLength(d, d.sections[0])).toBeCloseTo(4, 12);
    });

    it('keeps files without changes as they were', () => {
        expect('tempoChanges' in d).toBe(false);
        expect('meterChanges' in d).toBe(false);
        expect('charts' in d).toBe(false);
    });

    it('is cached per song object', () => {
        expect(tempoMap(d)).toBe(map);
    });
});

describe('tempo and meter changes', () => {
    // 120 bpm for 8 beats (4 s), then 60 bpm; 4/4 for 2 bars, then 3/4 from bar 3.
    const d = parseMusic({
        tempo: 120, beatsPerBar: 4,
        tempoChanges: [{ beat: 8, bpm: 60 }],
        meterChanges: [{ bar: 3, beatsPerBar: 3 }],
        sections: [{ id: 'a', name: 'A', startBar: 1, bars: 2 }, { id: 'b', name: 'B', startBar: 3, bars: 2 }],
        markers: [{ name: 'Drop', bar: 4, beat: 2 }],
    });
    const map = tempoMap(d);

    it('places beats by the tempo in force at each', () => {
        expect(map.constant).toBe(false);
        expect(map.secondsAtBeat(8)).toBeCloseTo(4, 12);
        expect(map.secondsAtBeat(10)).toBeCloseTo(6, 12);
        expect(map.beatAtSeconds(6)).toBeCloseTo(10, 12);
        expect(map.bpmAt(7.9)).toBe(120);
        expect(map.bpmAt(8)).toBe(60);
    });

    it('places bars by the meter in force at each', () => {
        expect(map.beatAtBar(3)).toBe(8);
        expect(map.beatAtBar(4)).toBe(11);
        expect(map.barAt(12)).toEqual({ bar: 4, beatInBar: 1, beatsPerBar: 3 });
        expect(barBeatAt(d, 7)).toEqual({ bar: 4, beat: 1 });       // song beat 11 at 7 s
        expect(barBeatAt(d, 8)).toEqual({ bar: 4, beat: 2 });
    });

    it('measures sections across the changes', () => {
        const [a, b] = d.sections;
        expect(sectionStart(d, b)).toBeCloseTo(4, 12);
        expect(sectionLength(d, a)).toBeCloseTo(4, 12);
        expect(sectionLength(d, b)).toBeCloseTo(6, 12);               // two bars of 3 beats at 60 bpm
    });

    it('lists the beats, bars and track events a stretch of a section passes, by its own tempo and meter', () => {
        const b = d.sections[1];
        const passed = crossings(d, b, 0, 4.5, true);
        expect(passed.map(c => `${c.kind}@${c.bar}.${c.beat}+${c.at}`)).toEqual([
            'Bar@1.1+0', 'Beat@1.1+0', 'Beat@1.2+1', 'Beat@1.3+2',
            'Bar@2.1+3', 'Beat@2.1+3', 'Beat@2.2+4',
        ]);
        // The old marker at bar 4 beat 2 is song beat 12, now an event of the Markers track: 4 s into section B.
        expect(d.eventTracks![0].events).toEqual([{ beat: 12, name: 'Drop' }]);
        const events = trackCrossings(d, b, 0, 4.5, true);
        expect(events.map(e => [e.track, e.index, +e.at.toFixed(9)])).toEqual([[0, 0, 4]]);
    });

    it('waits for the next beat or bar of the meter and tempo in force', () => {
        const b = d.sections[1];
        expect(untilBoundary(d, b, 0.25, 'beat')).toBeCloseTo(0.75, 12);
        expect(untilBoundary(d, b, 0.25, 'bar')).toBeCloseTo(2.75, 12);
        expect(untilBoundary(d, b, 3, 'bar')).toBeCloseTo(0, 12);
        expect(untilBoundary(d, b, 4, 'end')).toBeCloseTo(2, 12);
    });

    it('reads changes from anything: sorted, deduplicated, clamped', () => {
        const m = parseMusic({
            tempo: 100,
            tempoChanges: [{ beat: 16, bpm: 1000 }, { beat: 4, bpm: 90 }, { beat: 4, bpm: 80 }, { beat: 0, bpm: 50 }, { beat: 'x' }],
            meterChanges: [{ bar: 1, beatsPerBar: 3 }, { bar: 5, beatsPerBar: 40 }],
        });
        expect(m.tempoChanges).toEqual([{ beat: 4, bpm: 80 }, { beat: 16, bpm: 400 }]);
        expect(m.meterChanges).toEqual([{ bar: 5, beatsPerBar: 16 }]);
    });
});

describe('charts in a song', () => {
    it('reads a chart from anything: four lanes by default, notes in order, one per beat and lane, lanes in range', () => {
        const m = parseMusic({
            charts: [{
                name: 'Hard',
                notes: [
                    { beat: 2, lane: 1 }, { beat: 0.30000000000000004, lane: 9 }, { beat: 2, lane: 1, length: 1 },
                    { beat: -1, lane: 0 }, { beat: 1, lane: 0, length: 0.5, tag: 'flick' }, { beat: 'x' },
                ],
            }, { lanes: [{ name: 'Only' }] }],
        });
        const [hard, plain] = m.charts!;
        expect(hard.name).toBe('Hard');
        expect(hard.lanes.map(l => l.name)).toEqual(['Lane 1', 'Lane 2', 'Lane 3', 'Lane 4']);
        expect(hard.notes).toEqual([
            { beat: 0.3, lane: 3 },
            { beat: 1, lane: 0, length: 0.5, tag: 'flick' },
            { beat: 2, lane: 1 },
        ]);
        expect(plain.name).toBe('Chart');
        expect(plain.lanes).toHaveLength(1);
        expect(new Set([hard.id, plain.id, ...hard.lanes.map(l => l.id)]).size).toBe(6);
    });

    it('survives a save as it was', () => {
        const once = parseMusic({ charts: [{ id: 'c', name: 'Easy', lanes: [{ id: 'a', name: 'A' }], notes: [{ beat: 1, lane: 0 }] }] });
        expect(parseMusic(JSON.parse(JSON.stringify(once)))).toEqual(once);
    });
});
