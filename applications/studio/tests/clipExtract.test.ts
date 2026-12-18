import { describe, it, expect } from 'vitest'
import { parseBvh } from 'cleo/animation/bvh'
import { buildAnimationAsset, storeSkin, type StoredClip } from '../src/utils/animationAssets'
import { cutStoredClip, freeClipName, loopOfStoredClip, toStoredClip } from '../src/utils/clipExtract'

// Extract clip cuts a range of a stored clip into a new one in the same source-rig space. What must hold: the cut is
// a plain storable record (arrays, not typed arrays), it plays only the range, and the loop search works on the
// clip as stored, against the skeleton the asset carries.

// Two legs and a spine, swinging once a second while the hips walk forward.
function walk(): string {
  const lines = [
    'HIERARCHY', 'ROOT Hips', '{', 'OFFSET 0 0 0', 'CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation',
    'JOINT Chest', '{', 'OFFSET 0 20 0', 'CHANNELS 3 Zrotation Xrotation Yrotation',
    'JOINT Neck', '{', 'OFFSET 0 25 0', 'CHANNELS 3 Zrotation Xrotation Yrotation',
    'JOINT Head', '{', 'OFFSET 0 10 0', 'CHANNELS 3 Zrotation Xrotation Yrotation', 'End Site', '{', 'OFFSET 0 10 0', '}', '}', '}', '}',
  ]
  for (const [side, x] of [['Left', 1], ['Right', -1]] as const) {
    lines.push(`JOINT ${side}Hip`, '{', `OFFSET ${x * 10} 0 0`, 'CHANNELS 3 Zrotation Xrotation Yrotation',
      `JOINT ${side}Knee`, '{', 'OFFSET 0 -45 0', 'CHANNELS 3 Zrotation Xrotation Yrotation',
      `JOINT ${side}Ankle`, '{', 'OFFSET 0 -45 0', 'CHANNELS 3 Zrotation Xrotation Yrotation',
      `JOINT ${side}Toe`, '{', 'OFFSET 0 -5 10', 'CHANNELS 3 Zrotation Xrotation Yrotation', 'End Site', '{', 'OFFSET 0 0 5', '}', '}', '}', '}', '}')
  }
  lines.push('}')
  const fps = 60, n = 181
  lines.push('MOTION', `Frames: ${n}`, `Frame Time: ${1 / fps}`)
  for (let f = 0; f < n; f++) {
    const t = f / fps, swing = 30 * Math.sin(2 * Math.PI * t)
    lines.push([0, 90, 100 * t, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, swing, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -swing, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0].join(' '))
  }
  return lines.join('\n')
}

function asset() {
  const { skin, animations } = parseBvh(walk(), 'Walk Take')
  const clip = toStoredClip(animations[0])
  return { asset: buildAnimationAsset('Walk Take', [clip], storeSkin(skin)), clip }
}

describe('Extract clip', () => {
  it('cuts a storable clip of the range, in place and re-keyed', () => {
    const { asset: a, clip } = asset()
    const cut = cutStoredClip(a, clip, { start: 0.5, end: 1.5, name: 'Walk Loop', fps: 30, inPlace: 'average' }) as StoredClip
    expect(cut.name).toBe('Walk Loop')
    expect(Array.isArray(cut.samplers[0].input)).toBe(true)
    expect(Array.isArray(cut.samplers[0].output)).toBe(true)
    expect(cut.samplers[0].input).toHaveLength(31)
    expect(cut.samplers[0].input[30]).toBeCloseTo(1, 9)
    // In place: the hips end where they start.
    const hips = cut.channels.find(c => c.targetNodeIndex === 0 && c.targetPath === 'translation')!
    const out = cut.samplers[hips.samplerIndex].output
    expect(out[out.length - 1]).toBeCloseTo(out[2], 4)
    expect(cut.rootMotion).toBeUndefined()
    // Single precision, so the project folder stores its keys in 4 bytes each.
    for (const s of cut.samplers) for (const v of [...s.input, ...s.output]) expect(Math.fround(v)).toBe(v)
  })

  it('snaps the end of a range to a whole stride after its start', () => {
    const { asset: a, clip } = asset()
    const fit = loopOfStoredClip(a, clip, 0.4, 1.2)!
    expect(fit.end).toBeCloseTo(1.4, 2)
  })

  it('gives the cut a name nothing on the skeleton uses yet', () => {
    expect(freeClipName('Walk', ['Run'])).toBe('Walk')
    expect(freeClipName('Walk', ['Walk', 'Walk 2'])).toBe('Walk 3')
    expect(freeClipName('  ', [])).toBe('Clip')
  })

  it('cannot cut a clip with no skeleton to cut on', () => {
    const { clip } = asset()
    expect(cutStoredClip(buildAnimationAsset('Bare', [clip], null), clip, { start: 0, end: 1, name: 'x' })).toBeNull()
  })
})
