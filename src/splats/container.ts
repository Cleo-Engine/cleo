// A Gaussian splat asset's payload: a tree of detail levels, one part a node, each part laid out the way the GPU
// textures hold them, so a part uploads as it is read (src/core/assets/payloadContainer.ts holds the file around it).
//
// The tree. The capture's own splats are in the LEAVES, a compact region each (at most SPLAT_LEAF splats). Every node
// above holds its children's splats MERGED: those that fall in one cell of a SPLAT_MERGE_GRID grid over the node's cube
// become one splat with the same weight, centre, spread and colour, and a splat larger than a cell is kept as it is.
// So a node stands for its whole subtree at a coarser detail, and a view far from a region draws one node where a
// close one draws its leaves (lod.ts): the levels replace each other, they never add up.
//
// Part layout for n splats, section after section (each a multiple of 4 bytes):
//   centres     f32 x4 per splat: x, y, z (local metres, Y up), opacity 0..1
//   covariance  f16 x8 per splat: the 3D covariance's xx, xy, xz, yy, yz, zz, then two zero halves
//   colour      u8 x4 per splat: the base (degree 0) colour, display-encoded 0..1, then opacity
//   harmonics   u8 x(4 * shTexels) per splat: the higher spherical harmonics, coefficient k (1..15) channel c at
//               byte (k-1)*3 + c, each quantized against its band's range in the header; zero padded
//
// The harmonics stay in the frame the file had: `shBasis` turns a local direction into it, so turning the capture
// upright at import never needs the harmonics rotated.
//
// Pure data and arithmetic: the import worker writes it, the engine reads it.

/** The container magic of a splat payload. */
export const SPLATS_MAGIC = 'CLEOSPL1';
/** The payload's format version: 2, the tree of detail levels (1 held the splats in flat parts, and is not read). */
export const SPLATS_VERSION = 2;
/** The most splats a leaf of the tree holds. */
export const SPLAT_LEAF = 16384;
/** Cells a side of the grid a node's splats are merged on: a merged splat stands for a cell of its node's cube. */
export const SPLAT_MERGE_GRID = 32;
/**
 * Splats a page of the renderer's pool (render/splats.ts): one row of the data textures, which a node's splats fill
 * a page at a time.
 */
export const SPLAT_PAGE = 4096;
/** The highest harmonic degree a splat keeps. */
export const MAX_SH_DEGREE = 3;

/** The tree of a splat payload, one entry a node (and a part: node i is part i). */
export interface SplatNodeTable {
    /** Each node's parent, -1 for the root. A parent always comes before its children. */
    parent: number[];
    /**
     * How coarse a node's splats are: the side of a merged splat's cell, local metres. 0 for a leaf, which holds the
     * capture's own splats.
     */
    cell: number[];
    /** What each node's splats cover (their centres, three standard deviations out): x y z min, then max, six numbers a node. */
    bounds: number[];
}

/** The header of a splat payload. */
export interface SplatsHeader {
    version: number;
    /** The capture's own splats: the leaves' (the merged ones above them are not counted). */
    count: number;
    /** The highest spherical harmonic degree the splats carry (0: colour only). */
    shDegree: number;
    /** Each band's quantization range, bands 1..shDegree: [min, max]. */
    shRanges: [number, number][];
    /** A local direction to the file's own frame, column-major 3x3: what the harmonics are evaluated in. */
    shBasis: number[];
    /** The splat centres' bounds, local metres. */
    bounds: { min: [number, number, number]; max: [number, number, number] };
    /** What was subtracted from every centre (the file's coordinates of the local origin). */
    origin: [number, number, number];
    /** Splats per part, for every part: node i's (the parts table's lengths follow from these). */
    partCounts: number[];
    /** The tree the parts make. */
    nodes: SplatNodeTable;
    /**
     * Drawn antialiased: a splat smaller than a pixel keeps what it covers, its opacity spread over the pixel it is
     * widened to, as the capture was made to be seen. Absent: widened at full opacity, the usual way.
     */
    antialiased?: boolean;
}

/** A splat payload's tree, the other way round: each node's children, and the roots. */
export interface SplatTree {
    children: number[][];
    roots: number[];
}

/** Each node's children, from the parents the header lists. */
export function splatTree(header: Pick<SplatsHeader, 'nodes'>): SplatTree {
    const parent = header.nodes.parent;
    const children: number[][] = parent.map(() => []);
    const roots: number[] = [];
    for (let i = 0; i < parent.length; i++) {
        if (parent[i] < 0) roots.push(i);
        else children[parent[i]].push(i);
    }
    return { children, roots };
}

/** Higher harmonic coefficients a channel of degree `d` has (3 at 1, 8 at 2, 15 at 3). */
export function shCoefficients(degree: number): number {
    return (degree + 1) * (degree + 1) - 1;
}

/** RGBA8 texels a splat's harmonics take (3, 6, 12; 0 at degree 0). */
export function shTexels(degree: number): number {
    return Math.ceil((shCoefficients(degree) * 3) / 4);
}

/** Where each section of a part of `n` splats lies, in bytes from the part's start. */
export interface PartLayout {
    centres: { o: number; l: number };
    covariance: { o: number; l: number };
    colour: { o: number; l: number };
    harmonics: { o: number; l: number };
    total: number;
}

/** The byte layout of a part of `n` splats of degree `degree`. */
export function partLayout(n: number, degree: number): PartLayout {
    const centres = { o: 0, l: n * 16 };
    const covariance = { o: centres.o + centres.l, l: n * 16 };
    const colour = { o: covariance.o + covariance.l, l: n * 4 };
    const harmonics = { o: colour.o + colour.l, l: n * 4 * shTexels(degree) };
    return { centres, covariance, colour, harmonics, total: harmonics.o + harmonics.l };
}

/** The identity basis (the harmonics are in the local frame already). */
export const IDENTITY_BASIS: readonly number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Whether `header` is a splat header this engine reads. */
export function isSplatsHeader(header: unknown): header is SplatsHeader {
    const h = header as SplatsHeader | null;
    return !!h && typeof h === 'object' && h.version === SPLATS_VERSION && typeof h.count === 'number'
        && typeof h.shDegree === 'number' && h.shDegree >= 0 && h.shDegree <= MAX_SH_DEGREE
        && Array.isArray(h.partCounts) && Array.isArray(h.shRanges) && Array.isArray(h.shBasis) && h.shBasis.length === 9
        && !!h.nodes && Array.isArray(h.nodes.parent) && h.nodes.parent.length === h.partCounts.length
        && Array.isArray(h.nodes.cell) && h.nodes.cell.length === h.partCounts.length
        && Array.isArray(h.nodes.bounds) && h.nodes.bounds.length === h.partCounts.length * 6
        && h.nodes.parent.every((p, i) => p < i);
}

/** A header from before the tree (version 1): read no further, the capture has to be imported again. */
export function isOldSplatsHeader(header: unknown): boolean {
    const h = header as SplatsHeader | null;
    return !!h && typeof h === 'object' && typeof h.version === 'number' && h.version < SPLATS_VERSION;
}

// --- Half floats ---------------------------------------------------------------------------------------------

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

/** `v` as an IEEE half float's bits (round to nearest even, overflow to infinity, tiny values to zero or subnormal). */
export function toHalf(v: number): number {
    f32[0] = v;
    const x = u32[0];
    const sign = (x >>> 16) & 0x8000;
    const exp = (x >>> 23) & 0xff;
    let mant = x & 0x7fffff;
    if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0);
    let e = exp - 127 + 15;
    if (e >= 0x1f) return sign | 0x7c00;
    if (e <= 0) {
        if (e < -10) return sign;
        mant = (mant | 0x800000) >>> (1 - e);
        if (mant & 0x1000) mant += 0x2000;
        return sign | (mant >>> 13);
    }
    if (mant & 0x1000) {
        mant += 0x2000;
        if (mant & 0x800000) { mant = 0; e++; if (e >= 0x1f) return sign | 0x7c00; }
    }
    return sign | (e << 10) | (mant >>> 13);
}

/** The number a half float's bits stand for. */
export function fromHalf(h: number): number {
    const sign = h & 0x8000 ? -1 : 1;
    const exp = (h >>> 10) & 0x1f;
    const mant = h & 0x3ff;
    if (exp === 0) return sign * 2 ** -14 * (mant / 1024);
    if (exp === 0x1f) return mant ? NaN : sign * Infinity;
    return sign * 2 ** (exp - 15) * (1 + mant / 1024);
}

// --- Covariance ----------------------------------------------------------------------------------------------

/**
 * The 3D covariance of a Gaussian of axis scales `s` (standard deviations, metres) turned by the unit quaternion
 * `q` = (w, x, y, z): R·S·Sᵀ·Rᵀ, as its six distinct entries xx, xy, xz, yy, yz, zz.
 */
export function covarianceOf(sx: number, sy: number, sz: number, qw: number, qx: number, qy: number, qz: number): [number, number, number, number, number, number] {
    const n = Math.hypot(qw, qx, qy, qz) || 1;
    const w = qw / n, x = qx / n, y = qy / n, z = qz / n;
    // Rotation matrix rows.
    const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - w * z), r02 = 2 * (x * z + w * y);
    const r10 = 2 * (x * y + w * z), r11 = 1 - 2 * (x * x + z * z), r12 = 2 * (y * z - w * x);
    const r20 = 2 * (x * z - w * y), r21 = 2 * (y * z + w * x), r22 = 1 - 2 * (x * x + y * y);
    // M = R·S
    const m00 = r00 * sx, m01 = r01 * sy, m02 = r02 * sz;
    const m10 = r10 * sx, m11 = r11 * sy, m12 = r12 * sz;
    const m20 = r20 * sx, m21 = r21 * sy, m22 = r22 * sz;
    return [
        m00 * m00 + m01 * m01 + m02 * m02,
        m00 * m10 + m01 * m11 + m02 * m12,
        m00 * m20 + m01 * m21 + m02 * m22,
        m10 * m10 + m11 * m11 + m12 * m12,
        m10 * m20 + m11 * m21 + m12 * m22,
        m20 * m20 + m21 * m21 + m22 * m22,
    ];
}

/** The covariance `c` (six entries) seen through the 3x3 matrix `a` (column-major): A·C·Aᵀ. */
export function transformCovariance(c: readonly number[], a: readonly number[]): [number, number, number, number, number, number] {
    // Full symmetric C.
    const C = [c[0], c[1], c[2], c[1], c[3], c[4], c[2], c[4], c[5]]; // row-major
    const A = (r: number, k: number) => a[k * 3 + r]; // column-major read
    const AC = new Array<number>(9);
    for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) {
        AC[r * 3 + k] = A(r, 0) * C[0 * 3 + k] + A(r, 1) * C[1 * 3 + k] + A(r, 2) * C[2 * 3 + k];
    }
    const out = (r: number, k: number) => AC[r * 3 + 0] * A(k, 0) + AC[r * 3 + 1] * A(k, 1) + AC[r * 3 + 2] * A(k, 2);
    return [out(0, 0), out(0, 1), out(0, 2), out(1, 1), out(1, 2), out(2, 2)];
}
