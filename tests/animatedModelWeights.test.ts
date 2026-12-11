import { describe, it, expect, beforeAll, vi } from 'vitest';
import { mat4 } from 'gl-matrix';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { device, setDevice } from '../src/graphics/rhi/deviceHandle';
import { Geometry } from '../src/core/geometry';
import { AnimatedModel, packBoneStreams, type Skin } from '../src/animation/animatedModel';
import { Material } from '../src/graphics/material';

// Skin weights edited live (the Creator's weight brush): `setJointWeights` rewrites a range of vertices on
// the CPU and on the GPU, normalised exactly as the constructor's upload normalises them, and refuses a
// range that does not fit rather than writing past the buffers.

beforeAll(() => {
  // The stub context of submeshRoundTrip.test.ts: enough of WebGL2 for buffers to be made, nothing drawn.
  let n = 0;
  const constants: Record<string, number> = {
    UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
  };
  const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
  const gl = new Proxy({}, {
    get: (_t, key: string) => (key in constants ? constants[key]
      : objects.has(key) ? () => ({ id: ++n })
      : () => undefined),
  });
  setGLContext(gl as any);
  setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

const skin = (): Skin => ({
  joints: [
    { nodeIndex: 0, inverseBindMatrix: mat4.create() },
    { nodeIndex: 1, inverseBindMatrix: mat4.fromTranslation(mat4.create(), [0, -1, 0]), parentIndex: 0 },
  ],
  skeleton: 0,
  nodeParents: new Map([[1, 0]]),
});

const model = () => new AnimatedModel(
  new Geometry([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], [0, 0, 1, 0, 0, 1, 1, 1], [0, 1, 2, 1, 3, 2]),
  Material.Basic({ color: [1, 1, 1], opacity: 1, texture: 'Null' }),
  skin(),
  new Float32Array(16),
  new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
);

describe('packBoneStreams', () => {
  it('floors the indices and normalises the weights', () => {
    const p = packBoneStreams([1.7, 0, 0, 0], [2, 2, 0, 0], 0, 1);
    expect([...p.indices]).toEqual([1, 0, 0, 0]);
    expect([...p.weights]).toEqual([0.5, 0.5, 0, 0]);
  });

  it('gives joint 0 the whole weight when there is none, or no data', () => {
    expect([...packBoneStreams([3, 2, 0, 0], [0, 0, 0, 0], 0, 1).weights]).toEqual([1, 0, 0, 0]);
    const missing = packBoneStreams(null, null, 0, 2);
    expect([...missing.indices]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect([...missing.weights]).toEqual([1, 0, 0, 0, 1, 0, 0, 0]);
  });

  it('reads from `first` on', () => {
    const p = packBoneStreams([0, 0, 0, 0, 1, 0, 0, 0], [1, 0, 0, 0, 0, 4, 0, 0], 1, 1);
    expect([...p.indices]).toEqual([1, 0, 0, 0]);
    expect([...p.weights]).toEqual([0, 1, 0, 0]);
  });
});

describe('AnimatedModel.setJointWeights', () => {
  it('writes the range to both bone buffers at its byte offset, normalised', () => {
    const m = model();
    const write = vi.spyOn(device, 'writeBuffer');
    m.setJointWeights([1, 0, 0, 0, 1, 0, 0, 0], [3, 1, 0, 0, 0, 0, 0, 0], 1);
    expect(write).toHaveBeenCalledTimes(2);
    const [indexCall, weightCall] = write.mock.calls;
    expect(indexCall[0]).toBe(m.mesh.boneIndicesBuffer);
    expect(indexCall[1]).toBe(16);
    expect([...(indexCall[2] as Int32Array)]).toEqual([1, 0, 0, 0, 1, 0, 0, 0]);
    expect(weightCall[0]).toBe(m.mesh.boneWeightsBuffer);
    expect(weightCall[1]).toBe(16);
    expect([...(weightCall[2] as Float32Array)]).toEqual([0.75, 0.25, 0, 0, 1, 0, 0, 0]);
    write.mockRestore();
  });

  it('keeps the raw values in the model\'s own arrays, which CPU readers use', () => {
    const m = model();
    m.setJointWeights([1, 0, 0, 0], [3, 1, 0, 0], 3);
    expect([...m.jointIndices!.subarray(12, 16)]).toEqual([1, 0, 0, 0]);
    expect([...m.jointWeights!.subarray(12, 16)]).toEqual([3, 1, 0, 0]);
    expect([...m.jointWeights!.subarray(0, 4)]).toEqual([1, 0, 0, 0]);
  });

  it('refuses a range that does not fit, or arrays that disagree', () => {
    const m = model();
    expect(() => m.setJointWeights([0, 0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 1, 0, 0, 0], 3)).toThrow(RangeError);
    expect(() => m.setJointWeights([0, 0, 0, 0], [1, 0, 0, 0, 1, 0, 0, 0])).toThrow(RangeError);
    expect(() => m.setJointWeights([0, 0, 0], [1, 0, 0])).toThrow(RangeError);
  });
});
