import { describe, expect, it } from 'vitest';
import { programTable } from '../src/graphics/render/programs';
import { isVertexInputType } from '../src/graphics/rhi/webgpu/webgpuShaderProgram';

// The WebGPU device refuses a program whose vertex inputs it has no format for, and it builds the whole table before
// the first frame: one such program kept every application from starting on WebGPU, while WebGL 2 (which reflects the
// inputs off the linked program) drew it fine.

describe('the program table on WebGPU', () => {
    it('declares only vertex inputs the device has a format for', () => {
        const table = programTable();
        const inputs = table.flatMap(([program, p]) => (p.vertexInputs ?? []).map(i => ({ program, ...i })));
        expect(table.length).toBeGreaterThan(50);
        expect(inputs.length).toBeGreaterThan(50);
        expect(inputs.filter(i => !isVertexInputType(i.type)).map(i => `${i.program}: ${i.name} ${i.type}`)).toEqual([]);
    });
});
