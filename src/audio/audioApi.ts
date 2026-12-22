import { AudioManager } from './audioManager';
import type { Mixer } from './buses';
import type { ListenerNode } from '../core/scene/nodes/listenerNode';
import { unwrapScriptNode } from '../core/scene/nodes/nodeScripting';

/**
 * The audio stack as a script reaches it: `import { Audio } from 'cleo'`.
 *
 *     Audio.mixer.setVolume('music', -12, 2)   // the music bus to -12 dB over 2 s
 *     Audio.outputVolume = 0.5                 // the application's volume option
 *     Audio.listener = this.ears               // hear the scene from a Listener node
 *
 * (In a module that imports it, `Audio` is this object, not the browser's `Audio` element constructor.)
 */
export const Audio = {
    /** The project's mixer: bus faders, mutes and sends, as the application changes them. */
    get mixer(): Mixer { return AudioManager.Instance.mixer; },
    /** The registry of samples, for what the mixer does not cover. */
    get manager(): AudioManager { return AudioManager.Instance; },
    /**
     * The Listener node to hear the scene from, over whichever comes first in the tree; null leaves it to the scene
     * (the first active Listener, else the camera). One that is removed or turned off is passed over the same way.
     */
    get listener(): ListenerNode | null { return AudioManager.Instance.chosenListener; },
    set listener(node: ListenerNode | null) { AudioManager.Instance.chosenListener = node ? unwrapScriptNode(node) : null; },
    /** The volume after the master bus, 0..1: an application's own volume option. */
    get outputVolume(): number { return AudioManager.Instance.mixer.masterVolume; },
    set outputVolume(value: number) { AudioManager.Instance.mixer.masterVolume = value; },
};
