import { describe, it, expect } from 'vitest'
import { packPayloads, inflatePayloads, type PayloadSink, type PayloadSource } from '../src/utils/payloads'
import { estimateAssetBytes } from '../src/utils/assetSize'
import { hashAsset } from '../src/utils/assetHash'
import { parseMorphTargets } from 'cleo/animation/morphTargets'

// A model's morphs and a clip's named curves ride in the binary payloads (the export bundle, the project folder,
// the published application's payload chunk), not as JSON, and come back readable.

function memory() {
  const stored: Uint8Array[] = []
  const sink: PayloadSink<{ i: number }> = {
    minBytes: 0,
    deflate: false,
    add(view) { stored.push(new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength))); return { i: stored.length - 1 } },
    geometry: record => record,
  }
  const source: PayloadSource<{ i: number }> = {
    bytes: r => stored[r.i],
    floats: r => new Float32Array(stored[r.i].buffer),
    u16: r => new Uint16Array(stored[r.i].buffer),
    u32: r => new Uint32Array(stored[r.i].buffer),
    geometry: () => undefined,
  }
  return { stored, sink, source }
}

const morphsJson = () => ({
  names: ['jawOpen', 'smile'],
  offsets: new Uint32Array([0, 2, 3]),
  vertices: new Uint32Array([1, 5, 2]),
  deltas: new Float32Array([0, -0.5, 0, 0, -0.25, 0, 0.1, 0, 0]),
  normalDeltas: new Float32Array(9).fill(0.01),
})

describe('morph payloads', () => {
  it('packs a model’s morphs and a clip’s curves into binary, and inflates them back', async () => {
    const { stored, sink, source } = memory()
    const root = {
      model: { morphs: morphsJson(), morphDefaults: { smile: 0.2 } },
      clip: { name: 'Talk', samplers: [], channels: [], curves: [{ name: 'jawOpen', input: [0, 0.5, 1], output: [0, 1, 0], interpolation: 'LINEAR' }] },
    }
    await packPayloads([root], sink)
    expect(stored.length).toBe(6)                                  // offsets, vertices, deltas, normals, curve input, output
    expect((root.model.morphs as any).deltas.$f32).toBeDefined()
    await inflatePayloads([root], source)
    const back = parseMorphTargets(root.model.morphs)!
    expect(back.names).toEqual(['jawOpen', 'smile'])
    expect(Array.from(back.vertices)).toEqual([1, 5, 2])
    expect(Array.from(back.offsets)).toEqual([0, 2, 3])
    expect(back.deltas[1]).toBeCloseTo(-0.5, 6)
    expect(back.normalDeltas![0]).toBeCloseTo(0.01, 6)
    expect(root.model.morphDefaults).toEqual({ smile: 0.2 })
    expect(Array.from(root.clip.curves[0].output)).toEqual([0, 1, 0])
  })

  it('counts morphs as per-vertex data, and leaves the hash of a model without morphs alone', () => {
    const asset = { nodeJson: { model: { geometry: {}, morphs: morphsJson() } } }
    const size = estimateAssetBytes(asset)
    expect(size.joints).toBeGreaterThan(0)
    expect(size.other).toBe(estimateAssetBytes({ nodeJson: { model: { geometry: {} } } }).other)
    // Morph defaults are pushed to placed copies in place: a change to them alone is not structural.
    const a = { id: 'm', nodeJson: { model: { geometry: {}, morphDefaults: { smile: 0.2 } } } }
    const b = { id: 'm', nodeJson: { model: { geometry: {}, morphDefaults: { smile: 0.9 } } } }
    expect(hashAsset(a)).toBe(hashAsset(b))
  })
})
