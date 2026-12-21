// A point cloud asset's payload: an octree whose nodes are read one at a time (src/core/assets/payloadContainer.ts
// holds the file around it; this is what the header says and how a node's points are laid out).
//
// The octree is ADDITIVE: every node holds a thinned-out share of the points inside its cube, and its children
// hold more. Drawing a node and any of its children together is right, so a parent keeps drawing while its
// children load, and nothing pops. Each level's points are about half as far apart as its parent's (`spacing`).
//
// A point is 12 bytes, laid out for the GPU as it is (no decode on load):
//   0   u16 x, u16 y, u16 z   position inside the node's cube, 0..65535 across its side
//   6   u16 intensity         as the file had it (the header's intensityRange maps it to 0..1)
//   8   u8 r, g, b            sRGB colour (white when the file had none)
//   11  u8 class              classification code (0 when the file had none)
//
// Pure data and arithmetic: the import worker writes it, the engine reads it.

/** The container magic of a point cloud payload. */
export const POINT_CLOUD_MAGIC = 'CLEOPTS1';
/** The payload's format version. */
export const POINT_CLOUD_VERSION = 1;
/** Bytes a point. */
export const POINT_STRIDE = 12;
/** The largest quantized coordinate (a u16). */
export const POINT_QUANT = 65535;

/** What the file had besides positions. */
export interface PointAttributes {
    color: boolean;
    intensity: boolean;
    classification: boolean;
}

/** A point cloud payload's header: the tree, and what was learnt of the points when it was built. */
export interface PointCloudHeader {
    version: number;
    /** Points in all. */
    count: number;
    /** The root node's cube, in the asset's local metres (Y up). */
    root: { min: [number, number, number]; size: number };
    /** The points' own bounds, local metres. */
    bounds: { min: [number, number, number]; max: [number, number, number] };
    /**
     * Where the local origin was in the file's own coordinates (after the up-axis and unit conversion): what was
     * subtracted from every point before it was made single precision. Kept for placing the cloud on a map later.
     */
    origin: [number, number, number];
    /** The coordinate reference system the file declared, as it declared it (WKT, or EPSG:n); absent when none. */
    crs?: string;
    attributes: PointAttributes;
    /** The raw intensities that map to 0 and 1 (the 1st and 99th percentile of what was read). */
    intensityRange: [number, number];
    /** Points per classification code, as strings of the code. */
    classes: Record<string, number>;
    /** The root level's point spacing in metres; each level down halves it. */
    spacing: number;
    /**
     * The nodes, breadth first (the root is 0): which of its eight octants each has a child in (bit i: octant i,
     * x + 2y + 4z), and how many points each holds. Part i of the payload is node i's points.
     */
    nodes: { mask: number[]; count: number[] };
}

/** One node of the tree, as the reader works with it. */
export interface OctreeNode {
    index: number;
    level: number;
    parent: number;
    /** The children's indices by octant (-1: none). */
    children: number[];
    count: number;
    /** The node's cube. */
    min: [number, number, number];
    size: number;
}

/**
 * The tree a header describes, every node with its cube. Throws on a table that does not add up (more children
 * claimed than there are nodes, counts missing).
 */
export function buildOctree(header: PointCloudHeader): OctreeNode[] {
    const { mask, count } = header.nodes;
    if (mask.length !== count.length || mask.length === 0) throw new Error('The point cloud has no nodes');
    const nodes: OctreeNode[] = [{
        index: 0, level: 0, parent: -1, children: [-1, -1, -1, -1, -1, -1, -1, -1], count: count[0],
        min: [header.root.min[0], header.root.min[1], header.root.min[2]], size: header.root.size,
    }];
    let next = 1;
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const m = mask[i];
        const half = node.size / 2;
        for (let octant = 0; octant < 8; octant++) {
            if (!(m & (1 << octant))) continue;
            if (next >= mask.length) throw new Error('The point cloud\'s node table is damaged');
            const child: OctreeNode = {
                index: next, level: node.level + 1, parent: i, children: [-1, -1, -1, -1, -1, -1, -1, -1], count: count[next],
                min: [node.min[0] + (octant & 1 ? half : 0), node.min[1] + (octant & 2 ? half : 0), node.min[2] + (octant & 4 ? half : 0)],
                size: half,
            };
            node.children[octant] = next;
            nodes.push(child);
            next++;
        }
    }
    if (nodes.length !== mask.length) throw new Error('The point cloud\'s node table is damaged');
    return nodes;
}

/** The point spacing at `level` (metres). */
export function levelSpacing(header: Pick<PointCloudHeader, 'spacing'>, level: number): number {
    return header.spacing / 2 ** level;
}

/** Quantize `v` (a coordinate along one axis) into a node starting at `min` of side `size`. */
export function quantize(v: number, min: number, size: number): number {
    const q = Math.round(((v - min) / size) * POINT_QUANT);
    return q < 0 ? 0 : q > POINT_QUANT ? POINT_QUANT : q;
}

/** The coordinate a quantized `q` stands for. */
export function dequantize(q: number, min: number, size: number): number {
    return min + (q / POINT_QUANT) * size;
}

/** A point as read back from a node. */
export interface PointRecord {
    position: [number, number, number];
    intensity: number;
    color: [number, number, number];
    classification: number;
}

/** Write point `i` of a node (cube `min`, `size`) into `bytes`. */
export function writePoint(bytes: Uint8Array, i: number, min: readonly number[], size: number,
                           x: number, y: number, z: number, intensity: number,
                           r: number, g: number, b: number, classification: number): void {
    const o = i * POINT_STRIDE;
    const qx = quantize(x, min[0], size), qy = quantize(y, min[1], size), qz = quantize(z, min[2], size);
    bytes[o] = qx & 0xff; bytes[o + 1] = qx >>> 8;
    bytes[o + 2] = qy & 0xff; bytes[o + 3] = qy >>> 8;
    bytes[o + 4] = qz & 0xff; bytes[o + 5] = qz >>> 8;
    const it = intensity < 0 ? 0 : intensity > 65535 ? 65535 : Math.round(intensity);
    bytes[o + 6] = it & 0xff; bytes[o + 7] = it >>> 8;
    bytes[o + 8] = r; bytes[o + 9] = g; bytes[o + 10] = b; bytes[o + 11] = classification;
}

/** Read point `i` of a node's bytes. */
export function readPoint(bytes: Uint8Array, i: number, min: readonly number[], size: number): PointRecord {
    const o = i * POINT_STRIDE;
    const u16 = (k: number) => bytes[o + k] | (bytes[o + k + 1] << 8);
    return {
        position: [dequantize(u16(0), min[0], size), dequantize(u16(2), min[1], size), dequantize(u16(4), min[2], size)],
        intensity: u16(6),
        color: [bytes[o + 8], bytes[o + 9], bytes[o + 10]],
        classification: bytes[o + 11],
    };
}

/** Whether `header` is a point cloud header this engine reads (a later version, or a damaged one, is not). */
export function isPointCloudHeader(header: unknown): header is PointCloudHeader {
    const h = header as PointCloudHeader | null;
    return !!h && typeof h === 'object' && h.version === POINT_CLOUD_VERSION && typeof h.count === 'number'
        && !!h.root && Array.isArray(h.root.min) && typeof h.root.size === 'number'
        && !!h.nodes && Array.isArray(h.nodes.mask) && Array.isArray(h.nodes.count);
}
