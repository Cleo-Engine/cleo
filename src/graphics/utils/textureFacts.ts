/**
 * What an imported image says about a material, measured where that material USES it: the importers'
 * evidence for utils/importMaterialRules.ts. Pure (no DOM, no device), so the rules run in Node tests and in the
 * import worker alike; decoding the pixels is utils/importMaterials.ts's job.
 *
 * Two levels:
 *   - the header alone (`sniffImage`): a JPEG carries no alpha at all, a PNG says whether it can (its colour type,
 *     or a tRNS chunk), a WebP its VP8X / VP8L flag. Enough to know a BLEND material's alpha is provably gone.
 *   - the pixels over a material's UV FOOTPRINT (`footprintStats`): sampled at its triangles' corners and centres,
 *     not over the whole image, because one texture is routinely an atlas several materials share -- Poly Haven's
 *     lantern draws its glass and its brass from one ARM map, metal everywhere but the panes.
 */

/** How a channel used as coverage behaves. */
export type CoverageClass =
    /** The image has no such channel (a JPEG's alpha). */
    | 'none'
    /** Everywhere (near) 1. */
    | 'opaque'
    /** 0 or 1 and little between: a cutout. */
    | 'binary'
    /** Graded: a real blend. */
    | 'blend'
    /** Not measured (no decoder, or nothing sampled). */
    | 'unknown';

export interface FootprintStats {
    /** Samples taken. 0 means nothing was measured. */
    samples: number;
    /** Mean of each channel, 0..1. */
    mean: [number, number, number, number];
    /** The alpha channel as coverage. */
    alpha: CoverageClass;
    /** The red channel as coverage (a grayscale opacity map). */
    red: CoverageClass;
    /** The share of samples whose blue (glTF's metallic) is at least 0.5. */
    metalShare: number;
}

/** What the header says about an image's alpha: none, possible, or unknown (an unrecognised format). */
export type HeaderAlpha = 'none' | 'possible' | 'unknown';

/** The file's own claim about its alpha channel, from its first bytes alone. */
export function sniffImage(bytes: Uint8Array): { format: 'jpeg' | 'png' | 'webp' | 'unknown'; alpha: HeaderAlpha } {
    if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return { format: 'jpeg', alpha: 'none' };
    if (bytes.length >= 26 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
        // IHDR's colour type: 4 grey+alpha, 6 RGBA. 0/2/3 carry alpha only through a tRNS chunk.
        const colourType = bytes[25];
        if (colourType === 4 || colourType === 6) return { format: 'png', alpha: 'possible' };
        return { format: 'png', alpha: pngHasTrns(bytes) ? 'possible' : 'none' };
    }
    if (bytes.length >= 21 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
        const chunk = ascii(bytes, 12, 4);
        if (chunk === 'VP8X') return { format: 'webp', alpha: (bytes[20] & 0x10) !== 0 ? 'possible' : 'none' };
        // Lossless: the header's alpha_is_used bit (byte 24, bit 4 of the 4 bytes after the size fields).
        if (chunk === 'VP8L') return { format: 'webp', alpha: bytes.length >= 25 && (bytes[24] & 0x10) !== 0 ? 'possible' : 'none' };
        return { format: 'webp', alpha: 'none' };   // plain lossy VP8: no alpha
    }
    return { format: 'unknown', alpha: 'unknown' };
}

/** The header claim from a MIME type alone, for an image whose bytes are not at hand. */
export function alphaOfMime(mime: string | undefined): HeaderAlpha {
    const m = (mime ?? '').toLowerCase();
    if (m === 'image/jpeg' || m === 'image/jpg') return 'none';
    if (m === 'image/png' || m === 'image/webp' || m === 'image/avif' || m === 'image/gif') return 'possible';
    return 'unknown';
}

/** The header claim from a file name's extension alone. */
export function alphaOfFileName(name: string | undefined): HeaderAlpha {
    const ext = (name ?? '').toLowerCase().split('.').pop() ?? '';
    if (ext === 'jpg' || ext === 'jpeg') return 'none';
    if (ext === 'png' || ext === 'webp' || ext === 'tga' || ext === 'dds' || ext === 'tif' || ext === 'tiff' || ext === 'gif') return 'possible';
    return 'unknown';
}

function ascii(b: Uint8Array, at: number, n: number): string {
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(b[at + i]);
    return s;
}

/** Whether a PNG has a tRNS chunk before its image data. */
function pngHasTrns(b: Uint8Array): boolean {
    let at = 8;
    while (at + 8 <= b.length) {
        const len = ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
        const type = ascii(b, at + 4, 4);
        if (type === 'tRNS') return true;
        if (type === 'IDAT' || type === 'IEND') return false;
        at += 12 + len;
    }
    return false;
}

/** At most this many triangles are sampled per footprint: plenty for a class and a mean. */
const MAX_TRIANGLES = 4096;

/**
 * Coverage class of samples in 0..1: opaque when all are (near) 1, binary when hardly any sit between, else blend.
 * Edges of a cut-out (antialiased, mip-filtered) give a few graded samples; up to 6% of them still reads as binary.
 */
export function coverageClassOf(values: ArrayLike<number>, count: number = values.length): CoverageClass {
    if (count === 0) return 'unknown';
    let low = 0, mid = 0;
    for (let i = 0; i < count; i++) {
        const v = values[i];
        if (v < 0.98) low++;
        if (v > 0.1 && v < 0.9) mid++;
    }
    if (low === 0) return 'opaque';
    return mid / count <= 0.06 ? 'binary' : 'blend';
}

/**
 * The statistics of an RGBA8 image (`rgba`, `width` x `height`, row 0 at the TOP, as ImageData is) over the uv
 * footprint of a mesh: its triangles' corners and centroids, `uvs` in the engine's convention (v already flipped to
 * a top-left origin, as the glTF reader emits it), wrapped as REPEAT. `hasAlpha` false reports the alpha as 'none'
 * whatever the pixels hold (a decoder fills a JPEG's with 255).
 */
export function footprintStats(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number,
                               meshes: readonly { uvs: ArrayLike<number>; indices: ArrayLike<number> }[],
                               hasAlpha: boolean = true): FootprintStats {
    const reds: number[] = [];
    const alphas: number[] = [];
    const sum = [0, 0, 0, 0];
    let metal = 0;
    const sample = (u: number, v: number) => {
        const x = Math.min(width - 1, Math.floor(wrap(u) * width));
        const y = Math.min(height - 1, Math.floor(wrap(v) * height));
        const o = (y * width + x) * 4;
        const r = rgba[o] / 255, g = rgba[o + 1] / 255, b = rgba[o + 2] / 255, a = rgba[o + 3] / 255;
        sum[0] += r; sum[1] += g; sum[2] += b; sum[3] += a;
        reds.push(r);
        alphas.push(a);
        if (b >= 0.5) metal++;
    };
    let triangles = 0;
    for (const m of meshes) triangles += Math.floor(m.indices.length / 3);
    const stride = Math.max(1, Math.ceil(triangles / MAX_TRIANGLES));
    for (const m of meshes) {
        const tri = Math.floor(m.indices.length / 3);
        if (m.uvs.length < 2) continue;
        for (let t = 0; t < tri; t += stride) {
            let cu = 0, cv = 0;
            for (let k = 0; k < 3; k++) {
                const i = m.indices[t * 3 + k];
                const u = m.uvs[i * 2], v = m.uvs[i * 2 + 1];
                if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
                sample(u, v);
                cu += u; cv += v;
            }
            sample(cu / 3, cv / 3);
        }
    }
    const n = reds.length;
    if (n === 0) return { samples: 0, mean: [0, 0, 0, 0], alpha: hasAlpha ? 'unknown' : 'none', red: 'unknown', metalShare: 0 };
    return {
        samples: n,
        mean: [sum[0] / n, sum[1] / n, sum[2] / n, sum[3] / n],
        alpha: hasAlpha ? coverageClassOf(alphas) : 'none',
        red: coverageClassOf(reds),
        metalShare: metal / n,
    };
}

/** `t` wrapped into 0..1, as REPEAT samples it. */
function wrap(t: number): number {
    return t - Math.floor(t);
}
