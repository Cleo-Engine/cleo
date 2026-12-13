import { describe, it, expect } from 'vitest'
import { linesToBake, mouthStateOf, speechSamples } from '../src/features/dialogue/lipSync'

// Lip sync in Studio: whether a line's baked mouth still fits its voice and words, which lines a "Bake all" bakes,
// and the samples the speech reader is given (channels mixed, the slice cut, slow rates brought up to 16 kHz).

const line = (extra: Record<string, unknown> = {}) => ({ id: 'l', sampleId: 'v.wav', slice: '', text: 'Over here', ...extra }) as any

describe('lip sync', () => {
  it('says whether a line is baked, and whether its mouth still fits', () => {
    expect(mouthStateOf(line({ sampleId: '' }))).toBe('silent')
    expect(mouthStateOf(line())).toBe('none')
    const mouth = { shapes: 'XD', times: [0, 0.1, 0.5], voice: 'v.wav', words: 'Over here' }
    expect(mouthStateOf(line({ mouth }))).toBe('baked')
    expect(mouthStateOf(line({ mouth, text: 'Over there' }))).toBe('stale')
    expect(mouthStateOf(line({ mouth, slice: 'b' }))).toBe('stale')
    expect(mouthStateOf(line({ mouth: { ...mouth, voice: 'v.wav#b' }, slice: 'b' }))).toBe('baked')
    expect(linesToBake([line({ id: 'a' }), line({ id: 'b', mouth }), line({ id: 'c', sampleId: '' }), line({ id: 'd', mouth, text: 'x' })]).map(l => l.id)).toEqual(['a', 'd'])
  })

  it('mixes the channels, cuts the slice, and brings a slow rate up to 16 kHz', () => {
    const buffer = (rate: number, channels: Float32Array[]) => ({
      numberOfChannels: channels.length, sampleRate: rate, length: channels[0].length, getChannelData: (c: number) => channels[c],
    })
    const left = new Float32Array([1, 1, 1, 1, 1, 1, 1, 1]), right = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0])
    const stereo = speechSamples(buffer(16000, [left, right]))
    expect(stereo.sampleRate).toBe(16000)
    expect([...stereo.samples]).toEqual([0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5])
    const ramp = new Float32Array(48000).map((_, i) => i / 48000)
    const cut = speechSamples(buffer(48000, [ramp]), { start: 0.5, end: 0.75 })
    expect(cut.samples.length).toBe(12000)
    expect(cut.samples[0]).toBeCloseTo(0.5)
    const slow = speechSamples(buffer(8000, [new Float32Array([0, 1, 0, 1])]))
    expect(slow.sampleRate).toBe(16000)
    expect([...slow.samples]).toEqual([0, 0.5, 1, 0.5, 0, 0.5, 1, 1])
  })
})
