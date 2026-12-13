import { describe, it, expect } from 'vitest';
import { bestMatchTile, resolveAutoTile, terrainMaskDistance } from '../src/graphics/tilemap/autotile';
import type { TerrainSet } from '../src/graphics/tilemap/tileset';

// A terrain set that leaves shapes out still draws its nearest tile there: the exact rule first, else the rule the
// fewest sides (then corners) away, the lower mask on a tie, rather than a hole in the map.

// Blob bits follow the neighbour ring: N=1, NE=2, E=4, SE=8, S=16, SW=32, W=64, NW=128.
const N = 1, NE = 2, E = 4, SE = 8, S = 16, W = 64;
const set = (kind: TerrainSet['kind'], tiles: Record<number, number[]>): TerrainSet => ({ id: 1, name: 't', kind, tiles });

describe('terrainMaskDistance', () => {
    it('counts a side twice a blob corner', () => {
        expect(terrainMaskDistance('blob', 0, N)).toBe(2);
        expect(terrainMaskDistance('blob', 0, NE)).toBe(1);
        expect(terrainMaskDistance('blob', N | E, N | E | NE)).toBe(1);
        expect(terrainMaskDistance('blob', N | E | S | W, 0)).toBe(8);
    });

    it('counts every bit of an edge or corner set as a side', () => {
        expect(terrainMaskDistance('edge', 0b0000, 0b0011)).toBe(4);
        expect(terrainMaskDistance('corner', 0b1000, 0b0000)).toBe(2);
        expect(terrainMaskDistance('edge', 7, 7)).toBe(0);
    });
});

describe('bestMatchTile', () => {
    it('takes the exact rule when there is one', () => {
        expect(bestMatchTile(set('edge', { 3: [7], 0: [1] }), 3)).toBe(7);
    });

    it('answers a blob mask with the edges-only tile when the corner is missing', () => {
        // N|E|NE has no rule; N|E is one corner away.
        expect(bestMatchTile(set('blob', { [N | E]: [5], 0: [1] }), N | E | NE)).toBe(5);
    });

    it('prefers a rule a corner away to one a side away', () => {
        const s = set('blob', { [N | E | NE | S]: [9], [N | E]: [5] });
        // N|E|NE: N|E|NE|S is a side away (2), N|E a corner away (1).
        expect(bestMatchTile(s, N | E | NE)).toBe(5);
    });

    it('settles a tie on the lower mask', () => {
        const s = set('edge', { 0b0001: [11], 0b0100: [12] });
        expect(bestMatchTile(s, 0b0101)).toBe(11);
    });

    it('draws the nearest shape rather than a lone tile when the set is incomplete', () => {
        // Only a horizontal run's pieces: a cell with N, E and W gets the middle of the run (E|W), not the lone tile.
        const s = set('edge', { 0: [0], 0b0010: [2], 0b1000: [8], 0b1010: [10] });
        expect(bestMatchTile(s, 0b1011)).toBe(10);
    });

    it('picks among a rule’s tiles by the random source, and gives -1 for a set with none', () => {
        const s = set('edge', { 0: [3, 4, 5] });
        expect(bestMatchTile(s, 0, () => 0)).toBe(3);
        expect(bestMatchTile(s, 0, () => 0.99)).toBe(5);
        expect(bestMatchTile(set('edge', { 1: [] }), 1)).toBe(-1);
        expect(bestMatchTile(set('edge', {}), 0)).toBe(-1);
    });

    it('is what resolveAutoTile answers', () => {
        const s = set('blob', { [N | E]: [5], 0: [1] });
        for (const mask of [0, N, N | E, N | E | NE, S | W]) expect(resolveAutoTile(s, mask, () => 0)).toBe(bestMatchTile(s, mask, () => 0));
    });
});
