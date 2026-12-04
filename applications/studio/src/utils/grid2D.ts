// How Studio's 2D grid is spaced (Renderer.setGridSpacing): on a tilemap's cells, starting at the map's origin, so
// the lines sit on the tile edges; one art pixel (1 / pixels per unit) as the fine step that fades in close up; and
// ten cells as the coarse step that carries the far view. A scene with no square-celled map gets 1 unit cells.

/** The structural slice of a node this reads, so the module needs no `cleo` import (and stays testable). */
export interface GridNodeLike {
  id: string;
  nodeType: string;
  visible?: boolean;
  isEditorOwned?: boolean;
  name?: string;
  worldPosition?: ArrayLike<number>;
  tilemap?: { grid: { kind: string; cellWidth: number; cellHeight: number } };
}

export interface GridSpacing2D {
  cell: [number, number];
  origin: [number, number];
  fine: [number, number];
  coarse: [number, number];
}

/** Coarse lines every this many cells. */
const COARSE_CELLS = 10;

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Whether the grid can follow this node: a tilemap with square cells (isometric and hex maps are not rectangular). */
export function isGridMap(node: GridNodeLike | null | undefined): boolean {
  if (!node || node.nodeType !== 'tilemap' || !node.tilemap) return false;
  const g = node.tilemap.grid;
  return g.kind === 'orthogonal' && positive(g.cellWidth) && positive(g.cellHeight);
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
  return { cell, origin, fine, coarse: [cell[0] * COARSE_CELLS, cell[1] * COARSE_CELLS] };
}

/**
 * The cell of a square-celled `map` under the world point (`x`, `y`): columns run right from the map's origin, rows
 * down (as the engine's `cellToWorld` lays them). Null for a map the grid cannot follow.
 */
export function gridCellAt(map: GridNodeLike, x: number, y: number): [col: number, row: number] | null {
  if (!isGridMap(map)) return null
  const g = map.tilemap!.grid
  const p = map.worldPosition
  const ox = p ? Number(p[0]) || 0 : 0, oy = p ? Number(p[1]) || 0 : 0
  return [Math.floor((x - ox) / g.cellWidth) | 0, Math.floor((oy - y) / g.cellHeight) | 0]
}

/** Whether two spacings draw the same grid (so the renderer is only told about a change). */
export function sameGridSpacing(a: GridSpacing2D | null, b: GridSpacing2D | null): boolean {
  if (!a || !b) return a === b;
  const eq = (x: [number, number], y: [number, number]) => x[0] === y[0] && x[1] === y[1];
  return eq(a.cell, b.cell) && eq(a.origin, b.origin) && eq(a.fine, b.fine) && eq(a.coarse, b.coarse);
}
