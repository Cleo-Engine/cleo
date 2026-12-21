import { describe, it, expect } from 'vitest'
import { DEFAULT_STAIN_LIFETIME, lookOf, mergeCreatorEffect, spriteEffectFromBake } from '../src/features/creator/creatorFx'
import { creatorIds } from '../src/features/creator/creatorLinks'

// A Cleo Creator FX bake as a Studio sprite effect (features/creator/creatorFx.ts): set up from what the bake holds with
// nothing for the user to set, and a later bake keeping what the user changed since.

const smokeBake = {
  params: { medium: 'gas', emission: 0, smokeColor: [0.4, 0.4, 0.42, 1], regionSize: [1, 2, 1] },
  output: {
    columns: 8, rows: 8, frames: 64, fps: 30, medium: 'gas', tileWidth: 64, tileHeight: 128, glows: false,
    particleFlipbook: { columns: 8, rows: 8, frames: 64, mode: 'fps', fps: 30 },
    frame: { size: [1.1, 2.2], pivot: [0.5, 0.05] },
    outputs: { sixWay: { positive: 'fx_6way_pos.png', negative: 'fx_6way_neg.png' } },
  },
}

const bloodBake = {
  params: { medium: 'liquid', regionSize: [2, 1, 2] },
  output: {
    columns: 4, rows: 4, frames: 16, fps: 24, medium: 'liquid', tileWidth: 128, tileHeight: 128,
    particleFlipbook: { columns: 4, rows: 4, frames: 16, mode: 'life', fps: 24 },
    frame: { size: [2.04, 2.04], pivot: [0.5, 0.25] },
    outputs: {
      surface: { albedo: 'fx_albedo_flipbook.png', normal: 'fx_normal_flipbook.png', orm: 'fx_orm_flipbook.png' },
      decal: {
        size: [1.4, 0.9], offset: [0.3, -0.2], albedoOpacity: 0.7, roughness: 0.4,
        flipbook: { columns: 4, rows: 2, frames: 8, fps: 12 },
        atlas: { color: 'fx_decal_flipbook.png', normal: 'fx_decal_normal_flipbook.png', orm: 'fx_decal_orm_flipbook.png' },
      },
    },
  },
}

describe('a bake as a sprite effect', () => {
  it('lights smoke with its six-way maps, in its own colour, casting a shadow, at the size it was simulated', () => {
    const e = spriteEffectFromBake('abc', smokeBake)
    expect(e.textureId).toBe(creatorIds.texture('abc', 'flipbook'))
    expect(e.lighting).toBe('sixWay')
    expect(e.sixWayPositiveTextureId).toBe(creatorIds.texture('abc', 'fx_6way_pos.png'))
    expect(e.color).toEqual([0.4, 0.4, 0.42])
    expect(e.castShadow).toBe(true)
    expect(e.loop).toBe(true)
    expect(e.size).toBeCloseTo(2.2)
    expect(e.aspect).toBeCloseTo(0.5)
    expect(e.pivot).toEqual([0.5, 0.05])
    // A camera-facing card, standing on its foot (one view).
    expect(e.facing).toBe('camera')
  })

  it('makes a glowing fire unlit, brighter than white, and shadowless', () => {
    const e = spriteEffectFromBake('abc', { ...smokeBake, output: { ...smokeBake.output, glows: true, outputs: {} } })
    expect(e.lighting).toBe('unlit')
    expect(e.emissive).toBe(2)
    expect(e.castShadow).toBe(false)
  })

  it('shades a liquid with its surface maps, plays it once, and lays its floor decal as its stain', () => {
    const e = spriteEffectFromBake('b', bloodBake)
    expect(e.lighting).toBe('surface')
    expect(e.albedoTextureId).toBe(creatorIds.texture('b', 'fx_albedo_flipbook.png'))
    expect(e.loop).toBe(false)
    expect(e.stain).toMatchObject({
      colorTextureId: creatorIds.texture('b', 'fx_decal_flipbook.png'), columns: 4, rows: 2, frames: 8, fps: 12,
      size: [1.4, 0.9], offset: [0.3, -0.2], albedoOpacity: 0.7, lifetime: DEFAULT_STAIN_LIFETIME, enabled: true,
    })
  })

  it('takes a bake from every angle as its views, on a card facing the camera, as an impostor\'s', () => {
    const e = spriteEffectFromBake('o', { ...smokeBake, output: { ...smokeBake.output, views: { octahedral: 4, framesPerView: 4 } } })
    expect(e.views).toEqual({ octahedral: 4 })
    // The point its views are lined up on comes with them.
    const anchored = spriteEffectFromBake('o', { ...smokeBake, output: { ...smokeBake.output, views: { octahedral: 4, framesPerView: 4, anchor: [0.02, -0.31, 0] } } })
    expect(anchored.views).toEqual({ octahedral: 4, anchor: [0.02, -0.31, 0] })
    expect(e.frames).toBe(4) // 64 cells over 16 views
    expect(e.facing).toBe('camera')
  })

  it('plays an older bake of rings round the effect as its first view', () => {
    const e = spriteEffectFromBake('v', { ...smokeBake, output: { ...smokeBake.output,
      views: { ring: 8, ring45: false, top: true, yaw: 0, framesPerView: 7 } as never } })
    expect(e.views).toBeNull()
    expect(e.frames).toBe(7)
  })

  it('frames a bake made before the sidecar said its size round its region', () => {
    const { frame: _gone, ...old } = smokeBake.output
    const e = spriteEffectFromBake('o', { ...smokeBake, output: old })
    expect(e.size).toBeGreaterThan(2)
    expect(e.aspect).toBeCloseTo(0.5)
    expect(e.pivot[1]).toBeLessThan(0.1)
  })
})

describe('a later bake', () => {
  it('keeps what the user changed, takes the bake\'s new defaults for the rest, and always its atlas', () => {
    const first = mergeCreatorEffect(spriteEffectFromBake('m', smokeBake), undefined, 'cr_m', 'Smoke')
    expect(first.creatorDefaults).toEqual(lookOf(first.effect))
    // The user makes it bigger and slower.
    const edited = { ...first, effect: { ...first.effect, size: 4, fps: 12 } }
    // The next bake: more frames, a new colour, a new rate.
    const next = spriteEffectFromBake('m', {
      ...smokeBake, params: { ...smokeBake.params, smokeColor: [0.2, 0.2, 0.2, 1] },
      output: { ...smokeBake.output, frames: 48, fps: 24, particleFlipbook: { ...smokeBake.output.particleFlipbook, frames: 48, fps: 24 } },
    })
    const merged = mergeCreatorEffect(next, edited, 'cr_m', 'Smoke')
    expect(merged.effect.size).toBe(4)
    expect(merged.effect.fps).toBe(12)
    expect(merged.effect.color).toEqual([0.2, 0.2, 0.2])
    expect(merged.effect.frames).toBe(48)
    expect(merged.creatorDefaults).toEqual(lookOf(next))
  })
})
