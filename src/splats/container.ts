// A Gaussian splat asset's payload: its splats in parts of SPLATS_PER_PART, each part laid out the way the GPU
// textures hold them, so a part uploads as it is read (src/core/assets/payloadContainer.ts holds the file around it).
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
/** The payload's format version. */
export const SPLATS_VERSION = 1;
/** Splats a part (the last part may hold fewer). A multiple of every texture width the renderer uses. */
export const SPLATS_PER_PART = 65536;
/** The highest harmonic degree a splat keeps. */
export const MAX_SH_DEGREE = 3;

/** The header of a splat payload. */
export interface SplatsHeader {
    version: number;
    /** Splats in all. */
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
    /** Splats per part, for every part (the parts table's lengths follow from these). */
    partCounts: number[];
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
        && Array.isArray(h.partCounts) && Array.isArray(h.shRanges) && Array.isArray(h.shBasis) && h.shBasis.length === 9;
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
