import { describe, expect, it } from 'vitest';
import { GiCaptureMemory, captureBytes } from '../src/graphics/render/gi/giCaptureMemory';
import type { GiBake } from '../src/graphics/render/gi/giBakeFormat';

function bake(hitBytes: number): GiBake {
    return {
        counts: [1, 1, 1], rays: 64, captureResolution: 32, maxRayDistance: 50, size: [1, 1, 1], signature: [0, 0], scoped: true,
        probeData: new Float32Array(4), hitA: new Uint8Array(hitBytes), hitB: new Uint8Array(hitBytes), hitC: new Uint8Array(hitBytes),
    };
}

describe('GI capture memory', () => {
    it('hands a capture back only for the grid and placement it was taken for', () => {
        const memory = new GiCaptureMemory();
        memory.set('vol', 'key-a', [1, 2], bake(16));
        expect(memory.get('vol', 'key-a')?.signature).toEqual([1, 2]);
        expect(memory.get('vol', 'key-b')).toBeNull();
        expect(memory.get('other', 'key-a')).toBeNull();
    });

    it('replaces a volume\'s capture, and forgets one on delete and clear', () => {
        const memory = new GiCaptureMemory();
        memory.set('vol', 'k', [1, 1], bake(16));
        memory.set('vol', 'k', [2, 2], bake(32));
        expect(memory.size).toBe(1);
        expect(memory.get('vol', 'k')?.signature).toEqual([2, 2]);
        expect(memory.bytes).toBe(captureBytes(bake(32)));
        memory.delete('vol');
        expect(memory.has('vol')).toBe(false);
        expect(memory.bytes).toBe(0);
        memory.set('a', 'k', [0, 0], bake(8));
        memory.clear();
        expect(memory.size).toBe(0);
        expect(memory.bytes).toBe(0);
    });

    it('keeps to its budget, dropping the least recently used first', () => {
        const one = captureBytes(bake(100));
        const memory = new GiCaptureMemory(one * 2);
        memory.set('a', 'k', [0, 0], bake(100));
        memory.set('b', 'k', [0, 0], bake(100));
        // A use makes 'a' the most recent: 'b' goes when 'c' arrives.
        expect(memory.get('a', 'k')).not.toBeNull();
        memory.set('c', 'k', [0, 0], bake(100));
        expect(memory.has('a')).toBe(true);
        expect(memory.has('b')).toBe(false);
        expect(memory.has('c')).toBe(true);
        expect(memory.bytes).toBe(one * 2);
        // One bigger than the whole budget is not kept, and drops nothing.
        memory.set('huge', 'k', [0, 0], bake(1000));
        expect(memory.has('huge')).toBe(false);
        expect(memory.size).toBe(2);
    });
});
