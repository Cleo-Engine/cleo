/**
 * A project's audio settings: everything about its sound that is not a sample, a node or an asset of its own. Studio
 * keeps it in `ProjectSettings/audio.json`; a published game gets it as `config.audio` (minus what only Studio
 * reads) and applies it before its first scene parses (`AudioManager.configure`).
 *
 * Pure and tolerant like soundSettings.ts: `parseAudioProjectSettings` reads a missing, partial or stale file as the
 * defaults, which reproduce how a project sounded before the file existed.
 */

import { clamp, finiteOr } from '../core/math';
import { defaultMixerConfig, parseMixerConfig } from './mixerConfig';
import type { MixerConfig } from './mixerConfig';
import { parseEnvironmentSetting, type EnvironmentSetting } from './reverbPresets';
import { DEFAULT_CAPTION_SETTINGS, parseCaptionSettings, type CaptionSettings } from './captions';
import { DEFAULT_RHYTHM_SETTINGS, parseRhythmSettings, type RhythmSettings } from './rhythm/rhythmApi';

/** How the 3D voices are spent. */
export interface SpatialBudget {
    /**
     * The most voices panned with HRTF at once (the nearest); the rest pan with equal power, which costs far less and
     * is hard to tell apart for a sound in the distance.
     */
    maxHrtfVoices: number;
    /** The most occlusion rays cast in one frame, shared by every occluding emitter. */
    occlusionRaysPerFrame: number;
}

export interface AudioProjectSettings {
    mixer: MixerConfig;
    spatial: SpatialBudget;
    /** The place's reverb where no reverb zone reaches the listener: a preset, or custom params. `none` by default. */
    environment: EnvironmentSetting;
    /**
     * The surface (a `.surface` asset's id) wherever nothing else says what the ground or a thing is made of: what a
     * footstep or a hit sounds like by default. Null for none.
     */
    defaultSurface: string | null;
    /** How captions start for a new player (each player's own choice is kept in their save storage). */
    captions: CaptionSettings;
    /** A new player's timing calibration for rhythm games (each player's own is kept in their save storage). */
    rhythm: RhythmSettings;
}

export const DEFAULT_SPATIAL_BUDGET: SpatialBudget = { maxHrtfVoices: 24, occlusionRaysPerFrame: 8 };

export function defaultAudioProjectSettings(): AudioProjectSettings {
    return { mixer: defaultMixerConfig(), spatial: { ...DEFAULT_SPATIAL_BUDGET }, environment: { preset: 'none' }, defaultSurface: null, captions: { ...DEFAULT_CAPTION_SETTINGS }, rhythm: { ...DEFAULT_RHYTHM_SETTINGS } };
}

export function parseSpatialBudget(raw: unknown): SpatialBudget {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<SpatialBudget>;
    return {
        maxHrtfVoices: Math.round(clamp(finiteOr(r.maxHrtfVoices, DEFAULT_SPATIAL_BUDGET.maxHrtfVoices), 0, 128)),
        occlusionRaysPerFrame: Math.round(clamp(finiteOr(r.occlusionRaysPerFrame, DEFAULT_SPATIAL_BUDGET.occlusionRaysPerFrame), 0, 64)),
    };
}

/** Read the settings from anything: a missing file, a partial one, one from an older or newer build. */
export function parseAudioProjectSettings(raw: unknown): AudioProjectSettings {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    return {
        mixer: parseMixerConfig(r.mixer), spatial: parseSpatialBudget(r.spatial), environment: parseEnvironmentSetting(r.environment),
        defaultSurface: typeof r.defaultSurface === 'string' && r.defaultSurface ? r.defaultSurface : null,
        captions: parseCaptionSettings(r.captions),
        rhythm: parseRhythmSettings(r.rhythm),
    };
}

/** Whether `settings` are the defaults: a project on them writes no file, and a published game ships none. */
export function isDefaultAudioProjectSettings(settings: AudioProjectSettings): boolean {
    return JSON.stringify(parseAudioProjectSettings(settings)) === JSON.stringify(parseAudioProjectSettings(defaultAudioProjectSettings()));
}
