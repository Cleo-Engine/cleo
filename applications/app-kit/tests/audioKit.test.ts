import { describe, it, expect } from 'vitest';
import {
  DB_FLOOR, dbToGain, gainToDb, faderDb, faderPosition, semitonesToRate, rateToSemitones, logPosition, logValue,
  formatDb, formatHz, formatSeconds, formatSemitones, parseUnitValue,
} from '../src/audio/audioMath';
import { buildPeakPyramid, peaksInRange } from '../src/audio/peakPyramid';
import { meterPosition } from '../src/audio/LevelMeter';
import { fitMarks } from '../src/audio/Fader';
import { sliderScale, quantize } from '../src/ui/sliderScale';
import { moveItem, dropIndex } from '../src/ui/StackList';
import { axisPosition, axisValue } from '../src/ui/FunctionPlot';
import { dragRegion, hitRegion, rangeBetween, regionEdges } from '../src/timeline/regionMath';
import { barBeatAt, barTicks, barTime, formatBarBeat, formatTimeMs, rulerTicks, FINE_RULER_STEPS, snapToBar, snapToBeat } from '../src/timeline/timelineMath';

// The audio widgets' arithmetic: what a fader, a meter, a typed value, a waveform at any zoom, a stack's drag and a
// region's drag compute. Each widget is a thin drawing over these.

describe('decibels and the fader taper', () => {
  it('converts dB and gain, the floor being silence', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(DB_FLOOR)).toBe(0);
    expect(gainToDb(0)).toBe(DB_FLOOR);
    expect(gainToDb(dbToGain(-12))).toBeCloseTo(-12, 9);
  });

  it('gives the fader most of its travel for the levels a mix lives at', () => {
    expect(faderPosition(12)).toBe(1);
    expect(faderPosition(DB_FLOOR)).toBe(0);
    expect(faderPosition(0)).toBeGreaterThan(0.65);
    expect(faderPosition(0)).toBeLessThan(0.75);
    expect(faderPosition(-20)).toBeGreaterThan(0.35);
    for (const db of [-60, -24, -6, 0, 6]) expect(faderDb(faderPosition(db))).toBeCloseTo(db, 6);
    expect(faderDb(0)).toBe(DB_FLOOR);
  });

  it('converts semitones and rates, and log axes both ways', () => {
    expect(semitonesToRate(12)).toBeCloseTo(2, 9);
    expect(rateToSemitones(0.5)).toBeCloseTo(-12, 9);
    expect(logPosition(632.46, 20, 20000)).toBeCloseTo(0.5, 3);
    expect(logValue(logPosition(1234, 20, 20000), 20, 20000)).toBeCloseTo(1234, 6);
  });
});

describe('readouts and typed values', () => {
  it('format levels, frequencies, times and pitches', () => {
    expect(formatDb(-6)).toBe('-6.0 dB');
    expect(formatDb(3)).toBe('+3.0 dB');
    expect(formatDb(-0.04)).toBe('0.0 dB');
    expect(formatDb(DB_FLOOR)).toBe('-inf');
    expect(formatHz(250)).toBe('250 Hz');
    expect(formatHz(2500)).toBe('2.5 kHz');
    expect(formatHz(12000)).toBe('12 kHz');
    expect(formatSeconds(0.25)).toBe('250 ms');
    expect(formatSeconds(1.25)).toBe('1.25 s');
    expect(formatSemitones(-3)).toBe('-3 st');
  });

  it('read what a person types, with or without the unit', () => {
    expect(parseUnitValue('2k', 'hz')).toBe(2000);
    expect(parseUnitValue('2.5 kHz', 'hz')).toBe(2500);
    expect(parseUnitValue('440', 'hz')).toBe(440);
    expect(parseUnitValue('250 ms', 's')).toBe(0.25);
    expect(parseUnitValue('1.5s', 's')).toBe(1.5);
    expect(parseUnitValue('-6', 'db')).toBe(-6);
    expect(parseUnitValue('+3.0 dB', 'db')).toBe(3);
    expect(parseUnitValue('-inf', 'db')).toBe(DB_FLOOR);
    expect(parseUnitValue('50 %', '%')).toBe(0.5);
    expect(parseUnitValue('4:1', 'ratio')).toBe(4);
    expect(parseUnitValue('loud', 'db')).toBeNull();
    expect(parseUnitValue('3 ms', 'hz')).toBeNull();
  });

  it('round a mapped slider value onto its step without float dust', () => {
    expect(quantize(0.30000000000000004, 0.1)).toBe(0.3);
    expect(quantize(1234.5678, 10)).toBe(1230);
    const log = sliderScale('log', 20, 20000);
    expect(log.fromPosition(log.toPosition(1000))).toBeCloseTo(1000, 6);
    const fader = sliderScale('fader', DB_FLOOR, 12);
    expect(fader.toPosition(12)).toBe(1);
    const linear = sliderScale(undefined, 0, 10);
    expect(linear.toPosition(5)).toBe(0.5);
  });
});

describe('the peak pyramid', () => {
  const rate = 1000;
  const samples = new Float32Array(4096);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 10) * (i < 2048 ? 0.5 : 1);
  const pyramid = buildPeakPyramid([samples], rate, 64);

  it('halves its buckets at each level up to one', () => {
    expect(pyramid.levels[0].size).toBe(64);
    expect(pyramid.levels[0].min.length).toBe(64);
    expect(pyramid.levels.at(-1)!.min.length).toBe(1);
    expect(pyramid.levels.at(-1)!.max[0]).toBeCloseTo(1, 2);
    expect(pyramid.levels.at(-1)!.min[0]).toBeCloseTo(-1, 2);
  });

  it('reads the same envelope from the levels as from the samples', () => {
    const coarse = peaksInRange(pyramid, null, 0, 4096, 4);
    expect(coarse[1]).toBeCloseTo(0.5, 2);
    expect(coarse[7]).toBeCloseTo(1, 2);
    const fine = peaksInRange(pyramid, [samples], 100, 110, 10);
    for (let c = 0; c < 10; c++) {
      expect(fine[c * 2]).toBeCloseTo(samples[100 + c], 6);
      expect(fine[c * 2 + 1]).toBeCloseTo(samples[100 + c], 6);
    }
  });

  it('reads silence past the ends of the file', () => {
    const out = peaksInRange(pyramid, [samples], -500, -100, 4);
    expect([...out]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe('the meter', () => {
  it('gives the loud end more room and sits at the ends of its scale', () => {
    expect(meterPosition(-80)).toBe(0);
    expect(meterPosition(6)).toBe(1);
    expect(meterPosition(-20)).toBeGreaterThan(0.4);
    expect(meterPosition(-6) - meterPosition(-12)).toBeGreaterThan(meterPosition(-48) - meterPosition(-54));
  });
});

describe('the fader marks', () => {
  it('keep 0 dB and drop the ones a short fader has no room for', () => {
    const marks = [12, 6, 0, -6, -12, -24, -48];
    expect(fitMarks(marks, 12, 400)).toEqual(marks);
    const short = fitMarks(marks, 12, 60);
    expect(short).toContain(0);
    expect(short.length).toBeLessThan(marks.length);
  });
});

describe('a stack of cards', () => {
  it('moves an item, and drops it in the gap the pointer is over', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    const spans = [{ top: 0, bottom: 20 }, { top: 24, bottom: 44 }, { top: 48, bottom: 68 }];
    expect(dropIndex(spans, 5, 2)).toEqual({ gap: 0, to: 0 });
    expect(dropIndex(spans, 50, 0)).toEqual({ gap: 2, to: 1 });
    expect(dropIndex(spans, 90, 0)).toEqual({ gap: 3, to: 2 });
  });
});

describe('regions on a lane', () => {
  const regions = [{ start: 1, end: 2 }, { start: 3, end: 5 }];

  it('hits an edge before a body, and nothing between regions', () => {
    expect(hitRegion(regions, 1.01, 100)).toEqual({ index: 0, part: 'start' });
    expect(hitRegion(regions, 1.99, 100)).toEqual({ index: 0, part: 'end' });
    expect(hitRegion(regions, 4, 100)).toEqual({ index: 1, part: 'move' });
    expect(hitRegion(regions, 2.5, 100)).toBeNull();
  });

  it('moves a region inside the lane, and stops an edge short of the other', () => {
    expect(dragRegion(regions[0], 'move', -5, { min: 0, max: 10 })).toEqual({ start: 0, end: 1 });
    expect(dragRegion(regions[1], 'move', 9, { min: 0, max: 10 })).toEqual({ start: 8, end: 10 });
    expect(dragRegion(regions[0], 'start', 5, { minLength: 0.1 }).start).toBeCloseTo(1.9, 9);
    expect(dragRegion(regions[0], 'end', 0.37, { snap: t => Math.round(t * 2) / 2 }).end).toBe(2.5);
    expect(regionEdges(regions, 0)).toEqual([3, 5]);
    expect(rangeBetween(4, 2)).toEqual({ start: 2, end: 4 });
  });
});

describe('time and musical time', () => {
  const grid = { tempo: 120, beatsPerBar: 4, offset: 0.5 };

  it('counts bars and beats from where bar 1 falls', () => {
    expect(barTime(grid, 1)).toBe(0.5);
    expect(barTime(grid, 3, 2)).toBeCloseTo(0.5 + 4 + 0.5, 9);
    // 2.25 s past bar 1 at 0.5 s a beat is 4.5 beats: half a beat into bar 2.
    expect(barBeatAt(grid, 0.5 + 2.25)).toEqual({ bar: 2, beat: 1.5 });
    expect(formatBarBeat(grid, 0.5)).toBe('1.1');
    expect(formatBarBeat(grid, 0.5 + 2.125, true)).toBe('2.1.2');
    expect(snapToBeat(grid, 0.74)).toBeCloseTo(0.5, 9);
    // Bars are 2 s long from 0.5: 1.4 is nearer bar 1, 1.6 nearer bar 2.
    expect(snapToBar(grid, 1.4)).toBeCloseTo(0.5, 9);
    expect(snapToBar(grid, 1.6)).toBeCloseTo(2.5, 9);
  });

  it('labels bar lines on the ruler, more bars apart as it zooms out', () => {
    const near = barTicks(grid, 0, 8, 100);
    expect(near.filter(t => t.major).map(t => t.label)).toEqual(['1', '2', '3', '4']);
    expect(near.some(t => !t.major && Math.abs(t.t - 1) < 1e-9)).toBe(true);
    const far = barTicks(grid, 0, 60, 5);
    const labels = far.filter(t => t.major).map(t => Number(t.label));
    expect(labels[1] - labels[0]).toBeGreaterThan(1);
  });

  it('ticks down to the millisecond for a waveform, and writes milliseconds', () => {
    const ticks = rulerTicks(0, 0.01, 100000, 70, FINE_RULER_STEPS);
    expect(ticks.filter(t => t.major).length).toBeGreaterThan(3);
    expect(formatTimeMs(65.25)).toBe('01:05.250');
  });

  it('maps a plot axis both ways', () => {
    const axis = { min: 20, max: 20000, scale: 'log' as const };
    expect(axisValue(axis, axisPosition(axis, 440))).toBeCloseTo(440, 6);
    expect(axisPosition({ min: 0, max: 10 }, 2.5)).toBe(0.25);
  });
});
