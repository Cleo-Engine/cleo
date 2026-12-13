// How a published game.bin compresses its chunks, LOSSLESSLY, so the player gets back the exact bytes (see
// player/chunkDecode.ts for the other half). Each chunk is compressed on its own -- the player reads game.bin by
// byte range, so a host's gzip of the whole file could never help -- and keeps the smallest of:
//
//   (none) the bytes as they are: an image, a sound, a GI bake, anything already compressed;
//   'z'    DEFLATE (zlib), the format the browser's DecompressionStream reads natively;
//   'mi'   meshoptimizer's index SEQUENCE codec, then DEFLATE: a mesh's indices, which it encodes as small deltas
//          (exact, unlike its triangle codec, which rotates triangles);
//   'mv'   meshoptimizer's vertex codec over one attribute (its element size `s`), then DEFLATE: what it gains
//          on tangents and texture coordinates.
//
// Both codecs are meant to be followed by a general-purpose compressor, and both are exact: decoding returns the
// bytes that went in. `u` is the decoded length.
//
// No DOM, no engine: this runs in projectWorker.ts.

import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { deflateBytes } from '@cleo/app-kit/utils/bytes';
import type { ChunkCodec } from '@cleo/app-kit/utils/chunkBlob';

/** What a chunk holds, for which codecs are worth a try. */
export type ChunkKind =
  | { kind: 'store' }
  | { kind: 'bytes' }
  | { kind: 'indices'; size: 2 | 4 }
  | { kind: 'vertices'; stride: number };

export interface EncodedChunk {
  bytes: Uint8Array;
  c?: ChunkCodec;
  /** The decoded length, when compressed. */
  u?: number;
  /** The element size the meshopt codecs decode with. */
  s?: number;
}

/** A compressed chunk must save at least this share of its bytes, or it ships as it is (decoding costs time). */
const MIN_SAVING = 0.05;

let encoderReady: Promise<void> | null = null;
const encoder = (): Promise<void> => (encoderReady ??= MeshoptEncoder.ready);

const view8 = (v: ArrayBufferView): Uint8Array => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);

/** `bytes` compressed the best way its kind allows, or as it is when nothing saves enough. */
export async function encodeChunk(view: ArrayBufferView, how: ChunkKind): Promise<EncodedChunk> {
  const raw = view8(view);
  if (how.kind === 'store' || raw.byteLength < 64) return { bytes: raw };
  const candidates: EncodedChunk[] = [];
  try { candidates.push({ bytes: await deflateBytes(raw), c: 'z', u: raw.byteLength }); } catch { /* ship it raw */ }

  if (how.kind === 'indices' && raw.byteLength % how.size === 0) {
    try {
      await encoder();
      const count = raw.byteLength / how.size;
      const seq = MeshoptEncoder.encodeIndexSequence(raw, count, how.size);
      candidates.push({ bytes: await deflateBytes(seq), c: 'mi', u: raw.byteLength, s: how.size });
    } catch { /* deflate alone */ }
  }
  // The vertex codec takes 4..256-byte elements, a multiple of 4.
  if (how.kind === 'vertices' && how.stride % 4 === 0 && how.stride >= 4 && how.stride <= 256 && raw.byteLength % how.stride === 0) {
    try {
      await encoder();
      const count = raw.byteLength / how.stride;
      const vbuf = MeshoptEncoder.encodeVertexBuffer(raw, count, how.stride);
      candidates.push({ bytes: await deflateBytes(vbuf), c: 'mv', u: raw.byteLength, s: how.stride });
    } catch { /* deflate alone */ }
  }

  let best: EncodedChunk = { bytes: raw };
  for (const c of candidates) if (c.bytes.byteLength < best.bytes.byteLength) best = c;
  return best.bytes.byteLength <= raw.byteLength * (1 - MIN_SAVING) ? best : { bytes: raw };
}
