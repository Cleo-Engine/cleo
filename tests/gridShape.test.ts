import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { GridSpec, cellCorners, neighbours, normalizeGrid, worldToCell } from '../src/graphics/tilemap/cellMath';
import { hexCellInside2D, pointInConvexPolygon2D, segmentDistance2D } from '../src/core/math';
import { gridHoverOf, gridShapeOf } from '../src/graphics/render/editorOverlays';

// The editor grid in a 2D scene takes the cells' shape from the tilemap (square, isometric diamonds, hexagons:
// grid.wgsl u_shape) and Tilemap mode's hover glow (u_hover). The hexagons are drawn by the distance to the edges
// of the cell holding each pixel; its TS twin (core/math hexCellInside2D) is checked here against the tilemap's own
// cell maths (cellMath), so the lines the grid draws are the cells the brush paints.

const GRID = readFileSync(join(__dirname, '../src/graphics/shaders/wgsl/grid.wgsl'), 'utf-8');
const OVERLAYS = readFileSync(join(__dirname, '../src/graphics/render/editorOverlays.ts'), 'utf-8');

describe('the grid shape', () => {
    it('is square by default, and an isometric or hexagonal map says so', () => {
        expect(gridShapeOf({}, 1, 1)).toEqual([0, 0, 1, 0.5]);
        expect(gridShapeOf({ kind: 'isometric' }, 2, 1)[0]).toBe(1);
        // Pointy-top with the odd rows shifted, its side half the cell's height (cellMath.normalizeGrid's default).
        expect(gridShapeOf({ kind: 'hexagonal' }, 1, 1.2)).toEqual([2, 0, 1, 0.6]);
        expect(gridShapeOf({ kind: 'hexagonal', hexOrientation: 'flat', hexOffset: 'even-q', hexSide: 0.4 }, 1.2, 1)).toEqual([2, 1, 0, 0.4]);
        expect(gridShapeOf({ kind: 'hexagonal', hexOffset: 'even-r' }, 1, 1)[2]).toBe(0);
    });

    it('turns the hover glow on round a point, three cells by default, and off with none', () => {
        expect(gridHoverOf(null)).toEqual([0, 0, 0, 0]);
        expect(gridHoverOf([2.5, -1.5])).toEqual([2.5, -1.5, 3, 1]);
        expect(gridHoverOf([0, 0], 5)).toEqual([0, 0, 5, 1]);
        expect(gridHoverOf([NaN, 0])).toEqual([0, 0, 0, 0]);
    });

    it('is drawn by the grid pass: the shader takes the shape and the hover, the overlay sets both every frame', () => {
        for (const name of ['u_shape: vec4<f32>', 'u_hover: vec4<f32>', 'u_hoverColor: vec4<f32>', 'fn hexEdgeDistance(']) expect(GRID).toContain(name);
        // Isometric edges where x/w + y/h and x/w - y/h are whole.
        expect(GRID).toContain('local.x / cell.x + local.y / cell.y, local.x / cell.x - local.y / cell.y');
        for (const u of ["'u_shape', this.gridShape", "'u_hover', this.gridHover", "'u_hoverColor', this.gridHoverColor"]) expect(OVERLAYS).toContain(u);
        // The glow is the 2D front plane's (u_plane 1) and only on the cell lines: never a 3D ground grid, never the tiles.
        expect(GRID).toContain('if (u_grid.u_plane == 1 && u_grid.u_hover.w > 0.5) {');
        expect(GRID).toContain('let lit = cellLine * glow;');
    });
});

describe('hexCellInside2D, the grid shader hexagons', () => {
    const GRIDS: Record<string, GridSpec> = {
        pointyOdd: { kind: 'hexagonal', cellWidth: 1, cellHeight: 1.1547, hexOrientation: 'pointy', hexOffset: 'odd-r' },
        pointyEven: { kind: 'hexagonal', cellWidth: 1, cellHeight: 1.1547, hexOrientation: 'pointy', hexOffset: 'even-r' },
        flatOdd: { kind: 'hexagonal', cellWidth: 1.1547, cellHeight: 1, hexOrientation: 'flat', hexOffset: 'odd-q' },
        flatEven: { kind: 'hexagonal', cellWidth: 1.1547, cellHeight: 1, hexOrientation: 'flat', hexOffset: 'even-q' },
        // A pixel-art hex tile: 16 x 18 px, its straight side 10 px.
        stretched: { kind: 'hexagonal', cellWidth: 1, cellHeight: 1.125, hexOrientation: 'pointy', hexOffset: 'odd-r', hexSideLength: 0.625 },
    };
    // A seeded walk over negatives and positives, so floor-vs-truncate slips show.
    let seed = 7;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

    for (const [name, spec] of Object.entries(GRIDS)) {
        it(`${name}: is the distance to the edges of the cell the tilemap puts the point in`, () => {
            const g = normalizeGrid(spec);
            for (let i = 0; i < 400; i++) {
                const x = (rand() - 0.5) * 20, y = (rand() - 0.5) * 20;
                // (cellCorners is float32: equal to 1e-5.) The cell holding it: worldToCell's, or a neighbour's on a stretched grid's rounding edge.
                const [c, r] = worldToCell(g, x, y);
                const holding = [[c, r] as [number, number], ...neighbours(g, c, r)]
                    .map(([col, row]) => cellCorners(g, col, row))
                    .find(poly => pointInConvexPolygon2D(poly, 6, x, y));
                expect(holding, `${x},${y}`).toBeTruthy();
                let edge = Infinity;
                for (let k = 0; k < 6; k++) {
                    const j = (k + 1) % 6;
                    edge = Math.min(edge, segmentDistance2D(x, y, holding![k * 2], holding![k * 2 + 1], holding![j * 2], holding![j * 2 + 1]));
                }
                const flat = g.hexOrientation === 'flat';
                const odd = g.hexOffset === 'odd-r' || g.hexOffset === 'odd-q';
                expect(hexCellInside2D(x, y, g.cellWidth, g.cellHeight, flat, odd, g.hexSideLength), `${x},${y}`).toBeCloseTo(edge, 5);
            }
        });
    }
});
