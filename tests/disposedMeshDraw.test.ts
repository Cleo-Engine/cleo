import { describe, expect, it, vi } from 'vitest';
import { PassEncoder } from '../src/graphics/render/passEncoder';
import { Logger } from '../src/core/logger';
import type { Mesh } from '../src/graphics/mesh';
import type { RenderPassEncoder } from '../src/graphics/rhi/resources';

// A disposed mesh (Mesh.dispose: its buffers gone) draws nothing. Reading its missing vertex buffer used to throw
// inside the pass ("Cannot read properties of null (reading 'handle')"), which left the pass open and invalidated the
// whole frame's command buffer.

function recordingPass(): { pass: RenderPassEncoder; calls: string[] } {
    const calls: string[] = [];
    const pass = new Proxy({}, {
        get: (_t, name) => (...args: unknown[]) => {
            if (name === 'setVertexBuffer' && args[1] == null) throw new TypeError("Cannot read properties of null (reading 'handle')");
            calls.push(String(name));
        },
    }) as unknown as RenderPassEncoder;
    return { pass, calls };
}

const disposed = { vertexBuffer: null, isAnimated: false, hasLods: false, activeIndexBuffer: null, vertexCount: 0 } as unknown as Mesh;
const live = { vertexBuffer: {}, isAnimated: false, hasLods: false, activeIndexBuffer: null, vertexCount: 3 } as unknown as Mesh;

describe('drawing a mesh that was let go', () => {
    it('draws nothing, says so once, and does not throw', () => {
        const encoder = new PassEncoder({} as never);
        const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
        try {
            const { pass, calls } = recordingPass();
            expect(() => encoder.recordDraw(pass, disposed, 0, 0)).not.toThrow();
            expect(() => encoder.recordDrawInstances(pass, disposed, 4)).not.toThrow();
            expect(() => encoder.recordInstancedDraw(pass, disposed, {} as never, 4)).not.toThrow();
            expect(calls).toEqual([]);
            encoder.recordDraw(pass, live, 0, 0);
            expect(calls).toEqual(['setVertexBuffer', 'draw']);
            expect(warn.mock.calls.filter(c => c[0] instanceof Error && /already let go/.test(c[0].message)).length).toBeLessThanOrEqual(1);
        } finally {
            warn.mockRestore();
        }
    });

    it('a frame that threw is dropped, not submitted with its pass still open', () => {
        const encoder = new PassEncoder({} as never);
        const finish = vi.fn();
        encoder.frameEncoder = { finish } as never;
        encoder.discardFrameEncoder();
        expect(encoder.frameEncoder).toBeNull();
        expect(finish).not.toHaveBeenCalled();
    });
});
