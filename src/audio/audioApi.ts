import { AudioManager } from './audioManager';
import type { Mixer } from './buses';

/**
 * The audio stack as a script reaches it: `import { Audio } from 'cleo'`.
 *
 *     Audio.mixer.setVolume('music', -12, 2)   // the music bus to -12 dB over 2 s
 *     Audio.outputVolume = 0.5                 // the application's volume option
 *
 * (In a module that imports it, `Audio` is this object, not the browser's `Audio` element constructor.)
 */
export const Audio = {
    /** The project's mixer: bus faders, mutes and sends, as the application changes them. */
    get mixer(): Mixer { return AudioManager.Instance.mixer; },
    /** The registry of samples, for what the mixer does not cover. */
    get manager(): AudioManager { return AudioManager.Instance; },
    /** The volume after the master bus, 0..1: an application's own volume option. */
    get outputVolume(): number { return AudioManager.Instance.mixer.masterVolume; },
    set outputVolume(value: number) { AudioManager.Instance.mixer.masterVolume = value; },
};
