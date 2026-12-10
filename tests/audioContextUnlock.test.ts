import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Howler } from 'howler';
import { AudioManager } from '../src/audio/audioManager';
import { Mixer } from '../src/audio/buses';
import { FakeAudioContext } from './helpers/fakeAudioContext';

// howler's first Howl "unlocks" audio, and for old Mobile Safari it then unloaded whenever the context was not at
// 44.1 kHz (every 48 kHz PC): closed the context and made a new one. The mixer's buses stayed on the closed one, so
// the next sample's rack (built on the new one) could not connect to its bus: "Failed to execute 'connect' on
// 'AudioNode': cannot connect to an AudioNode belonging to a different audio context", and the import failed.

class ClosableContext extends FakeAudioContext {
    closed = false;
    close(): Promise<void> { this.closed = true; this.state = 'closed'; return Promise.resolve(); }
}

const H = Howler as unknown as Record<string, any>;
const G = globalThis as unknown as Record<string, any>;
let saved: Record<string, unknown>;

beforeEach(() => {
    saved = { ctx: H.ctx, masterGain: H.masterGain, usingWebAudio: H.usingWebAudio, audioUnlocked: H._audioUnlocked, document: G.document };
    // The unlock listens for the first touch, click or key on the page.
    G.document ??= { addEventListener() {}, removeEventListener() {} };
});

afterEach(() => {
    H.ctx = saved.ctx; H.masterGain = saved.masterGain; H.usingWebAudio = saved.usingWebAudio; H._audioUnlocked = saved.audioUnlocked;
    G.document = saved.document;
});

describe('the audio context', () => {
    it('stays the same one when howler unlocks audio at 48 kHz', () => {
        const ctx = new ClosableContext();
        expect(ctx.sampleRate).toBe(48000);
        H.ctx = ctx;
        H.masterGain = ctx.createGain();
        H.usingWebAudio = true;
        H._audioUnlocked = false;
        void AudioManager.Instance;
        H._unlockAudio();
        expect(H.ctx).toBe(ctx);
        expect(ctx.closed).toBe(false);
    });

    it('has the mixer build its buses again on a context that replaced theirs, and say so', () => {
        const a = new FakeAudioContext();
        H.ctx = a; H.masterGain = a.createGain();
        const mixer = new Mixer();
        expect((mixer.inputFor('sfx') as unknown as { context: unknown }).context).toBe(a);
        let rewired = 0;
        mixer.onRoutesChanged(() => { rewired++; });
        const b = new FakeAudioContext();
        H.ctx = b; H.masterGain = b.createGain();
        expect((mixer.inputFor('sfx') as unknown as { context: unknown }).context).toBe(b);
        expect(rewired).toBe(1);
        // Once on the live context, no more rebuilds.
        mixer.inputFor('music');
        expect(rewired).toBe(1);
    });
});
