import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import JSZip from 'jszip'
import type { AcgAsset } from '../src/addons/ambientCg/api'
import { createAmbientCgSource, slotOf } from '../src/addons/ambientCg/source'
import { SourceUnavailableError } from '../src/features/addons/addonFetch'

// ambientCG as an asset source, against a fake of its API v3 serving answers captured from the real one: paging on
// ambientCG's side, the query's type, words, category and order, the details, and downloads unpacked into what the
// importers take (a material's maps by slot, an HDRI's .exr, a model's .obj with its .mtl made readable and only
// the images it names). Every request goes through the addon's fetch, never the page's.

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'ambientcg', name), 'utf8'))
const materials = fixture('materials.json')
const bricks = fixture('bricks076c.json').assets[0] as AcgAsset
const hdri = fixture('hdris.json').assets.find((a: AcgAsset) => a.id === 'NightEnvironmentHDRI011') as AcgAsset
const apple = fixture('models.json').assets.find((a: AcgAsset) => a.id === '3DApple002') as AcgAsset

async function zipOf(files: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  const zip = new JSZip()
  for (const [name, data] of Object.entries(files)) zip.file(name, data)
  return zip.generateAsync({ type: 'uint8array' })
}

/** The ZIPs as ambientCG names their entries (contents stand-ins). */
async function zips() {
  return {
    'Bricks076C_1K-JPG.zip': await zipOf({
      'Bricks076C_1K-JPG_Color.jpg': 'c', 'Bricks076C_1K-JPG_NormalGL.jpg': 'ngl', 'Bricks076C_1K-JPG_NormalDX.jpg': 'ndx',
      'Bricks076C_1K-JPG_Roughness.jpg': 'r', 'Bricks076C_1K-JPG_AmbientOcclusion.jpg': 'ao', 'Bricks076C_1K-JPG_Displacement.jpg': 'd',
      'Bricks076C_1K-JPG_Emission.jpg': 'e', 'Bricks076C_1K-JPG_Opacity.jpg': 'o', 'Bricks076C_1K-JPG_Metalness.jpg': 'm',
      'Bricks076C.png': 'preview', 'Bricks076C_1K-JPG.usdc': 'usd', 'Bricks076C_1K-JPG.mtlx': 'x', 'Bricks076C_1K-JPG.tres': 't',
    }),
    'NightEnvironmentHDRI011_2K.zip': await zipOf({
      'NightEnvironmentHDRI011_2K_HDR.exr': new Uint8Array([0x76, 0x2f, 0x31, 0x01]), 'NightEnvironmentHDRI011_2K_TONEMAPPED.jpg': 'tm',
      'NightEnvironmentHDRI011.png': 'preview', 'NightEnvironmentHDRI011_2K.blend': 'b',
    }),
    '3DApple002_SQ-1K-JPG.zip': await zipOf({
      '3DApple002_SQ-1K-JPG.obj': 'mtllib 3DApple002_SQ-1K-JPG.mtl\nv 0 0 0\n',
      '3DApple002_SQ-1K-JPG.mtl': 'newmtl m\nNs 50\nmap_Kd 3DApple002_SQ-1K-JPG_Color.jpg\nmap_bump -bm 1 3DApple002_SQ-1K-JPG_NormalGL.jpg\nmap_Ns 3DApple002_SQ-1K-JPG_Roughness.jpg\n',
      '3DApple002_SQ-1K-JPG_Color.jpg': 'c', '3DApple002_SQ-1K-JPG_NormalGL.jpg': 'n', '3DApple002_SQ-1K-JPG_NormalDX.jpg': 'ndx',
      '3DApple002_SQ-1K-JPG_Roughness.jpg': 'r', '3DApple002_SQ-1K-JPG_AmbientOcclusion.jpg': 'ao', '3DApple002.png': 'preview',
    }),
  } as Record<string, Uint8Array>
}

/** An asset whose downloads point at the fake's ZIPs, with their real sizes. */
const withZip = (asset: AcgAsset, attributes: string, bytes: Uint8Array): AcgAsset => ({
  ...asset,
  downloads: asset.downloads!.map(d => d.attributes === attributes ? { ...d, size: bytes.byteLength } : d),
})

async function setup(context: { settings?: unknown } = {}) {
  const files = await zips()
  const assets: Record<string, AcgAsset> = {
    bricks076c: withZip(bricks, '1K-JPG', files['Bricks076C_1K-JPG.zip']),
    // Only 2K and 16K: Studio offers no HDRI past 8K.
    nightenvironmenthdri011: withZip({ ...hdri, downloads: hdri.downloads!.filter(d => d.attributes === '2K' || d.attributes === '16K') },
      '2K', files['NightEnvironmentHDRI011_2K.zip']),
    '3dapple002': withZip(apple, 'SQ-1K-JPG', files['3DApple002_SQ-1K-JPG.zip']),
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fetch = vi.fn(async (input: string, _init?: { signal?: AbortSignal; headers?: HeadersInit }) => {
    const url = new URL(input)
    if (url.hostname !== 'ambientcg.com') throw new Error(`asked another host: ${input}`)
    if (url.pathname === '/get') {
      const bytes = files[url.searchParams.get('file') ?? '']
      return bytes ? new Response(bytes as BlobPart, { status: 200, headers: { 'content-length': String(bytes.byteLength) } }) : json({}, 404)
    }
    if (url.pathname === '/api/v3/categories') return json(fixture('categories.json'))
    if (url.pathname === '/api/v3/assets') {
      const id = url.searchParams.get('id')
      if (id) return json({ totalResults: assets[id.toLowerCase()] ? 1 : 0, assets: assets[id.toLowerCase()] ? [assets[id.toLowerCase()]] : [] })
      const offset = Number(url.searchParams.get('offset') ?? 0)
      const limit = Number(url.searchParams.get('limit'))
      return json({ totalResults: materials.totalResults, assets: materials.assets.slice(offset, offset + limit) })
    }
    return json({}, 404)
  })
  const saved: unknown[] = []
  const source = createAmbientCgSource({ settings: context.settings, saveSettings: s => { saved.push(s) }, fetch })
  return { source, fetch, saved }
}

const params = (call: unknown[]) => new URL(call[0] as string).searchParams
const text = (f: File) => f.text()

describe('browsing', () => {
  it("pages on ambientCG's side, through the addon's fetch", async () => {
    const { source, fetch } = await setup()
    const page = await source.search({ kind: 'material', offset: 0, limit: 60 })
    expect(page.total).toBe(materials.totalResults)
    expect(page.items.map(i => i.id)).toEqual(materials.assets.map((a: AcgAsset) => a.id))
    const p = params(fetch.mock.calls[0])
    expect(Object.fromEntries(p)).toMatchObject({ type: 'material', sort: 'popular', limit: '60', offset: '0' })
    expect(p.has('q')).toBe(false)
    expect(p.get('include')).not.toContain('downloads')
  })

  it("sends the words, the category and the order as ambientCG's", async () => {
    const { source, fetch } = await setup()
    await source.search({ kind: 'model', text: ' red apple ', category: '3DApple', sort: 'newest', offset: 120, limit: 60 })
    expect(Object.fromEntries(params(fetch.mock.calls[0]))).toMatchObject({
      type: '3d-model', q: 'red apple', category: '3DApple', sort: 'latest', offset: '120', limit: '60',
    })
  })

  it('lists the categories of the kind, asking ambientCG once', async () => {
    const { source, fetch } = await setup()
    expect((await source.categories('hdri')).map(c => c.id)).toContain('DaySkyHDRI')
    expect((await source.categories('material'))[0].id).toBe('Tiles')
    expect(fetch.mock.calls.filter(c => (c[0] as string).includes('/categories'))).toHaveLength(1)
  })

  it("describes an asset, starting on the project's variant", async () => {
    const { source } = await setup({ settings: { variant: { material: '4K-PNG' } } })
    const d = await source.details('material', 'Bricks076C')
    expect(d).toMatchObject({
      id: 'Bricks076C', name: 'Bricks 076 C', pageUrl: 'https://ambientcg.com/a/Bricks076C', defaultVariant: '4K-PNG',
      license: { id: 'CC0-1.0', attributionRequired: false, commercialUse: true }, authors: [{ name: 'ambientCG' }],
    })
    expect(d.previewUrl).toContain('/1024-PNG/')
    expect(d.variants.map(v => v.id)).toContain('8K-PNG')
    expect(d.facts).toContainEqual({ label: 'Covers', value: '2 × 2 m' })
  })

  it('says what ambientCG says when it refuses', async () => {
    const busy = vi.fn(async () => new Response('', { status: 429 }))
    const source = createAmbientCgSource({ settings: undefined, saveSettings: () => {}, fetch: busy })
    await expect(source.search({ kind: 'material' })).rejects.toThrow(/slow down/)
    // In a web page the addon's fetch cannot reach ambientCG: that error is the one shown.
    const web = vi.fn(async () => { throw new SourceUnavailableError() })
    const offline = createAmbientCgSource({ settings: undefined, saveSettings: () => {}, fetch: web })
    await expect(offline.search({ kind: 'material' })).rejects.toBeInstanceOf(SourceUnavailableError)
  })

  it('remembers the variant picked, per kind', async () => {
    const { source, saved } = await setup()
    expect(source.preferredVariant?.('model')).toBe('SQ-1K-JPG')
    source.rememberVariant?.('model', 'SQ-1K-JPG')
    expect(saved).toHaveLength(0)
    source.rememberVariant?.('hdri', '4K')
    expect(saved).toEqual([{ variant: { material: '2K-JPG', hdri: '4K', model: 'SQ-1K-JPG' } }])
  })
})

describe('downloading', () => {
  const signal = new AbortController().signal

  it("unpacks a material's maps into their slots, with its real size", async () => {
    const { source } = await setup()
    const progress = vi.fn()
    const out = await source.download({ kind: 'material', itemId: 'Bricks076C', variant: '1K-JPG' }, progress, signal)
    if (out.kind !== 'material') throw new Error('not a material')
    expect(out.variant).toBe('1K-JPG')
    expect(out.sizeMetres).toEqual([2, 2])
    expect(Object.keys(out.maps).sort()).toEqual(['baseColor', 'displacement', 'emissive', 'metallic', 'normal', 'occlusion', 'opacity', 'roughness'])
    // The OpenGL normal map, never its DirectX twin.
    expect(await text(out.maps.normal!)).toBe('ngl')
    expect(out.maps.baseColor!.name).toBe('Bricks076C_1K-JPG_Color.jpg')
    expect((out.maps.baseColor as File & { relativePath?: string }).relativePath).toBe('Bricks076C/Bricks076C_1K-JPG_Color.jpg')
    expect(progress).toHaveBeenCalled()
    const [loaded, total] = progress.mock.calls[progress.mock.calls.length - 1]
    expect(loaded).toBe(total)
  })

  it('downloads the nearest variant when the one asked for is not offered', async () => {
    const { source } = await setup()
    // The sample sky has 2K and 16K, and Studio stops at 8K: a 16K download is a 2K one.
    const out = await source.download({ kind: 'hdri', itemId: 'NightEnvironmentHDRI011', variant: '16K' }, () => {}, signal)
    expect(out.variant).toBe('2K')
  })

  it("hands over an HDRI's .exr panorama", async () => {
    const { source } = await setup()
    const out = await source.download({ kind: 'hdri', itemId: 'NightEnvironmentHDRI011', variant: '2K' }, () => {}, signal)
    if (out.kind !== 'hdri') throw new Error('not an HDRI')
    expect(out.file.name).toBe('NightEnvironmentHDRI011_2K_HDR.exr')
    expect([...new Uint8Array(await out.file.arrayBuffer())]).toEqual([0x76, 0x2f, 0x31, 0x01])
  })

  it('hands over a model as its .obj, a readable .mtl and the images it names, at its real size', async () => {
    const { source } = await setup()
    const out = await source.download({ kind: 'model', itemId: '3DApple002', variant: 'SQ-1K-JPG' }, () => {}, signal)
    if (out.kind !== 'model') throw new Error('not a model')
    expect(out.normalizeSize).toBe(false)
    expect(out.files.map(f => f.name).sort()).toEqual([
      '3DApple002_SQ-1K-JPG.mtl', '3DApple002_SQ-1K-JPG.obj', '3DApple002_SQ-1K-JPG_Color.jpg',
      '3DApple002_SQ-1K-JPG_NormalGL.jpg', '3DApple002_SQ-1K-JPG_Roughness.jpg',
    ])
    const mtl = out.files.find(f => f.name.endsWith('.mtl'))!
    expect(await text(mtl)).toContain('map_Pr 3DApple002_SQ-1K-JPG_Roughness.jpg')
    expect((mtl as File & { relativePath?: string }).relativePath).toBe('3DApple002/3DApple002_SQ-1K-JPG.mtl')
  })

  it('refuses a download that came back cut short', async () => {
    const cut = { ...bricks, downloads: bricks.downloads!.map(d => ({ ...d, size: d.size + 1 })) }
    const fetch = vi.fn(async (input: string) => {
      if (input.includes('/api/v3/assets')) return new Response(JSON.stringify({ totalResults: 1, assets: [cut] }))
      return new Response(new Uint8Array(10) as BlobPart, { status: 200 })
    })
    const short = createAmbientCgSource({ settings: undefined, saveSettings: () => {}, fetch })
    await expect(short.download({ kind: 'material', itemId: 'Bricks076C', variant: '1K-JPG' }, () => {}, signal)).rejects.toThrow(/incomplete/)
  })
})

describe('map files', () => {
  it('fills a slot by the suffix ambientCG names it with', () => {
    expect(slotOf('X_2K-PNG_Color.png')).toBe('baseColor')
    expect(slotOf('X_2K-JPG_NormalGL.jpg')).toBe('normal')
    expect(slotOf('X_2K-JPG_NormalDX.jpg')).toBeUndefined()
    expect(slotOf('X_2K-JPG_AmbientOcclusion.jpg')).toBe('occlusion')
    expect(slotOf('X_2K-JPG_Emission.jpg')).toBe('emissive')
    expect(slotOf('X_2K-JPG_Opacity.jpg')).toBe('opacity')
    expect(slotOf('X.png')).toBeUndefined()
  })
})
