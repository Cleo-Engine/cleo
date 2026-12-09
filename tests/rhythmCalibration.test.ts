import { afterEach, describe, expect, it } from 'vitest';
import { CalibrationSession, tapOffset, MAX_TAP_SPREAD } from '../src/audio/rhythm/calibration';
import { configureRhythm, parseRhythmSettings, Rhythm, rhythmOffsets } from '../src/audio/rhythm/rhythmApi';
import { resetPlayerPrefs } from '../src/core/save/playerPrefs';
import { mad, median } from '../src/core/math';
import { buildCalibrationScreen } from '../src/modules/gameUi/rhythmCalibration';

// The player's timing calibration: the tap test's arithmetic, the session the screen steps, the offsets kept in the
// player's preferences over the project's defaults, and the screen's node tree.

/** A seeded jitter in [-1, 1]. */
function jitter(seed: number): () => number {
    let s = seed;
    return () => { s = (s * 16807) % 2147483647; return (s / 2147483647) * 2 - 1; };
}

describe('the tap test', () => {
    const clicks = Array.from({ length: 24 }, (_, k) => 1 + k * 0.6);

    it('finds how late the taps land, past the warm-up', () => {
        const r = jitter(7);
        const taps = clicks.slice(0, 20).map((c, i) => c + (i < 4 ? 0.2 : 0.04 + r() * 0.006));
        const fit = tapOffset(clicks, taps)!;
        expect(fit.offset).toBeCloseTo(0.04, 2);
        expect(fit.used).toBe(16);
        expect(fit.spread).toBeLessThan(0.006);
    });

    it('drops taps far from the rest, and gives up with too few', () => {
        const taps = clicks.slice(0, 14).map((c, i) => c + (i === 9 ? -0.25 : i === 11 ? 0.17 : 0.03));
        const fit = tapOffset(clicks, taps)!;
        expect(fit.offset).toBeCloseTo(0.03, 9);
        expect(fit.rejected).toBe(2);
        expect(tapOffset(clicks, taps.slice(0, 6))).toBeNull();
        expect(tapOffset([], taps)).toBeNull();
    });

    it('takes early taps as negative', () => {
        const taps = clicks.slice(0, 12).map(c => c - 0.02);
        expect(tapOffset(clicks, taps)!.offset).toBeCloseTo(-0.02, 9);
    });

    it('has a median and a median absolute deviation in the math module', () => {
        expect(median([3, 1, 2])).toBe(2);
        expect(median([4, 1, 2, 3])).toBe(2.5);
        expect(median([])).toBe(0);
        expect(mad([1, 1, 2, 2, 4, 6, 9])).toBe(1);
    });
});

describe('a calibration session', () => {
    it('steps from taps to the flash, the audio offset found', () => {
        const s = new CalibrationSession(10, { bpm: 100, taps: 12, warmup: 2 });
        expect(s.step).toBe('audio');
        expect(s.clicksBetween(10, 11.25)).toEqual([0, 1, 2]);
        let moved = false;
        for (let k = 0; k < 12; k++) moved = s.tap(s.clickAt(k) + 0.035) || moved;
        expect(moved).toBe(true);
        expect(s.step).toBe('visual');
        expect(s.result.audioOffset).toBe(35);
        s.next();
        expect(s.step).toBe('done');
    });

    it('starts the taps over when they are too uneven', () => {
        const s = new CalibrationSession(0, { taps: 10, warmup: 0 });
        const r = jitter(3);
        for (let k = 0; k < 10; k++) s.tap(s.clickAt(k) + r() * (MAX_TAP_SPREAD * 4));
        expect(s.step).toBe('audio');
        expect(s.retries).toBe(1);
        expect(s.tapCount).toBe(0);
    });

    it('lights the flash for the time seen, the visual offset added', () => {
        const s = new CalibrationSession(0, { bpm: 60, steps: ['visual'] });
        expect(s.step).toBe('visual');
        expect(s.flashOn(1.01)).toBe(true);
        expect(s.flashOn(1.2)).toBe(false);
        s.visualOffset = 150;                 // what is seen now is 150 ms on
        expect(s.flashOn(0.9)).toBe(true);
        expect(s.flashOn(1.01)).toBe(false);
    });
});

describe('Rhythm', () => {
    afterEach(() => { resetPlayerPrefs(); configureRhythm(undefined); });

    it('keeps the player\'s offsets over the project\'s defaults', () => {
        configureRhythm({ audioOffset: 20, visualOffset: -10 });
        expect([Rhythm.audioOffset, Rhythm.visualOffset]).toEqual([20, -10]);
        Rhythm.audioOffset = 35;
        expect(Rhythm.audioOffset).toBe(35);
        expect(rhythmOffsets()).toEqual({ audio: 0.035, visual: -0.01 });
        Rhythm.reset();
        expect(Rhythm.audioOffset).toBe(20);
    });

    it('reads settings from anything, clamped', () => {
        expect(parseRhythmSettings({ audioOffset: 9000, visualOffset: 'x' })).toEqual({ audioOffset: 500, visualOffset: 0 });
        expect(parseRhythmSettings(null)).toEqual({ audioOffset: 0, visualOffset: 0 });
    });

    it('cannot calibrate with no scene playing', async () => {
        await expect(Rhythm.calibrate()).resolves.toBeNull();
    });
});

describe('the calibration screen', () => {
    it('is a screen of UI nodes: a panel with the words, the flash, the slider and the buttons', () => {
        const s = buildCalibrationScreen();
        expect(s.root.nodeType).toBe('uiRoot');
        expect(s.root.visible).toBe(false);
        expect(s.slider.visible).toBe(false);
        expect(s.done.disabled).toBe(true);
        const names: string[] = [];
        const walk = (n: any) => { names.push(n.name); for (const c of n.children) walk(c); };
        walk(s.root);
        expect(names).toEqual(expect.arrayContaining(['Backdrop', 'Panel', 'Title', 'Body', 'Flash', 'Status', 'Visual Offset', 'Cancel', 'Skip', 'Done']));
        expect(s.body.textKey).toBe('rhythm.calibrate.audio');
    });
});
