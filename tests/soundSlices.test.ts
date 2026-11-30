import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { vec3 } from 'gl-matrix';
import { SoundNode, RANDOM_SLICE } from '../src/core/scene/nodes/soundNode';
import { AudioManager } from '../src/audio/audioManager';
import { normalizeSlices, parseSoundSettings, sliceNamed } from '../src/audio/soundSettings';
import { parseEventAction } from '../src/animation/eventActions';

/**
 * Sound SLICES: named portions of one sample, each played on its own. A Sound node plays the whole sample, one slice,
 * or a random one each play (never the one before), and a play can name its own slice and volume. Run against a fake
 * sample, as soundVoices.test.ts is: the node only talks to its sample through `play(slice)` and the per-voice calls.
 */

const STEPS = [
    { name: 'Step 1', start: 0.1, end: 0.4 },
    { name: 'Step 2', start: 0.6, end: 0.9 },
    { name: 'Step 3', start: 1.2, end: 1.5 },
    { name: 'Step 4', start: 1.8, end: 2.0 },
];

class FakeSample {
    public settings = { volume: 1, pan: 0, rate: 1, fadeOut: 0, slices: STEPS };
    public slices = STEPS;
    public duration = 3;
    public played: (string | undefined)[] = [];
    public volumes = new Map<number, number>();
    public seeks: [number, number][] = [];
    public declicks: string[] = [];
    private _next = 1;
    private _alive = new Set<number>();
    play(slice?: string): number { const id = this._next++; this._alive.add(id); this.played.push(slice); return id; }
    stop(id: number): void { this._alive.delete(id); }
    stopVoice(id: number): void { this._alive.delete(id); }
    voiceAlive(id: number): boolean { return this._alive.has(id); }
    voiceLevel(): number { return 1; }
    seek(): number { return 0; }
    seekVoice(id: number, seconds: number): void { this.seeks.push([id, seconds]); }
    setVoiceLoop(): void {}
    setVoiceVolume(id: number, volume: number): void { this.volumes.set(id, volume); }
    setVoiceRate(): void {}
    setVoicePan(): void {}
    setVoicePosition(): void {}
    setVoiceSpatial(): void {}
    fadeSliceEnd(_id: number, slice: string): void { this.declicks.push(slice); }
}

let sample: FakeSample;
const listener = vec3.create();
beforeEach(() => {
    sample = new FakeSample();
    vi.spyOn(AudioManager.Instance, 'getSound').mockImplementation(((id: string) => (id === 's' ? sample : undefined)) as any);
    vi.spyOn(AudioManager.Instance, 'listenerPosition', 'get').mockImplementation(() => listener);
});
afterEach(() => vi.restoreAllMocks());

const node = (options: ConstructorParameters<typeof SoundNode>[1] = {}) => new SoundNode('Footstep', { sampleId: 's', voices: 4, ...options });

describe('a sample\'s slices', () => {
    it('are read from anything: named, unique, at least a millisecond long, in their order', () => {
        expect(normalizeSlices([
            { name: ' Step 1 ', start: 0.1, end: 0.4 },
            { name: 'Step 1', start: 0.5, end: 0.6 },      // a repeat of a name
            { name: '', start: 0, end: 1 },                // no name
            { name: 'Empty', start: 1, end: 1 },           // no span
            { name: 'Back', start: -2, end: 0.2 },         // starts before the file
            'junk', null,
        ])).toEqual([{ name: 'Step 1', start: 0.1, end: 0.4 }, { name: 'Back', start: 0, end: 0.2 }]);
    });

    it('keep their level in dB, within ±24, and write none for 0', () => {
        expect(normalizeSlices([
            { name: 'a', start: 0, end: 1, gain: 6.5 },
            { name: 'b', start: 1, end: 2, gain: 40 },
            { name: 'c', start: 2, end: 3, gain: 0 },
        ])).toEqual([
            { name: 'a', start: 0, end: 1, gain: 6.5 },
            { name: 'b', start: 1, end: 2, gain: 24 },
            { name: 'c', start: 2, end: 3 },
        ]);
    });

    it('are absent, not empty, on a sample without any, so its file reads back unchanged', () => {
        expect('slices' in parseSoundSettings({ volume: 0.5 })).toBe(false);
        expect('slices' in parseSoundSettings({ slices: [] })).toBe(false);
        const s = parseSoundSettings({ slices: STEPS });
        expect(s.slices).toEqual(STEPS);
        expect(sliceNamed(s, 'Step 3')).toEqual(STEPS[2]);
        expect(sliceNamed(s, 'Step 9')).toBeUndefined();
    });
});

describe('a Sound node playing slices', () => {
    it('plays the whole sample by default', () => {
        node().play();
        expect(sample.played).toEqual([undefined]);
    });

    it('plays its one slice, faded out just before its end', () => {
        node({ slice: 'Step 2' }).play();
        expect(sample.played).toEqual(['Step 2']);
        expect(sample.declicks).toEqual(['Step 2']);
    });

    it('plays a different slice each time on Random, never the one before', () => {
        const n = node({ slice: RANDOM_SLICE });
        for (let i = 0; i < 200; i++) n.play();
        for (let i = 1; i < sample.played.length; i++) expect(sample.played[i]).not.toBe(sample.played[i - 1]);
        expect(new Set(sample.played)).toEqual(new Set(STEPS.map(s => s.name)));
    });

    it('takes a play\'s own slice and volume over its own, leaving the other voices as they were', () => {
        const n = node({ slice: RANDOM_SLICE, volume: 0.5 });
        n.play({ slice: 'Step 4', volume: 0.4, vary: false });
        n.play({ slice: '', volume: 1, vary: false });
        expect(sample.played).toEqual(['Step 4', undefined]);
        expect(sample.volumes.get(1)).toBeCloseTo(0.5 * 0.4);
        expect(sample.volumes.get(2)).toBeCloseTo(0.5);
    });

    it('plays the whole sample for a slice its sample does not have', () => {
        node({ slice: 'Step 9' }).play();
        expect(sample.played).toEqual([undefined]);
    });

    it('starts an offset play into its slice, not into the file', () => {
        node({ slice: 'Step 3' }).play({ offset: 0.1 });
        expect(sample.seeks[0][1]).toBeCloseTo(1.3);
    });

    it('keeps its slice through a save, and writes nothing for the whole sample', () => {
        const saved = (n: SoundNode) => (n as any)._serializePayload().sound;
        expect('slice' in saved(node())).toBe(false);
        expect(saved(node({ slice: RANDOM_SLICE })).slice).toBe(RANDOM_SLICE);
        expect(new SoundNode('x', saved(node({ slice: 'Step 1' }))).slice).toBe('Step 1');
    });

    it('lists its sample\'s slices', () => {
        expect(node().slices).toEqual(STEPS.map(s => s.name));
    });
});

describe('a clip\'s sound action', () => {
    it('can name a slice', () => {
        expect(parseEventAction({ kind: 'sound', target: 'Footsteps/Footstep', slice: ' * ' }))
            .toEqual({ kind: 'sound', target: 'Footsteps/Footstep', slice: '*' });
        expect(parseEventAction({ kind: 'sound', target: 'Footsteps/Footstep', slice: '' }))
            .toEqual({ kind: 'sound', target: 'Footsteps/Footstep' });
    });
});
