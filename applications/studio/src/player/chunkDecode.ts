// The player's half of a published data.bin's chunk compression (features/publish/chunkCodec.ts): a chunk's
// stored bytes back to the exact bytes that were packed. DEFLATE through the browser's own DecompressionStream;
// meshoptimizer's index-sequence and vertex codecs through its decoder (about 30 KB with its WASM inlined; the
// only part of meshoptimizer the player carries, see vite.player.config.ts). Every result is a fresh buffer at
// offset 0, so typed-array views of it are aligned.
//
// No DOM beyond streams and no engine imports: index.tsx reads the manifest before the engine loads.

import { MeshoptDecoder } from 'meshoptimizer/decoder';
import type { ChunkRef } from '@cleo/app-kit/utils/chunkBlob';

let decoderReady: Promise<void> | null = null;

/** DEFLATE (zlib) -> its bytes. */
export async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Whether a chunk reference says its bytes were compressed. */
export const isEncoded = (ref: ChunkRef | undefined | null): boolean => !!ref?.c;

/** A chunk's stored bytes as they were packed. A chunk stored as it is comes back unchanged (the same view). */
export async function decodeChunk(stored: Uint8Array, ref: ChunkRef): Promise<Uint8Array> {
  if (!ref.c) return stored;
  const inflated = await inflate(stored);
  if (ref.c === 'z') return check(inflated, ref);
  decoderReady ??= MeshoptDecoder.ready;
  await decoderReady;
  const size = ref.s ?? 0;
  const length = ref.u ?? 0;
  if (!(size > 0) || length % size !== 0) throw new Error(`data.bin chunk ${ref.o}:${ref.l} has a bad codec header`);
  const out = new Uint8Array(length);
  if (ref.c === 'mi') MeshoptDecoder.decodeIndexSequence(out, length / size, size, inflated);
  else if (ref.c === 'mv') MeshoptDecoder.decodeVertexBuffer(out, length / size, size, inflated);
  else throw new Error(`data.bin chunk ${ref.o}:${ref.l} uses an unknown codec "${ref.c}": publish the application again`);
  return out;
}

/** A decoded chunk must be exactly as long as its reference says, or the file is damaged. */
function check(bytes: Uint8Array, ref: ChunkRef): Uint8Array {
  if (ref.u !== undefined && bytes.byteLength !== ref.u)
    throw new Error(`data.bin chunk ${ref.o}:${ref.l} decoded to ${bytes.byteLength} bytes, not ${ref.u}`);
  return bytes;
}
