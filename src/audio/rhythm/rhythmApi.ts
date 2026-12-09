/**
 * `Rhythm`, for scripts and a game's settings menu: the player's timing calibration, kept between sessions in the
 * game's save storage (core/save/playerPrefs.ts), over the project's defaults.
 *
 *   * `audioOffset` (ms): how much later than the audio clock says the player's presses land when they press in time
 *     with what they hear: the output delay the browser does not report plus their input's own delay. Taken off every
 *     press before it is judged (Rhythm node, `MusicNode.timeOfPress`).
 *   * `visualOffset` (ms): how much later than it is drawn a frame reaches the eye, against what is heard. Added to
 *     the time notes are placed for (`RhythmNode.upcoming`), so they cross the line as their sound is heard.
 *
 * A tap test measures the first, a flash matched to a click the second.
 */

import { onPlayerPrefs, playerPref, setPlayerPref } from '../../core/save/playerPrefs';
import { clamp, finiteOr } from '../../core/math';
import { featureFactory } from '../../core/features/registry';
import { Logger } from '../../core/logger';
import type { CalibrationOptions } from './calibration';

/** What `Rhythm.calibrate` takes: the session's options, and the theme styles its screen's parts take. */
export interface RhythmCalibrateOptions extends CalibrationOptions {
    styles?: { panel?: string; title?: string; text?: string; button?: string };
}

/** The project's defaults for the player's calibration (`config.audio.rhythm`). */
export interface RhythmSettings {
    /** Milliseconds, -500..500. */
    audioOffset: number;
    visualOffset: number;
}

export const DEFAULT_RHYTHM_SETTINGS: Readonly<RhythmSettings> = { audioOffset: 0, visualOffset: 0 };

const OFFSET_LIMIT = 500;

/** Read rhythm settings from anything: a missing or partial one reads as the defaults, every number clamped. */
export function parseRhythmSettings(raw: unknown): RhythmSettings {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    return {
        audioOffset: clamp(finiteOr(r.audioOffset, 0), -OFFSET_LIMIT, OFFSET_LIMIT),
        visualOffset: clamp(finiteOr(r.visualOffset, 0), -OFFSET_LIMIT, OFFSET_LIMIT),
    };
}

/** What the player may change, by its key in the player preferences. */
const PREF = { audioOffset: 'rhythm.audioOffset', visualOffset: 'rhythm.visualOffset' } as const;

let defaults: RhythmSettings = { ...DEFAULT_RHYTHM_SETTINGS };
let current: RhythmSettings = { ...DEFAULT_RHYTHM_SETTINGS };

function apply(): void {
    current = parseRhythmSettings({
        audioOffset: playerPref(PREF.audioOffset, defaults.audioOffset),
        visualOffset: playerPref(PREF.visualOffset, defaults.visualOffset),
    });
}

onPlayerPrefs(apply);

/** The project's calibration defaults (AudioManager.configure gives them; the player's own still wins). */
export function configureRhythm(raw: unknown): void {
    defaults = parseRhythmSettings(raw);
    apply();
}

/** The calibration in force now, in SECONDS: what the clock arithmetic takes. */
export function rhythmOffsets(): { audio: number; visual: number } {
    return { audio: current.audioOffset / 1000, visual: current.visualOffset / 1000 };
}

export const Rhythm = {
    /** Milliseconds the player's presses are taken back by before they are judged (-500..500). */
    get audioOffset(): number { return current.audioOffset; },
    set audioOffset(ms: number) { setPlayerPref(PREF.audioOffset, parseRhythmSettings({ audioOffset: ms }).audioOffset); apply(); },
    /** Milliseconds ahead notes are placed, so they reach the eye as their sound reaches the ear (-500..500). */
    get visualOffset(): number { return current.visualOffset; },
    set visualOffset(ms: number) { setPlayerPref(PREF.visualOffset, parseRhythmSettings({ visualOffset: ms }).visualOffset); apply(); },
    /** Both, as in force now. */
    get settings(): RhythmSettings { return { ...current }; },
    /** The project's defaults, the player's own choices forgotten. */
    reset(): void { setPlayerPref(PREF.audioOffset, undefined); setPlayerPref(PREF.visualOffset, undefined); apply(); },
    /**
     * Open the built-in calibration screen over the game (paused): the player taps along with a click track for the
     * audio offset, then matches a flash to the click for the visual one. Resolves with both (ms), saved, on Done; null
     * when they cancel, or when the game has no Game UI or no Web Audio. Call it from a menu: the browser lets sound
     * start only after the player has pressed something.
     */
    calibrate(options: RhythmCalibrateOptions = {}): Promise<{ audioOffset: number; visualOffset: number } | null> {
        const start = featureFactory<(o: RhythmCalibrateOptions) => Promise<{ audioOffset: number; visualOffset: number } | null>>('rhythmCalibration');
        if (!start) {
            Logger.warn('Rhythm.calibrate needs the Game UI feature (Options ▸ Project ▸ Features)', 'Audio');
            return Promise.resolve(null);
        }
        return start(options);
    },
};
