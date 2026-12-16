/**
 * `Captions`, for scripts and an application's settings menu: whether captions show, the sound captions, their size and
 * backing — the player's choice, kept between sessions in the application's save storage (core/save/playerPrefs.ts),
 * over the project's defaults (`config.audio.captions`) — and captions of the script's own.
 */

import { captionStore, parseCaptionSettings, type CaptionSettings, type CaptionShowOptions, type CaptionSize, type CaptionEntry } from './captions';
import { onPlayerPrefs, playerPref, setPlayerPref } from '../core/save/playerPrefs';

let defaults: CaptionSettings = parseCaptionSettings(undefined);

/** What the player may change, by its key in the player preferences. */
const PREF = { enabled: 'captions.enabled', sfx: 'captions.sfx', size: 'captions.size', background: 'captions.background' } as const;

function apply(): void {
    captionStore.settings = parseCaptionSettings({
        ...defaults,
        enabled: playerPref(PREF.enabled, defaults.enabled),
        sfx: playerPref(PREF.sfx, defaults.sfx),
        size: playerPref(PREF.size, defaults.size),
        background: playerPref(PREF.background, defaults.background),
    });
}

onPlayerPrefs(apply);

/** The project's caption defaults (AudioManager.configure gives them; the player's choice still wins). */
export function configureCaptions(raw: unknown): void {
    defaults = parseCaptionSettings(raw);
    apply();
}

export const Captions = {
    /** Captions shown at all: the player's choice, kept between sessions. */
    get enabled(): boolean { return captionStore.settings.enabled; },
    set enabled(v: boolean) { setPlayerPref(PREF.enabled, !!v); apply(); },
    /** Sound captions too ("[door creaks]"). */
    get sfx(): boolean { return captionStore.settings.sfx; },
    set sfx(v: boolean) { setPlayerPref(PREF.sfx, !!v); apply(); },
    /** 'small', 'medium' or 'large'. */
    get size(): CaptionSize { return captionStore.settings.size; },
    set size(v: CaptionSize) { setPlayerPref(PREF.size, v); apply(); },
    /** 0..1: how opaque the band behind the text is. */
    get background(): number { return captionStore.settings.background; },
    set background(v: number) { setPlayerPref(PREF.background, v); apply(); },
    /** Every setting in force now. */
    get settings(): CaptionSettings { return captionStore.settings; },
    /** Show a caption of the script's own (a narrator, a sign read aloud). Returns its id for `remove`. */
    show(text: string, options?: CaptionShowOptions): number { return captionStore.show(text, options); },
    remove(id: number): void { captionStore.remove(id); },
    clear(): void { captionStore.clear(); },
    /** What shows now. */
    get visible(): CaptionEntry[] { return captionStore.visible(); },
};
