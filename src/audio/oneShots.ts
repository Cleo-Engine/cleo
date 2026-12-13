/**
 * One-shots: a sample played once, where something happened, by nobody's node — a footstep, a crate hitting the floor.
 * Each plays a voice of the sample itself (so its bus, its effects, the ducking and a movie's recorder all apply), placed
 * in the world or unplaced, with its own level and a random pitch and volume. A sample has at most
 * {@link ONE_SHOTS_PER_SAMPLE} going at once: a new one takes the place of the oldest, faded out in 30 ms so the cut
 * does not click — a rain of impacts never piles up voices.
 */

import type { Sound } from './sound';
import { DEFAULT_SPATIAL_SETTINGS, type SpatialSettings } from './soundSettings';
import { clamp01 } from '../core/math';

/** The most one-shots of one sample sounding at once. */
export const ONE_SHOTS_PER_SAMPLE = 8;
const STEAL_RAMP = 0.03;

/** How a one-shot is heard from afar: a footstep or a knock carries some tens of metres. */
export const ONE_SHOT_SPATIAL: SpatialSettings = { ...DEFAULT_SPATIAL_SETTINGS, refDistance: 1.5, maxDistance: 40 };

export interface OneShotOptions {
    /** `''` (the default) the whole sample, a slice's name, or `'*'` a random slice, never the one before. */
    slice?: string;
    /** 0..1 linear, on top of the sample's own volume. */
    volume?: number;
    /** Semitones: the pitch moves by up to this much, either way. */
    pitchVariation?: number;
    /** 0..1: quieter by a random share up to this. */
    volumeVariation?: number;
    /** How it falls off with distance, when placed. */
    spatial?: SpatialSettings;
    /** For tests: the random numbers, 0..1. */
    random?: () => number;
}

export class OneShots {
    /** Each sample's voices, oldest first. */
    private readonly _voices = new Map<string, number[]>();
    /** The slice each sample's last random play took, so the next is another. */
    private readonly _lastSlice = new Map<string, string>();

    constructor(private readonly _sound: (sampleId: string) => Sound | undefined) {}

    /**
     * Play `sampleId` once at `position` (world space), or unplaced with `null`. Returns the voice's id, or null when the
     * sample is missing or cannot play.
     */
    public play(sampleId: string, position: ArrayLike<number> | null, options: OneShotOptions = {}): number | null {
        const sound = this._sound(sampleId);
        if (!sound) return null;
        const random = options.random ?? Math.random;
        let list = this._voices.get(sampleId);
        if (!list) { list = []; this._voices.set(sampleId, list); }
        // Forget the ones that ended, then make room.
        let kept = 0;
        for (const id of list) if (sound.voiceAlive(id)) list[kept++] = id;
        list.length = kept;
        while (list.length >= ONE_SHOTS_PER_SAMPLE) sound.stopVoice(list.shift()!, STEAL_RAMP);

        const slice = this._pickSlice(sampleId, sound, options.slice ?? '', random);
        const id = sound.play(slice ?? undefined);
        if (id === null) return null;
        list.push(id);

        const varied = (options.volumeVariation ?? 0) > 0 ? 1 - random() * clamp01(options.volumeVariation!) : 1;
        sound.setVoiceLoop(id, false);
        sound.setVoiceVolume(id, sound.settings.volume * clamp01(options.volume ?? 1) * varied);
        const pitch = options.pitchVariation ?? 0;
        const rate = pitch > 0 ? Math.pow(2, (random() * 2 - 1) * pitch / 12) : 1;
        if (rate !== 1) sound.setVoiceRate(id, rate);
        if (position) {
            sound.setVoiceSpatial(id, options.spatial ?? ONE_SHOT_SPATIAL);
            sound.setVoicePosition(id, position[0], position[1], position[2]);
        } else {
            sound.setVoicePan(id, sound.settings.pan);
        }
        if (slice) sound.fadeSliceEnd(id, slice, rate);
        return id;
    }

    /** How many one-shots of `sampleId` are going (playing or about to end). */
    public active(sampleId: string): number {
        const sound = this._sound(sampleId);
        const list = this._voices.get(sampleId);
        if (!sound || !list) return 0;
        return list.filter(id => sound.voiceAlive(id)).length;
    }

    /** Stop every one-shot (a scene closing). */
    public stopAll(): void {
        for (const [sampleId, list] of this._voices) {
            const sound = this._sound(sampleId);
            if (sound) for (const id of list) sound.stopVoice(id, STEAL_RAMP);
        }
        this._voices.clear();
    }

    private _pickSlice(sampleId: string, sound: Sound, want: string, random: () => number): string | null {
        if (!want) return null;
        const names = sound.slices.map(s => s.name);
        if (want !== '*') return names.includes(want) ? want : null;
        if (!names.length) return null;
        const last = this._lastSlice.get(sampleId);
        const pool = names.length > 1 && last ? names.filter(n => n !== last) : names;
        const pick = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
        this._lastSlice.set(sampleId, pick);
        return pick;
    }
}
