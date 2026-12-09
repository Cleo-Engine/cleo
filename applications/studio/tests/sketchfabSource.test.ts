import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import JSZip from 'jszip'
import { SketchfabApi, type SfModel } from '../src/features/sketchfab/api'
import { createSketchfabSource, pickLink, searchParams } from '../src/features/sketchfab/source'
import { SignInRequiredError, isSignInRequired } from '../src/features/assetSources/types'
import type { ImageCodec } from '../src/features/assetSources/textureCap'

// Sketchfab as an asset source, against a fake of its API: paging by cursor, the query's filters, the details
// (with what a search said of the model's download), the account, and a download that needs the token for the API
// and none for the signed link, unpacked into the importer's files with its textures capped.

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'sketchfab', name), 'utf8'))
const model = fixture('model.json') as SfModel
const sample = fixture('search.json').results as SfModel[]
const UID = 'f49ef941f78b47d4b401a4191d0d7fdc'

/** A model of the fake catalogue: the sample's chair under another uid. */
const fake = (i: number): SfModel => ({ ...sample[1], uid: i.toString(16).padStart(32, '0'), name: `Model ${i}` })

/** One PNG header of 4096 px (all capModelTextures reads), in a glTF download. */
const png4k = () => {
  const b = new Uint8Array(33)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(b.buffer).setUint32(16, 4096)
  new DataView(b.buffer).setUint32(20, 4096)
  return b
}

async function setup(total = 30) {
  const zip = new JSZip()
  zip.file('scene.gltf', '{}')
  zip.file('scene.bin', new Uint8Array(8))
  zip.file('textures/Chair_baseColor.png', png4k())
  const zipBytes = await zip.generateAsync({ type: 'uint8array' })

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const auth = (init?: RequestInit) => (init?.headers as Record<string, string> | undefined)?.Authorization
  const fetchFn = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    if (url.hostname === 'dl.example') {
      if (auth(init)) throw new Error('the signed link was sent the token')
      return new Response(zipBytes as BlobPart, { status: 200, headers: { 'content-length': String(zipBytes.byteLength) } })
    }
    const path = url.pathname
    if (path === '/v3/search') {
      const cursor = Number(url.searchParams.get('cursor') ?? 0)
      const count = Number(url.searchParams.get('count'))
      const results = Array.from({ length: Math.max(0, Math.min(count, total - cursor)) }, (_, k) => fake(cursor + k))
      return json({ results, next: cursor + count < total ? `https://api.sketchfab.com/v3/search?cursor=${cursor + count}` : null })
    }
    if (path === '/v3/licenses') return json(fixture('licenses.json'))
    if (path === '/v3/categories') return json(fixture('categories.json'))
    if (path === '/v3/me') return auth(init) === 'Token good' ? json({ username: 'maker', displayName: 'A Maker', profileUrl: 'https://sketchfab.com/maker' }) : json({ detail: 'Invalid token.' }, 401)
    const m = /^\/v3\/models\/([0-9a-f]{32})(\/download)?$/.exec(path)
    if (m && m[2]) {
      if (auth(init) !== 'Token good') return json({ detail: 'Invalid token.' }, 401)
      return json({ gltf: { url: 'https://dl.example/archive.zip?sig=1', size: zipBytes.byteLength, expires: 300 }, usdz: { url: 'https://dl.example/x.usdz', size: 1 } })
    }
    if (m) return json({ ...model, uid: m[1] })
    return json({ detail: 'Not found' }, 404)
  })
  const saved: unknown[] = []
  const context = { settings: undefined as unknown, saveSettings: (next: unknown) => { saved.push(next); context.settings = next } }
  const codec: ImageCodec = { resize: vi.fn(async (_i, w, h, type) => new Blob([`${w}x${h}`], { type })) }
  const source = createSketchfabSource(context, new SketchfabApi(fetchFn), { fetchFn, codec })
  return { source, fetchFn, saved, codec, context }
}

const searchCalls = (fetchFn: ReturnType<typeof vi.fn>) =>
  fetchFn.mock.calls.map(c => new URL(c[0] as string)).filter(u => u.pathname === '/v3/search')

describe('searching Sketchfab', () => {
  it('fetches a page of the browser as pages of 24 by cursor, and says when more follow', async () => {
    const { source, fetchFn } = await setup(100)
    const page = await source.search({ kind: 'model', offset: 0, limit: 48 })
    expect(page.items).toHaveLength(48)
    expect(page.total).toBeUndefined()
    expect(page.more).toBe(true)
    expect(searchCalls(fetchFn).map(u => u.searchParams.get('cursor') ?? '0')).toEqual(['0', '24'])
    expect(page.items[24].name).toBe('Model 24')
  })

  it('stops at the last page', async () => {
    const { source } = await setup(30)
    const page = await source.search({ kind: 'model', offset: 24, limit: 48 })
    expect(page.items.map(i => i.name)).toEqual(['Model 24', 'Model 25', 'Model 26', 'Model 27', 'Model 28', 'Model 29'])
    expect(page.more).toBe(false)
  })

  it("passes the query's words, category, sort and filters", async () => {
    const p = searchParams({ kind: 'model', text: 'chair', category: 'furniture-home', sort: 'newest', filters: { license: 'by', faces: '50000', animated: 'yes' } }, 0, 24)
    expect(p).toMatchObject({ q: 'chair', category: 'furniture-home', sortBy: '-publishedAt', license: 'by', maxFaceCount: 50000, animated: true })
    // Best match sends no sort; a face budget Studio does not offer is not sent.
    expect(searchParams({ kind: 'model', sort: 'relevance', filters: { faces: '7' } }, 0, 24)).toMatchObject({ sortBy: undefined, maxFaceCount: undefined, animated: undefined })
  })

  it('sends no token, and no custom header, to search', async () => {
    const { source, fetchFn } = await setup()
    await source.search({ kind: 'model', offset: 0, limit: 24 })
    await source.categories('model')
    for (const [, init] of fetchFn.mock.calls) expect((init as RequestInit | undefined)?.headers).toBeUndefined()
  })
})

describe("a model's details", () => {
  it('reads its license and author, and its download sizes from the search that listed it', async () => {
    const { source } = await setup()
    // Not seen in a search: every cap is offered, without sizes.
    const cold = await source.details('model', UID)
    expect(cold.variants.map(v => v.id)).toEqual(['original', '4k', '2k', '1k'])
    expect(cold.license).toMatchObject({ id: 'CC-BY-4.0', attributionRequired: true })
    expect(cold.authors).toEqual([{ name: 'Mehdi Shahsavan (ahmagh2e)', url: 'https://sketchfab.com/ahmagh2e' }])
    expect(cold.pageUrl).toBe(model.viewerUrl)
    expect(cold.defaultVariant).toBe('2k')
    // Seen in a search: the glTF's largest texture (2K) leaves the original and 1K.
    const seen = (await setup(1))
    await seen.source.search({ kind: 'model', offset: 0, limit: 24 })
    const warm = await seen.source.details('model', fake(0).uid)
    expect(warm.variants.map(v => v.id)).toEqual(['original', '1k'])
    expect(warm.variants[0].bytes).toBe(8758914)
    // The project's 2K is within the model's textures already: the original.
    expect(warm.defaultVariant).toBe('original')
  })

  it("keeps the size picked in the project's addon settings", async () => {
    const { source, saved } = await setup()
    expect(source.preferredVariant?.('model')).toBe('2k')
    source.rememberVariant?.('model', '1k')
    source.rememberVariant?.('model', '1k')
    expect(saved).toEqual([{ textures: '1k' }])
    expect(source.preferredVariant?.('model')).toBe('1k')
  })
})

describe('the account', () => {
  it('checks a token with Sketchfab', async () => {
    const { source } = await setup()
    expect(await source.account!.verify('good')).toEqual({ name: 'maker', displayName: 'A Maker', profileUrl: 'https://sketchfab.com/maker' })
    const refused = await source.account!.verify('bad').catch(e => e)
    expect(isSignInRequired(refused)).toBe(true)
    expect((refused as SignInRequiredError).reason).toBe('rejected')
  })
})

describe('downloading a model', () => {
  it('needs the token, asking for the download with it and fetching the signed link without', async () => {
    const { source, fetchFn } = await setup()
    const signal = new AbortController().signal
    const missing = await source.download({ kind: 'model', itemId: UID, variant: '2k' }, () => {}, signal).catch(e => e)
    expect(missing).toBeInstanceOf(SignInRequiredError)
    expect((missing as SignInRequiredError).reason).toBe('missing')
    const refused = await source.download({ kind: 'model', itemId: UID, variant: '2k' }, () => {}, signal, { token: 'bad' }).catch(e => e)
    expect((refused as SignInRequiredError).reason).toBe('rejected')

    const progress: number[] = []
    const download = await source.download({ kind: 'model', itemId: UID, variant: '2k' }, loaded => progress.push(loaded), signal, { token: 'good' })
    if (download.kind !== 'model') throw new Error('not a model')
    expect(download.name).toBe('Wooden Chair - 9MB')
    expect(download.variant).toBe('2k')
    expect(download.normalizeSize).toBe(true)
    expect(download.changes).toBe('Textures reduced to at most 2K by Cleo Studio')
    expect(download.files.map(f => (f as File & { relativePath?: string }).relativePath).sort()).toEqual([
      `${UID}/scene.bin`, `${UID}/scene.gltf`, `${UID}/textures/Chair_baseColor.png`,
    ])
    expect(await download.files.find(f => f.name === 'Chair_baseColor.png')!.text()).toBe('2048x2048')
    expect(progress.at(-1)).toBeGreaterThan(0)
    // The token went to the API's download request only.
    const withToken = fetchFn.mock.calls.filter(c => (c[1] as RequestInit | undefined)?.headers).map(c => new URL(c[0] as string).pathname)
    expect(withToken.every(p => p.endsWith('/download'))).toBe(true)
  })

  it('keeps the textures as they came for the original', async () => {
    const { source, codec } = await setup()
    const download = await source.download({ kind: 'model', itemId: UID, variant: 'original' }, () => {}, new AbortController().signal, { token: 'good' })
    expect(download.variant).toBe('original')
    expect(download.kind === 'model' && download.changes).toBeFalsy()
    expect(codec.resize).not.toHaveBeenCalled()
  })

  it('takes the glTF, else the GLB, and only https links', () => {
    expect(pickLink({ gltf: { url: 'https://a/x.zip' }, glb: { url: 'https://a/x.glb' } })?.url).toBe('https://a/x.zip')
    expect(pickLink({ glb: [{ url: 'https://a/x.glb' }] })?.url).toBe('https://a/x.glb')
    expect(pickLink({ gltf: { url: 'http://a/x.zip' } })).toBeUndefined()
    expect(pickLink({ usdz: { url: 'https://a/x.usdz' } })).toBeUndefined()
  })
})
