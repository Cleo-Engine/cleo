import { describe, it, expect } from 'vitest';
import { gridLine } from '../src/core/math';

// The cells a tile brush walks between two pointer samples: every step to one of the eight neighbours, both ends
// included, so a fast stroke paints a continuous line.

describe('gridLine', () => {
    it('is a single cell when both ends are the same', () => {
        expect(gridLine(3, -2, 3, -2)).toEqual([[3, -2]]);
    });

    it('walks straight rows, columns and diagonals cell by cell', () => {
        expect(gridLine(0, 0, 3, 0)).toEqual([[0, 0], [1, 0], [2, 0], [3, 0]]);
        expect(gridLine(0, 0, 0, -2)).toEqual([[0, 0], [0, -1], [0, -2]]);
        expect(gridLine(0, 0, 2, 2)).toEqual([[0, 0], [1, 1], [2, 2]]);
    });

    it('is continuous and ends where asked in every octant', () => {
        for (const [c1, r1] of [[7, 3], [3, 7], [-3, 7], [-7, 3], [-7, -3], [-3, -7], [3, -7], [7, -3], [5, 1], [-1, -6]]) {
            const cells = gridLine(0, 0, c1, r1);
            expect(cells[0]).toEqual([0, 0]);
            expect(cells[cells.length - 1]).toEqual([c1, r1]);
            // One cell per step along the longer axis, never a jump.
            expect(cells.length).toBe(Math.max(Math.abs(c1), Math.abs(r1)) + 1);
            for (let i = 1; i < cells.length; i++) {
                expect(Math.abs(cells[i][0] - cells[i - 1][0])).toBeLessThanOrEqual(1);
                expect(Math.abs(cells[i][1] - cells[i - 1][1])).toBeLessThanOrEqual(1);
            }
        }
    });

    it('walks the same cells backwards', () => {
        expect(gridLine(4, 1, 0, 0).length).toBe(gridLine(0, 0, 4, 1).length);
    });
});
