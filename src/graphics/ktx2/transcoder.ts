// Turning a Basis-encoded KTX2 texture's levels into GPU blocks: the contract the engine loads through, and the one
// function that does it with the Basis Universal transcoder (src/graphics/ktx2/basis/). That function runs in a
// worker (basisWorkerPool.ts) in a browser, and on the calling thread in tests and tools (createInlineTranscoder).
//
// The transcoder needs the whole file's length even to transcode one level: it checks every level's range against
// the buffer before it starts. Levels not yet read may be zeros, and the levels asked for come out exactly as they
// would from the whole file (measured: research_notes/Texture compression and streaming for Cleo/). A streamer
// therefore hands over a whole-size buffer with the metadata and the levels it wants filled in.

import type { BasisTarget } from './formatSelect';

/** One transcoded level: tightly packed blocks (or RGBA8 rows), and the level's size in texels. */
export interface TranscodedLevel {
    readonly level: number;
    readonly width: number;
    readonly height: number;
    readonly data: Uint8Array;
}

/** What to transcode: a whole-length file (levels outside `levels` may be zeros), which levels, and to what. */
export interface TranscodeRequest {
    readonly file: Uint8Array;
    readonly levels: readonly number[];
    readonly target: BasisTarget;
}

/** Transcodes KTX2 levels, wherever it runs. Rejects with the transcoder's reason when a level cannot be made. */
export interface Ktx2Transcoder {
    transcode(request: TranscodeRequest): Promise<TranscodedLevel[]>;
    /** Stop its workers. Pending requests reject. */
    dispose(): void;
}

/** The parts of the Basis module (`await BASIS()`) this file uses. */
export interface BasisModule {
    initializeBasis(): void;
    KTX2File: new (bytes: Uint8Array) => {
        isValid(): boolean;
        getWidth(): number;
        getHeight(): number;
        getLevels(): number;
        startTranscoding(): boolean;
        getImageTranscodedSizeInBytes(level: number, layer: number, face: number, format: number): number;
        transcodeImage(dst: Uint8Array, level: number, layer: number, face: number, format: number,
                       getAlphaForOpaque: number, channel0: number, channel1: number): number;
        close(): void;
        delete(): void;
    };
    transcoder_texture_format: Record<string, { value: number }>;
}

/**
 * Transcode `levels` of `file` to `target` with an initialised Basis module. SELF-CONTAINED: it names nothing but
 * its arguments, because basisWorkerPool.ts runs its source text inside a worker.
 */
export function basisTranscodeLevels(basis: BasisModule, file: Uint8Array, levels: readonly number[],
                                     target: string): { level: number; width: number; height: number; data: Uint8Array }[] {
    const format = basis.transcoder_texture_format['cTF' + target];
    if (!format) throw new Error('the Basis transcoder has no target ' + target);
    const ktx2 = new basis.KTX2File(file);
    try {
        if (!ktx2.isValid()) throw new Error('the Basis transcoder could not read this KTX2 file');
        if (!ktx2.startTranscoding()) throw new Error('the Basis transcoder could not start on this KTX2 file');
        const width = ktx2.getWidth(), height = ktx2.getHeight(), count = ktx2.getLevels();
        const out: { level: number; width: number; height: number; data: Uint8Array }[] = [];
        for (const level of levels) {
            if (level < 0 || level >= count) throw new Error('this KTX2 file has no level ' + level);
            const data = new Uint8Array(ktx2.getImageTranscodedSizeInBytes(level, 0, 0, format.value));
            // -1, -1: the default channels (two-channel targets read R and G, or the alpha slice for ETC1S).
            if (!ktx2.transcodeImage(data, level, 0, 0, format.value, 0, -1, -1))
                throw new Error('the Basis transcoder could not transcode level ' + level + ' to ' + target);
            out.push({ level, width: Math.max(1, width >> level), height: Math.max(1, height >> level), data });
        }
        return out;
    } finally {
        ktx2.close();
        ktx2.delete();
    }
}

/** A transcoder on the calling thread, over a Basis module the caller loaded: for tests and tools, never a frame. */
export function createInlineTranscoder(basis: BasisModule): Ktx2Transcoder {
    return {
        transcode: async ({ file, levels, target }) => basisTranscodeLevels(basis, file, levels, target),
        dispose: () => { /* nothing held */ },
    };
}

/**
 * A transcoder made on first use: what a host installs at startup so a session that never meets a KTX2 texture
 * never fetches the transcoder (a megabyte of WebAssembly) or starts its workers.
 */
export function createLazyTranscoder(make: () => Ktx2Transcoder): Ktx2Transcoder {
    let made: Ktx2Transcoder | null = null;
    return {
        transcode: request => (made ??= make()).transcode(request),
        dispose: () => { made?.dispose(); made = null; },
    };
}

/**
 * Level 0 of a KTX2 file as RGBA8 rows, top-down: for a host that keeps decodable images (Studio stores an imported
 * KTX2 as a PNG) rather than GPU blocks.
 */
export async function ktx2ToRgba(transcoder: Ktx2Transcoder, file: Uint8Array): Promise<TranscodedLevel> {
    const [level] = await transcoder.transcode({ file, levels: [0], target: 'RGBA32' });
    return level;
}
