// The materials a lighting bake's rays meet (engine graphics/bake/lightmapGather.ts): one entry per material, its
// diffuse albedo x (1 - metallic) and its emission, both linear and averaged over its maps. The gather's hits are
// coloured by their material's mean rather than by the texel they strike -- indirect light averages over many hits,
// and a mean is what the GI probes' own coarse capture amounts to.

import {
  TextureManager, PALETTE_STRIDE, browserImageCodec,
  type Material, type ModelNode,
} from 'cleo'

/** What a surface without a readable colour (a landscape, an unknown shading) reflects. */
const FALLBACK_ALBEDO = 0.35
/** Texels a map is scaled down to before it is averaged. */
const MEAN_SIZE = 32

type Rgb = [number, number, number]

/** The materials of a bake, indexed as the BVH's per-triangle `materials` say. */
export class BakePalette {
  private readonly _index = new Map<Material, number>()
  private readonly _materials: Material[] = []
  private readonly _means = new Map<string, Promise<Rgb | null>>()

  /** `material`'s entry (added on first sight). */
  public indexOf(material: Material): number {
    let i = this._index.get(material)
    if (i === undefined) {
      i = this._materials.length
      this._materials.push(material)
      this._index.set(material, i)
    }
    return i
  }

  /** The material entry of each submesh of `node`'s model. */
  public entriesOf(node: ModelNode): number[] {
    return node.model.materials.map(m => this.indexOf(m))
  }

  /** The palette, {@link PALETTE_STRIDE} floats an entry: albedo x (1 - metallic) rgb, emissive rgb. */
  public async build(): Promise<Float32Array> {
    const out = new Float32Array(this._materials.length * PALETTE_STRIDE)
    for (let i = 0; i < this._materials.length; i++) {
      const [albedo, emissive] = await this._colours(this._materials[i])
      out.set([...albedo, ...emissive], i * PALETTE_STRIDE)
    }
    return out
  }

  private async _colours(material: Material): Promise<[Rgb, Rgb]> {
    const p = material.properties
    const grey: Rgb = [FALLBACK_ALBEDO, FALLBACK_ALBEDO, FALLBACK_ALBEDO]
    if (material.type !== 'pbr') {
      const colour = asRgb(p.get('baseColor') ?? p.get('color') ?? p.get('diffuse'))
      return [colour ?? grey, [0, 0, 0]]
    }
    const base = asRgb(p.get('baseColor')) ?? [1, 1, 1]
    let albedo: Rgb = [...base]
    const baseMap = material.textures.get('baseColorTexture')
    if (p.get('hasBaseColorTexture') && baseMap) {
      const mean = await this._mean(baseMap)
      if (mean) albedo = [albedo[0] * mean[0], albedo[1] * mean[1], albedo[2] * mean[2]]
    }
    const metallic = Math.min(1, Math.max(0, Number(p.get('metallic') ?? 0)))
    albedo = albedo.map(v => Math.min(1, Math.max(0, v)) * (1 - metallic)) as Rgb
    const factor = asRgb(p.get('emissiveFactor')) ?? [0, 0, 0]
    const intensity = Number(p.get('emissiveIntensity') ?? 1)
    let emissive: Rgb = factor.map(v => v * intensity) as Rgb
    const emissiveMap = material.textures.get('emissiveMap')
    if (p.get('hasEmissiveMap') && emissiveMap) {
      const mean = await this._mean(emissiveMap)
      if (mean) emissive = [emissive[0] * mean[0], emissive[1] * mean[1], emissive[2] * mean[2]]
    }
    return [albedo, emissive]
  }

  /** A texture's mean LINEAR colour (its sRGB texels decoded), or null when it cannot be read. */
  private _mean(id: string): Promise<Rgb | null> {
    let mean = this._means.get(id)
    if (!mean) { mean = textureMean(id); this._means.set(id, mean) }
    return mean
  }
}

function asRgb(v: unknown): Rgb | null {
  if (!Array.isArray(v) && !ArrayBuffer.isView(v)) return null
  const a = v as ArrayLike<number>
  return a.length >= 3 ? [Number(a[0]) || 0, Number(a[1]) || 0, Number(a[2]) || 0] : null
}

/** The mean linear colour of RGBA bytes (sRGB, alpha ignored). */
export function meanLinear(data: ArrayLike<number>): Rgb | null {
  const texels = Math.floor(data.length / 4)
  if (!texels) return null
  let r = 0, g = 0, b = 0
  for (let i = 0; i < texels; i++) {
    r += Math.pow(data[i * 4] / 255, 2.2)
    g += Math.pow(data[i * 4 + 1] / 255, 2.2)
    b += Math.pow(data[i * 4 + 2] / 255, 2.2)
  }
  return [r / texels, g / texels, b / texels]
}

async function textureMean(id: string): Promise<Rgb | null> {
  const texture = TextureManager.Instance.getTexture(id)
  if (!texture) return null
  const g = globalThis as any
  try {
    const image = texture.data
    if (image && typeof g.OffscreenCanvas === 'function' && !Array.isArray(image) && 'width' in (image as any)) {
      const canvas = new g.OffscreenCanvas(MEAN_SIZE, MEAN_SIZE)
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (ctx) {
        ctx.drawImage(image as any, 0, 0, MEAN_SIZE, MEAN_SIZE)
        return meanLinear(ctx.getImageData(0, 0, MEAN_SIZE, MEAN_SIZE).data)
      }
    }
    const source = texture.source
    const codec = browserImageCodec()
    if (source && codec) {
      const decoded = await codec.decode(source.bytes, source.mime, MEAN_SIZE)
      if (decoded) return meanLinear(decoded.data)
    }
  } catch {
    // An image the canvas refuses: the material's factor alone.
  }
  return null
}
