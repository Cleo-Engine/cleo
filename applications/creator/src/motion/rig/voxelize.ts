// The model as a block of voxels: every cell its surface passes through, and every cell it encloses (whatever the
// flood from the grid's border cannot reach). The automatic weights measure distance through this solid, so a
// bone's reach goes along the body and never jumps the air between two legs (rig/geodesic.ts).
//
// The surface is rasterized by sampling each triangle at half a cell, which no triangle slips between. A mesh
// with holes (an open sleeve, a head cut off at the neck) lets the flood in: its inside then stays empty and its
// shell is what the distance travels along -- still through the body, only thinner.

export interface VoxelGrid {
  /** The corner of cell (0, 0, 0). */
  origin: [number, number, number];
  /** Cell size, metres. */
  h: number;
  nx: number;
  ny: number;
  nz: number;
  /** Per cell: 0 outside, 1 surface, 2 inside. */
  cells: Uint8Array;
  /** Per cell: its index among the solid cells (surface or inside), or -1. */
  solidIndex: Int32Array;
  /** The cell of each solid index. */
  solid: Int32Array;
}

export const OUTSIDE = 0, SURFACE = 1, INSIDE = 2;

/** A grid of cells of about `h` over `box` (and two cells round it), at most `maxCells` along any axis. */
export function voxelize(parts: readonly { positions: Float32Array; indices: Uint32Array }[],
                         box: { min: ArrayLike<number>; max: ArrayLike<number> }, h: number, maxCells = 256): VoxelGrid {
  const span = [0, 1, 2].map(k => Math.max(1e-6, box.max[k] - box.min[k]));
  h = Math.max(h, Math.max(...span) / (maxCells - 4));
  const origin: [number, number, number] = [box.min[0] - 2 * h, box.min[1] - 2 * h, box.min[2] - 2 * h];
  const nx = Math.ceil(span[0] / h) + 4, ny = Math.ceil(span[1] / h) + 4, nz = Math.ceil(span[2] / h) + 4;
  const cells = new Uint8Array(nx * ny * nz);
  const mark = (x: number, y: number, z: number) => {
    const i = Math.floor((x - origin[0]) / h), j = Math.floor((y - origin[1]) / h), k = Math.floor((z - origin[2]) / h);
    // Never the outermost layer: the flood starts there, and a solid cell's neighbours stay on the grid.
    if (i < 1 || j < 1 || k < 1 || i >= nx - 1 || j >= ny - 1 || k >= nz - 1) return;
    cells[i + nx * (j + ny * k)] = SURFACE;
  };
  for (const part of parts) {
    const p = part.positions, idx = part.indices;
    for (let t = 0; t + 2 < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const ab = Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]);
      const ac = Math.hypot(p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]);
      const bc = Math.hypot(p[c] - p[b], p[c + 1] - p[b + 1], p[c + 2] - p[b + 2]);
      const n = Math.max(1, Math.ceil(Math.max(ab, ac, bc) / (0.5 * h)));
      for (let i = 0; i <= n; i++) for (let j = 0; i + j <= n; j++) {
        const u = i / n, v = j / n, w = 1 - u - v;
        mark(p[a] * w + p[b] * u + p[c] * v, p[a + 1] * w + p[b + 1] * u + p[c + 1] * v, p[a + 2] * w + p[b + 2] * u + p[c + 2] * v);
      }
    }
  }
  // Flood the outside in from the border (six neighbours); what it never reaches is inside.
  const seen = new Uint8Array(cells.length);
  const queue = new Int32Array(cells.length);
  let head = 0, tail = 0;
  const push = (c: number) => { if (!seen[c] && cells[c] !== SURFACE) { seen[c] = 1; queue[tail++] = c; } };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
    if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) push(i + nx * (j + ny * k));
  while (head < tail) {
    const c = queue[head++];
    const i = c % nx, j = ((c - i) / nx) % ny, k = Math.floor(c / (nx * ny));
    if (i > 0) push(c - 1); if (i < nx - 1) push(c + 1);
    if (j > 0) push(c - nx); if (j < ny - 1) push(c + nx);
    if (k > 0) push(c - nx * ny); if (k < nz - 1) push(c + nx * ny);
  }
  const solidIndex = new Int32Array(cells.length).fill(-1);
  const solidList: number[] = [];
  for (let c = 0; c < cells.length; c++) {
    if (cells[c] !== SURFACE && !seen[c]) cells[c] = INSIDE;
    if (cells[c] !== OUTSIDE) { solidIndex[c] = solidList.length; solidList.push(c); }
  }
  return { origin, h, nx, ny, nz, cells, solidIndex, solid: Int32Array.from(solidList) };
}

/** The cell a point is in, or -1 off the grid. */
export function cellOf(g: VoxelGrid, x: number, y: number, z: number): number {
  const i = Math.floor((x - g.origin[0]) / g.h), j = Math.floor((y - g.origin[1]) / g.h), k = Math.floor((z - g.origin[2]) / g.h);
  if (i < 0 || j < 0 || k < 0 || i >= g.nx || j >= g.ny || k >= g.nz) return -1;
  return i + g.nx * (j + g.ny * k);
}

/** A cell's centre. */
export function cellCentre(g: VoxelGrid, c: number, out: number[] = [0, 0, 0]): number[] {
  const i = c % g.nx, j = ((c - i) / g.nx) % g.ny, k = Math.floor(c / (g.nx * g.ny));
  out[0] = g.origin[0] + (i + 0.5) * g.h; out[1] = g.origin[1] + (j + 0.5) * g.h; out[2] = g.origin[2] + (k + 0.5) * g.h;
  return out;
}
