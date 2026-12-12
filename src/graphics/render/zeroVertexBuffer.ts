import { device } from '../rhi/deviceHandle';
import type { Buffer as GpuBuffer } from '../rhi/resources';
import { BufferUsage } from '../rhi/types';

/**
 * One shared vertex buffer of zeros, at least `bytes` long: what a pipeline's extra vertex slot reads for a mesh
 * that has nothing of its own there (an animated mesh without morphs at the morph slots). Grows by replacing,
 * never reallocating: draws recorded earlier this frame may still read the old one until it submits, so the
 * outgrown ones are kept a while. Per device: a new device (a backend switch) starts a new one.
 */
let zero: { buffer: GpuBuffer; bytes: number; owner: unknown } | null = null;
const retired: GpuBuffer[] = [];

export function zeroVertexBuffer(bytes: number): GpuBuffer {
    const owner = device as unknown;
    if (!zero || zero.owner !== owner || zero.bytes < bytes) {
        const size = Math.max(1 << 20, bytes, zero && zero.owner === owner ? zero.bytes * 2 : 0);
        const fresh = device.reallocateBuffer(
            device.createBuffer({ label: 'zeroVertices', size: 0, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }),
            new Uint8Array(size));
        if (zero && zero.owner === owner) retired.push(zero.buffer);
        while (retired.length > 3) retired.shift()!.destroy();
        zero = { buffer: fresh, bytes: size, owner };
    }
    return zero.buffer;
}
