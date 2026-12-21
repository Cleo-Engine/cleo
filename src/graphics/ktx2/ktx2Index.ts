// What a KTX2 texture is, read from the front of the file: its size, how it is encoded, and where each mip level's
// bytes are. Enough to pick a GPU format and allocate before a single level has arrived, which is what lets a
// texture be registered at once and filled as its levels stream in.
//
// A KTX2 file keeps its header, level index, format descriptor (DFD), key/values and Basis global data at the front,
// and its levels after them SMALLEST FIRST (the 1x1 level nearest the front, level 0 at the end). So the bytes up to
// {@link Ktx2Index.metadataEnd} plus a few small levels are a prefix of the file: one range read draws a blurry
// texture, and the large levels follow. The KTX 2.0 spec: https://registry.khronos.org/KTX/specs/2.0/ktxspec.v2.html
//
// Pure: no DOM, no engine imports.

/** The 12 bytes every KTX2 file starts with: «KTX 20»\r\n\x1A\n. */
const KTX2_IDENTIFIER = [0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A];

/** Bytes before the level index: identifier, fixed header and the index offsets. */
const HEADER_BYTES = 80;
/** Bytes per level index entry: byteOffset, byteLength, uncompressedByteLength, each a uint64. */
const LEVEL_ENTRY_BYTES = 24;

/** KHR_DF color models Basis writes (khr_df.h). */
const COLOR_MODEL_ETC1S = 163;
const COLOR_MODEL_UASTC = 166;
/** VK_FORMAT_ASTC_4x4_SFLOAT_BLOCK, how a UASTC HDR 4x4 file declares itself. */
const VK_FORMAT_ASTC_4X4_SFLOAT = 1000066000;
/** KHR_DF transfer function: sRGB. */
const TRANSFER_SRGB = 2;

/** How the texture's blocks are encoded, which decides what it can be transcoded to and how well. */
export type Ktx2Mode = 'etc1s' | 'uastc' | 'uastc-hdr';

/** Supercompression applied to each level (KTX2 `supercompressionScheme`). */
export type Ktx2Supercompression = 'none' | 'basislz' | 'zstd' | 'zlib';
const SUPERCOMPRESSION: readonly Ktx2Supercompression[] = ['none', 'basislz', 'zstd', 'zlib'];

/** Where one mip level's bytes are in the file. */
export interface Ktx2Level {
    /** Byte offset from the start of the file. */
    readonly offset: number;
    readonly length: number;
}

export interface Ktx2Index {
    readonly width: number;
    readonly height: number;
    /** Mip levels stored, level 0 the largest. */
    readonly levelCount: number;
    readonly mode: Ktx2Mode;
    readonly supercompression: Ktx2Supercompression;
    /** Whether the texture carries alpha (ETC1S: a second slice; UASTC: an RGBA or RRRG channel layout). */
    readonly hasAlpha: boolean;
    /** Whether the DFD says the colour is sRGB-encoded. The engine decodes colour itself either way. */
    readonly srgb: boolean;
    /** Each level's bytes, by level (index 0 is level 0, stored LAST in the file). */
    readonly levels: readonly Ktx2Level[];
    /**
     * Where the metadata ends: header, level index, DFD, key/values and global data. Every level starts at or after
     * it, so a reader needs these bytes before any level can be transcoded.
     */
    readonly metadataEnd: number;
    /** The file's whole length, as its last level ends. */
    readonly byteLength: number;
}

/** Why `bytes` is not a KTX2 file this engine can read, as a sentence; thrown by {@link readKtx2Index}. */
export class Ktx2FormatError extends Error {
    constructor(message: string) { super(message); this.name = 'Ktx2FormatError'; }
}

/** Whether `bytes` starts with the KTX2 identifier. */
export function isKtx2(bytes: Uint8Array): boolean {
    if (bytes.byteLength < KTX2_IDENTIFIER.length) return false;
    for (let i = 0; i < KTX2_IDENTIFIER.length; i++) if (bytes[i] !== KTX2_IDENTIFIER[i]) return false;
    return true;
}

/**
 * Bytes {@link readKtx2Index} needs before it can say where the metadata ends: the header and the level index.
 * `levelCount` comes from the header's first 80 bytes, so a reader asks for those (or a generous first read) first.
 */
export function ktx2IndexBytes(header: Uint8Array): number {
    if (header.byteLength < HEADER_BYTES) return HEADER_BYTES;
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    return HEADER_BYTES + Math.max(1, view.getUint32(40, true)) * LEVEL_ENTRY_BYTES;
}

/**
 * Read a KTX2 file's index from its first bytes: at least the header, the level index and the DFD (a prefix of
 * {@link Ktx2Index.metadataEnd} bytes always suffices; the whole file does too). Only 2D textures of one layer and
 * one face, encoded ETC1S, UASTC LDR 4x4 or UASTC HDR 4x4, are accepted: what the engine publishes and loads.
 */
export function readKtx2Index(bytes: Uint8Array): Ktx2Index {
    if (!isKtx2(bytes)) throw new Ktx2FormatError('not a KTX2 file');
    const need = ktx2IndexBytes(bytes);
    if (bytes.byteLength < need) throw new Ktx2FormatError(`the KTX2 index needs ${need} bytes, ${bytes.byteLength} were read`);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u32 = (o: number) => view.getUint32(o, true);
    const u64 = (o: number) => Number(view.getBigUint64(o, true));

    const vkFormat = u32(12);
    const width = u32(20), height = u32(24), depth = u32(28);
    const layers = u32(32), faces = u32(36);
    const levelCount = Math.max(1, u32(40));
    const scheme = u32(44);
    const dfdOffset = u32(48), dfdLength = u32(52);
    const kvdOffset = u32(56), kvdLength = u32(60);
    const sgdOffset = u64(64), sgdLength = u64(72);

    if (!width || !height) throw new Ktx2FormatError(`a KTX2 texture of ${width}x${height} has no pixels`);
    if (depth > 1 || layers > 1 || faces > 1)
        throw new Ktx2FormatError('only 2D KTX2 textures of one layer and one face are read');
    const supercompression = SUPERCOMPRESSION[scheme];
    if (!supercompression) throw new Ktx2FormatError(`unknown KTX2 supercompression scheme ${scheme}`);

    const levels: Ktx2Level[] = [];
    let byteLength = 0;
    for (let i = 0; i < levelCount; i++) {
        const entry = HEADER_BYTES + i * LEVEL_ENTRY_BYTES;
        const level = { offset: u64(entry), length: u64(entry + 8) };
        levels.push(level);
        byteLength = Math.max(byteLength, level.offset + level.length);
    }
    const metadataEnd = Math.max(
        HEADER_BYTES + levelCount * LEVEL_ENTRY_BYTES,
        dfdOffset + dfdLength, kvdOffset + kvdLength, sgdLength ? sgdOffset + sgdLength : 0,
    );

    // The DFD's basic block: color model, transfer function and the channel of each sample.
    if (bytes.byteLength < dfdOffset + dfdLength || dfdLength < 4 + 24)
        throw new Ktx2FormatError('the KTX2 data format descriptor was not read');
    const block = dfdOffset + 4;
    const colorModel = view.getUint8(block + 8);
    const transfer = view.getUint8(block + 10);
    const blockSize = view.getUint16(block + 6, true);
    const samples = Math.max(0, Math.floor((blockSize - 24) / 16));
    const channel = (s: number) => view.getUint8(block + 24 + s * 16 + 3) & 0x0F;

    let mode: Ktx2Mode;
    let hasAlpha: boolean;
    if (vkFormat === 0 && colorModel === COLOR_MODEL_ETC1S) {
        mode = 'etc1s';
        if (supercompression !== 'basislz') throw new Ktx2FormatError('an ETC1S KTX2 texture must be BasisLZ-supercompressed');
        // Slice 0 is RGB; a second slice, channel AAA (15), is the alpha.
        hasAlpha = samples > 1 && channel(1) === 15;
    } else if (vkFormat === 0 && colorModel === COLOR_MODEL_UASTC) {
        mode = 'uastc';
        // KHR_DF_CHANNEL_UASTC_RGBA (3) and _RRRG (5) carry alpha; RGB (0), RRR (4) and RG (6) do not.
        const c = samples > 0 ? channel(0) : 0;
        hasAlpha = c === 3 || c === 5;
    } else if (vkFormat === VK_FORMAT_ASTC_4X4_SFLOAT) {
        mode = 'uastc-hdr';
        hasAlpha = false;
    } else {
        throw new Ktx2FormatError(`a KTX2 texture of VkFormat ${vkFormat} and color model ${colorModel} is not ` +
                                  'Basis-encoded (ETC1S, UASTC or UASTC HDR)');
    }

    return {
        width, height, levelCount, mode, supercompression, hasAlpha, srgb: transfer === TRANSFER_SRGB,
        levels, metadataEnd, byteLength,
    };
}

/**
 * The levels from `first` down to the smallest, with the one byte range that holds them all: levels are stored
 * smallest first, so the tail of a chain is contiguous, ending where `first` ends.
 */
export function ktx2TailRange(index: Ktx2Index, first: number): { offset: number; length: number } {
    const from = Math.max(0, Math.min(first, index.levelCount - 1));
    let start = Infinity, end = 0;
    for (let i = from; i < index.levelCount; i++) {
        const level = index.levels[i];
        start = Math.min(start, level.offset);
        end = Math.max(end, level.offset + level.length);
    }
    return { offset: start, length: end - start };
}

/** Levels in a full chain over the larger side: what a texture of this size has when it carries every mip. */
export function fullChainLevels(width: number, height: number): number {
    return Math.floor(Math.log2(Math.max(1, width, height))) + 1;
}
