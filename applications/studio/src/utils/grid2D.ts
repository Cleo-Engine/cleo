// How Studio's 2D grid is spaced (Renderer.setGridSpacing): on a tilemap's cells, starting at the map's origin, so
// the lines sit on the tile edges, in the cells' own shape (squares, isometric diamonds or hexagons); one art pixel
// (1 / pixels per unit) as the fine step that fades in close up; and ten cells as the coarse step that carries the far
// view (none on hexagons). A scene with no tilemap gets 1 unit squares.

/** The structural slice of a node this reads, so the module needs no `cleo` import (and stays testable). */
export interface GridNodeLike {
  id: string;
  nodeType: string;
  visible?: boolean;
  isEditorOwned?: boolean;
  name?: string;
  worldPosition?: ArrayLike<number>;
  tilemap?: { grid: { kind: string; cellWidth: number; cellHeight: number; hexOrientation?: string; hexOffset?: string; hexSideLength?: number } };
}

export type GridKind2D = 'orthogonal' | 'isometric' | 'hexagonal'

export interface GridSpacing2D {
  cell: [number, number];
  origin: [number, number];
  fine: [number, number];
  coarse: [number, number];
  /** The cells' shape, and a hexagon's layout, as the map's grid has them (cellMath's GridSpec). */
  kind: GridKind2D;
  hexOrientation?: 'pointy' | 'flat';
  hexOffset?: 'odd-r' | 'even-r' | 'odd-q' | 'even-q';
  hexSide?: number;
}

/** Coarse lines every this many cells. */
const COARSE_CELLS = 10;

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

const KINDS: readonly GridKind2D[] = ['orthogonal', 'isometric', 'hexagonal'];

/** Whether the grid can follow this node: a tilemap with cells of a size, square, isometric or hexagonal. */
export function isGridMap(node: GridNodeLike | null | undefined): boolean {
  if (!node || node.nodeType !== 'tilemap' || !node.tilemap) return false;
  const g = node.tilemap.grid;
  return KINDS.includes(g.kind as GridKind2D) && positive(g.cellWidth) && positive(g.cellHeight);
}

/**
 * The map the grid follows: the first of `preferred` it can follow (the map being painted, then the selection), else
 * the first visible one among `nodes`.
 */
export function findGridMap<N extends GridNodeLike>(preferred: readonly (N | null | undefined)[], nodes: Iterable<N>): N | null {
  for (const node of preferred) if (node && isGridMap(node)) return node;
  for (const node of nodes) {
    if (node.visible === false || node.isEditorOwned || node.name?.startsWith('__editor__')) continue;
    if (isGridMap(node)) return node;
  }
  return null;
}

/**
 * The grid's spacing on `map` (null: 1 unit cells from the world origin). `ppu` is the scene's art pixels per unit;
 * 0 or less leaves the fine step at a tenth of a cell, as does a cell no larger than an art pixel.
 */
export function gridSpacingFor2D(map: GridNodeLike | null, ppu: number): GridSpacing2D {
  const g = map && isGridMap(map) ? map.tilemap!.grid : null;
  const p = g ? map!.worldPosition : undefined;
  const cell: [number, number] = g ? [g.cellWidth, g.cellHeight] : [1, 1];
  const origin: [number, number] = [p ? Number(p[0]) || 0 : 0, p ? Number(p[1]) || 0 : 0];
  const pixel = positive(ppu) ? 1 / ppu : 0;
  const fine: [number, number] = [
    pixel > 0 && pixel < cell[0] ? pixel : cell[0] / 10,
    pixel > 0 && pixel < cell[1] ? pixel : cell[1] / 10,
  ];
  const spacing: GridSpacing2D = { cell, origin, fine, coarse: [cell[0] * COARSE_CELLS, cell[1] * COARSE_CELLS], kind: (g?.kind as GridKind2D) ?? 'orthogonal' };
  if (g?.kind === 'hexagonal') {
    // The layout as the engine normalises it (cellMath.normalizeGrid): pointy-top unless flat, an offset of its family.
    const flat = g.hexOrientation === 'flat';
    spacing.hexOrientation = flat ? 'flat' : 'pointy';
    spacing.hexOffset = flat ? (g.hexOffset === 'even-q' ? 'even-q' : 'odd-q') : (g.hexOffset === 'even-r' ? 'even-r' : 'odd-r');
    spacing.hexSide = positive(g.hexSideLength) ? g.hexSideLength : (flat ? cell[0] : cell[1]) / 2;
  }
  return spacing;
}

/** Whether two spacings draw the same grid (so the renderer is only told about a change). */
export function sameGridSpacing(a: GridSpacing2D | null, b: GridSpacing2D | null): boolean {
  if (!a || !b) return a === b;
  const eq = (x: [number, number], y: [number, number]) => x[0] === y[0] && x[1] === y[1];
  return eq(a.cell, b.cell) && eq(a.origin, b.origin) && eq(a.fine, b.fine) && eq(a.coarse, b.coarse)
    && a.kind === b.kind && a.hexOrientation === b.hexOrientation && a.hexOffset === b.hexOffset && a.hexSide === b.hexSide;
}
