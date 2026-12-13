import { describe, it, expect } from 'vitest'
import { Material, CustomMaterial, setMaterialExtra, isExtraOn, applyExtraPreset, extraValues } from 'cleo'
import {
  buildInstanceAsset, deterministicInstanceId, diffMaterial, effectiveOverrides, flattenInstance, instanceName,
  instancesOf, isLockedKey, isMaterialInstance, isStructuralKey, materialize, rematerialize, revertKeys, saveInstance,
} from '../src/utils/materialInstances'
import type { MaterialAsset } from '../src/utils/materials'

/**
 * Material instances (utils/materialInstances.ts): an instance keeps its parent's serialized material with its
 * own overrides laid over it. The round trip that matters most is the one the editor makes every time: a material
 * parsed from the record and serialized again must read as NO edit, or every save of an untouched instance would
 * record spurious overrides and stop following its parent.
 */

const asset = (id: string, material: any, extra: Partial<MaterialAsset> = {}): MaterialAsset =>
  ({ id, name: id, material, textureIds: [], thumbnail: '', ...extra })

const SAMPLES: Record<string, () => Material> = {
  pbr: () => Material.PBR({ baseColor: [0.8, 0.2, 0.1], metallic: 0.3, roughness: 0.55, textures: { baseColorTexture: 'texA', normalMap: 'texN' } } as any),
  foliage: () => Material.Foliage({ baseColor: [0.2, 0.6, 0.2], roughness: 0.7 } as any),
  cel: () => Material.Cel({ diffuse: [0.9, 0.4, 0.3], bands: 3 } as any),
  blinn: () => Material.BlinnPhong({ diffuse: [0.3, 0.3, 0.9], shininess: 24 } as any),
  basic: () => Material.Basic({ color: [1, 0.5, 0.25], opacity: 0.75 } as any),
}

describe('a material read back is not an edit', () => {
  for (const [kind, make] of Object.entries(SAMPLES)) {
    it(kind, () => {
      const json = make().serialize()
      const again = Material.parse(JSON.parse(JSON.stringify(json))).serialize()
      expect(diffMaterial(json, again)).toEqual({})
    })
  }
})

describe('diff and materialize', () => {
  it('records the changed leaves only, and lays them back over the parent', () => {
    const parent = SAMPLES.pbr().serialize()
    const edited = Material.parse(parent)
    edited.properties.set('roughness', 0.2)
    edited.config.side = 'double'
    const overrides = diffMaterial(parent, edited.serialize())
    expect(overrides).toEqual({ roughness: 0.2, 'config.side': 'double' })

    const out = materialize(parent, overrides)
    expect(out.roughness).toBe(0.2)
    expect(out.config.side).toBe('double')
    expect(out.metallic).toBeCloseTo(0.3)
    expect(diffMaterial(edited.serialize(), out)).toEqual({})
  })

  it('records a cleared texture slot as null and clears it again', () => {
    const parent = SAMPLES.pbr().serialize()
    const edited = Material.parse(parent)
    edited.textures.delete('normalMap')
    const overrides = diffMaterial(parent, edited.serialize())
    expect(overrides).toEqual({ 'textures.normalMap': null })
    expect(materialize(parent, overrides).textures.normalMap).toBeUndefined()
    expect(materialize(parent, overrides).textures.baseColorTexture).toBe('texA')
  })

  it('never records or applies a structural key', () => {
    const parent = SAMPLES.pbr().serialize()
    const retyped = { ...SAMPLES.cel().serialize(), config: { ...parent.config, transparent: true } }
    const overrides = diffMaterial(parent, retyped)
    expect(Object.keys(overrides).some(isStructuralKey)).toBe(false)
    expect(materialize(parent, { type: 'cel', 'config.transparent': true }).type).toBe('pbr')
    expect(materialize(parent, { 'config.transparent': true }).config.transparent).toBe(false)
  })

  it('keeps a stale key in the record and ignores it when the parent changes type', () => {
    const pbr = asset('p', SAMPLES.pbr().serialize())
    const inst = buildInstanceAsset(pbr, { id: 'i', name: 'i', overrides: { roughness: 0.1 } })
    const cel = asset('p', SAMPLES.cel().serialize())
    const again = rematerialize(inst, cel)
    expect(again.material.type).toBe('cel')
    expect(again.instance.overrides).toEqual({ roughness: 0.1 })
    // Parsing it as cel simply does not read the PBR key.
    expect(() => Material.parse(again.material)).not.toThrow()
  })

  it('overrides a custom material uniform value but never its source or declarations', () => {
    const custom = CustomMaterial.Create()
    custom.uniforms = [{ name: 'tint', type: 'vec3', value: [1, 0, 0] } as any]
    custom.properties.set('tint', [1, 0, 0])
    custom.fragmentSource = 'vec4 fragment() { return vec4(u_tint, 1.0); }'
    const parent = custom.serialize()
    const edited = CustomMaterial.parse(parent)
    edited.properties.set('tint', [0, 1, 0])
    edited.fragmentSource = 'vec4 fragment() { return vec4(1.0); }'
    const overrides = diffMaterial(parent, edited.serialize())
    expect(overrides['properties.tint']).toEqual([0, 1, 0])
    expect(Object.keys(overrides)).not.toContain('fragmentSource')
    const out = materialize(parent, overrides)
    expect(out.fragmentSource).toBe(parent.fragmentSource)
    expect(CustomMaterial.parse(out).properties.get('tint')).toEqual([0, 1, 0])
  })
})

describe('locks', () => {
  it('lock a key and everything under it', () => {
    expect(isLockedKey('textures.normalMap', ['textures'])).toBe(true)
    expect(isLockedKey('roughness', ['textures'])).toBe(false)
    expect(isLockedKey('roughness', ['roughness'])).toBe(true)
    expect(isLockedKey('roughnessMap', ['roughness'])).toBe(false)
  })

  it('a locked override is kept in the record but takes the parent value until unlocked', () => {
    const parent = asset('p', SAMPLES.pbr().serialize())
    const inst = buildInstanceAsset(parent, { id: 'i', name: 'i', overrides: { roughness: 0.1, metallic: 0.9 } })
    const locked = { ...parent, lockedKeys: ['roughness'] }
    const again = rematerialize(inst, locked)
    expect(again.material.roughness).toBeCloseTo(0.55)
    expect(again.material.metallic).toBe(0.9)
    expect(again.instance.overrides.roughness).toBe(0.1)
    expect(effectiveOverrides(again.instance.overrides, locked.lockedKeys)).toEqual({ metallic: 0.9 })
    expect(rematerialize(again, parent).material.roughness).toBe(0.1)
  })
})

describe('saving an instance (3-way)', () => {
  it('keeps what the parent changed meanwhile and what the instance changed', () => {
    const start = asset('p', SAMPLES.pbr().serialize())
    const inst = buildInstanceAsset(start, { id: 'i', name: 'i' })
    const edited = Material.parse(inst.material)
    edited.properties.set('roughness', 0.15)
    const now = asset('p', { ...start.material, metallic: 0.8 })
    const saved = saveInstance(inst, edited.serialize(), start.material, now)
    expect(saved.instance.overrides).toEqual({ roughness: 0.15 })
    expect(saved.material.metallic).toBe(0.8)
    expect(saved.material.roughness).toBe(0.15)
  })

  it('drops an edit to a key the parent locked meanwhile, and keeps an earlier locked value dormant', () => {
    const start = asset('p', SAMPLES.pbr().serialize())
    const inst = buildInstanceAsset(start, { id: 'i', name: 'i', overrides: { metallic: 0.5 } })
    const edited = Material.parse(inst.material)
    edited.properties.set('roughness', 0.15)
    const now = asset('p', start.material, { lockedKeys: ['roughness', 'metallic'] })
    const saved = saveInstance(inst, edited.serialize(), start.material, now)
    expect(saved.instance.overrides).toEqual({ metallic: 0.5 })
    expect(saved.material.roughness).toBeCloseTo(0.55)
  })

  it('reverting a key puts the parent value back', () => {
    const parent = SAMPLES.pbr().serialize()
    const edited = materialize(parent, { roughness: 0.1, 'textures.normalMap': null })
    const back = revertKeys(edited, parent, ['roughness', 'textures.normalMap'])
    expect(diffMaterial(parent, back)).toEqual({})
  })
})

describe('records', () => {
  it('builds, lists and flattens', () => {
    const parent = asset('p', SAMPLES.pbr().serialize(), { provenance: { sourceName: 'Poly Haven' } as any })
    const inst = buildInstanceAsset(parent, { id: 'i', name: 'Bricks · Crate', overrides: { roughness: 0.1 } })
    expect(isMaterialInstance(inst)).toBe(true)
    expect((inst as any).provenance).toBeUndefined()
    expect(inst.textureIds).toEqual(expect.arrayContaining(['texA', 'texN']))
    expect(instancesOf([parent, inst], 'p')).toEqual([inst])
    const flat = flattenInstance(inst)
    expect(isMaterialInstance(flat)).toBe(false)
    expect(flat.material).toEqual(inst.material)
    expect(rematerialize(inst, parent)).toBe(inst)
  })

  it('names and ids', () => {
    expect(instanceName('Bricks', 'Crate', ['bricks · crate'])).toBe('Bricks · Crate 2')
    expect(instanceName('Bricks', undefined)).toBe('Bricks Instance')
    const id = deterministicInstanceId('model', 'm1', 'p1')
    expect(id).toMatch(/^[0-9a-f]{32}$/)
    expect(deterministicInstanceId('model', 'm1', 'p1')).toBe(id)
    expect(deterministicInstanceId('model', 'm1', 'p2')).not.toBe(id)
  })
})

describe('material extras through an instance', () => {
  // Extras (graphics/materialExtras.ts) serialize as `extras.<id>` with `on: true` and every setting, so an
  // instance switches one on or off with ordinary dotted overrides.
  const withSubsurface = () => {
    const m = SAMPLES.pbr()
    setMaterialExtra(m, 'subsurface', true)
    applyExtraPreset(m, 'subsurface', 'wax')
    return m
  }

  it('reads back as no edit', () => {
    const json = withSubsurface().serialize()
    const again = Material.parse(JSON.parse(JSON.stringify(json))).serialize()
    expect(diffMaterial(json, again)).toEqual({})
  })

  it('lets an instance switch on an extra its parent does not have', () => {
    const parent = SAMPLES.pbr().serialize()
    const edited = Material.parse(parent)
    setMaterialExtra(edited, 'clearcoat', true)
    const overrides = diffMaterial(parent, edited.serialize())
    expect(overrides['extras.clearcoat.on']).toBe(true)
    const back = Material.parse(materialize(parent, overrides))
    expect(isExtraOn(back, 'clearcoat')).toBe(true)
    expect(extraValues(back, 'clearcoat')).toEqual(extraValues(edited, 'clearcoat'))
  })

  it('lets an instance switch its parent\'s extra off', () => {
    const parent = withSubsurface().serialize()
    const edited = Material.parse(parent)
    setMaterialExtra(edited, 'subsurface', false)
    const overrides = diffMaterial(parent, edited.serialize())
    const back = Material.parse(materialize(parent, overrides))
    expect(isExtraOn(back, 'subsurface')).toBe(false)
    // ...and a parent edit to the extra's settings still reaches an instance that left them alone.
    const sibling = Material.parse(parent)
    applyExtraPreset(sibling, 'subsurface', 'jade')
    const parent2 = sibling.serialize()
    const follower = Material.parse(materialize(parent2, {}))
    expect(extraValues(follower, 'subsurface').sssColor).toEqual([0.45, 0.9, 0.55])
  })

  it('keeps Foliage the parent\'s, like the shading model', () => {
    expect(isStructuralKey('extras.foliage.on')).toBe(true)
    expect(isStructuralKey('type')).toBe(true)
    expect(isStructuralKey('extras.subsurface.on')).toBe(false)
    expect(isStructuralKey('extras.dissolve.dissolveAmount')).toBe(false)
  })
})
